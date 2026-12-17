const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { fetchWithResponseTimeout } = require('../openclaw');
const { readChatResponse } = require('../chat-stream');
const { createChatRequests } = require('../chat-requests');
const { saveJson, loadJson } = require('../storage');
const { appendChatExchange, clearChatLog, loadChatLog } = require('../chat-log');

function isolate(t) {
    const old = process.env.LANBAO_DATA_DIR;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-check-'));
    process.env.LANBAO_DATA_DIR = dir;
    t.after(() => {
        if (old === undefined) delete process.env.LANBAO_DATA_DIR;
        else process.env.LANBAO_DATA_DIR = old;
        fs.rmSync(dir, { recursive: true, force: true });
    });
    return dir;
}

test('设置、记忆和聊天：损坏或丢失时恢复最新快照，保留损坏原件', t => {
    const dir = isolate(t);
    for (const [key, data, fallback] of [
        ['memory.json', [{ text: '记忆' }], []],
        ['settings.json', { scale: 1 }, {}],
        ['chat-history.json', [{ user: '你好' }], []]
    ]) {
        const file = path.join(dir, key);
        saveJson(key, data);
        fs.writeFileSync(file, '{');
        assert.deepEqual(loadJson(key, fallback), data);
        assert.equal(fs.readFileSync(file + '.corrupt', 'utf8'), '{');
        assert.deepEqual(JSON.parse(fs.readFileSync(file)), data);
        fs.unlinkSync(file);
        assert.deepEqual(loadJson(key, fallback), data);
        if (process.platform !== 'win32') assert.equal(fs.statSync(file + '.bak').mode & 0o777, 0o600);
    }
});

test('旧聊天无备份时保留损坏文件，清空后不恢复旧消息', t => {
    const file = path.join(isolate(t), 'chat-history.json');
    fs.writeFileSync(file, '[{"user":"old"}');
    appendChatExchange('new', 'ok');
    assert.match(fs.readFileSync(file + '.corrupt', 'utf8'), /old/);
    clearChatLog();
    assert.equal(fs.existsSync(file + '.corrupt'), false);
    fs.unlinkSync(file);
    assert.deepEqual(loadChatLog(), []);
});

test('收到响应头后正文挂起也会超时', async t => {
    const server = http.createServer((req, res) => {
        if (req.url === '/ready') return res.end('ready');
        res.write('partial');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    // 并行跑全套测试时，首次加载 fetch 和建立连接可能耗尽 300ms，先确认本地服务可用。
    const url = 'http://127.0.0.1:' + server.address().port;
    const ready = await fetch(url + '/ready', { signal: AbortSignal.timeout(5000) });
    assert.equal(await ready.text(), 'ready');
    let started = false;
    await assert.rejects(fetchWithResponseTimeout(url, {}, 300, res => {
        started = true;
        return res.text();
    }), { name: 'TimeoutError' });
    assert.ok(started);
});

test('逐字节分片：跨块 CRLF、中文、表情、心跳、DONE 及无尾空行', async () => {
    const line = text => 'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] });
    for (const end of ['', '\r\n\r\ndata: [DONE]\r\n\r\n' + line('忽略')]) {
        const raw = ': heartbeat\r\n\r\n' + line('蓝') + '\r\n\r\n' + line('宝🐱') + end;
        const body = Array.from(Buffer.from(raw), byte => Uint8Array.of(byte));
        const seen = [];
        const result = await readChatResponse({ ok: true, headers: new Headers({'content-type':'text/event-stream'}), body }, x => seen.push(x));
        assert.equal(result, '蓝宝🐱');
        assert.deepEqual(seen, ['蓝', '蓝宝🐱']);
    }
});

test('取消、迟到的分片和窗口关闭不会污染下一轮聊天', () => {
    const sender = new EventEmitter();
    const seen = [];
    sender.send = (...args) => seen.push(args);
    sender.isDestroyed = () => false;
    const requests = createChatRequests();
    const old = requests.begin(sender, 'old');
    requests.cancel(sender, 'old');
    const current = requests.begin(sender, 'new');
    old.finish();
    old.send('旧');
    requests.cancel(sender, 'old');
    current.send('新');
    assert.deepEqual(seen, [['chat-response-chunk', '新', 'new']]);
    assert.equal(old.signal.aborted, true);
    assert.equal(current.canLog(), true);
    requests.invalidateLog();
    assert.equal(current.canLog(), false);
    sender.emit('destroyed');
    assert.equal(current.signal.aborted, true);
    assert.equal(sender.listenerCount('destroyed'), 0);
});

test('流式正文到达后停顿，独立空闲计时器中断请求', async t => {
    const server = http.createServer((req, res) => {
        res.setHeader('content-type', 'text/event-stream');
        res.write('data: {"choices":[{"delta":{"content":"蓝"}}]}\n\n');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    let partial;
    const start = Date.now();
    await assert.rejects(fetchWithResponseTimeout('http://127.0.0.1:' + server.address().port, {}, 3000,
        (res, reset) => readChatResponse(res, text => { partial = text; reset(); }), 60), { name: 'TimeoutError' });
    assert.equal(partial, '蓝');
    assert.ok(Date.now() - start < 2500);
});

test('备份写入失败时主文件仍可用，旧备份不能恢复已删除的内容', t => {
    const file = path.join(isolate(t), 'memory.json');
    saveJson('memory.json', [{ content: 'old' }]);
    const rename = fs.renameSync;
    t.mock.method(fs, 'renameSync', (src, dest) => {
        if (dest === file + '.bak') throw new Error('模拟写入失败');
        return rename(src, dest);
    });
    saveJson('memory.json', []);
    assert.equal(fs.existsSync(file + '.bak'), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), []);
});

test('启动时记忆清理不覆盖损坏的唯一原件，也不重复写空文件', t => {
    const file = path.join(isolate(t), 'memory.json');
    const memory = require('../memory');
    t.after(memory.disposeMemoryForTests);
    fs.writeFileSync(file, '[{"content":"old"}');
    assert.deepEqual(memory.cleanupMemory(), []);
    assert.equal(fs.readFileSync(file + '.corrupt', 'utf8'), '[{"content":"old"}');
    assert.equal(fs.existsSync(file + '.bak'), false);
});
