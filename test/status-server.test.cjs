const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { MAX_BODY_BYTES, STALE_AFTER_MS, createWorkTracker } = require('../work-status');
const { createStatusServer, hostnameOf, isLoopbackHost, tokenMatches } = require('../status-server');

// 发一个原始请求：可以随意设置请求头（fetch 不让改 Host）
function request(port, { method = 'GET', path = '/healthz', headers = {}, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve({
                status: res.statusCode,
                headers: res.headers,
                text: Buffer.concat(chunks).toString('utf8')
            }));
        });
        req.on('error', reject);
        if (body !== null) req.write(body);
        req.end();
    });
}

function postJson(port, path, payload, headers = {}) {
    return request(port, {
        method: 'POST',
        path,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof payload === 'string' ? payload : JSON.stringify(payload)
    });
}

async function startTestServer(options = {}) {
    const updates = [];
    const announcements = [];
    const server = createStatusServer({
        tracker: createWorkTracker(),
        port: 0,
        onUpdate: (snapshot) => updates.push(snapshot),
        onAnnouncement: (announcement) => announcements.push(announcement),
        ...options
    });
    const port = await server.start();
    return { server, port, updates, announcements };
}

test('only loopback host names are accepted, with or without a port', () => {
    assert.equal(hostnameOf('127.0.0.1:47931'), '127.0.0.1');
    assert.equal(hostnameOf(' [::1]:47931 '), '[::1]');
    assert.equal(hostnameOf('LOCALHOST:80'), 'localhost');
    assert.equal(hostnameOf(undefined), '');

    assert.equal(isLoopbackHost('127.0.0.1:47931'), true);
    assert.equal(isLoopbackHost('localhost:47931'), true);
    assert.equal(isLoopbackHost('[::1]:47931'), true);
    assert.equal(isLoopbackHost('evil.example:47931'), false);
    // 常见的伪造写法：回环地址后面跟着别的主机名
    assert.equal(isLoopbackHost('127.0.0.1.evil.example'), false);
    assert.equal(isLoopbackHost('127.0.0.1:47931.evil.example'), false);
    assert.equal(isLoopbackHost(''), false);
});

test('the token has to match exactly, and no token is configured means no token is needed', () => {
    assert.equal(tokenMatches(undefined, ''), true);
    assert.equal(tokenMatches('Bearer anything', ''), true);

    assert.equal(tokenMatches('Bearer s3cret', 's3cret'), true);
    assert.equal(tokenMatches('bearer   s3cret  ', 's3cret'), true, '大小写不敏感，空白不计');
    assert.equal(tokenMatches('Bearer s3cret', 's3cretx'), false);
    assert.equal(tokenMatches('s3cret', 's3cret'), false, '必须写成 Bearer 的形式');
    assert.equal(tokenMatches(undefined, 's3cret'), false);
    assert.equal(tokenMatches('Basic s3cret', 's3cret'), false);
});

test('health and status can be read, and the status reflects what was reported', async (t) => {
    const { server, port, updates, announcements } = await startTestServer();
    t.after(() => server.stop());

    const health = await request(port, { path: '/healthz' });
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.text), { ok: true });
    assert.equal(health.headers['cache-control'], 'no-store');
    assert.equal(health.headers['x-content-type-options'], 'nosniff');

    const idle = await request(port, { path: '/status' });
    assert.equal(idle.status, 200);
    assert.equal(JSON.parse(idle.text).state, 'idle');

    const posted = await postJson(port, '/status', { state: 'working', source: 'claude-code', id: 's1', task: '把登录页改成蓝色' });
    assert.equal(posted.status, 200);
    assert.deepEqual(JSON.parse(posted.text), { ok: true, applied: true, state: 'working', activeCount: 1 });

    const snapshot = JSON.parse((await request(port, { path: '/status' })).text);
    assert.equal(snapshot.state, 'working');
    assert.equal(snapshot.jobs[0].task, '把登录页改成蓝色');
    assert.equal(snapshot.jobs[0].source, 'Claude Code');
    assert.equal(updates.length, 1, '每应用一个事件，界面收到一次更新');
    assert.deepEqual(announcements.map((entry) => entry.kind), ['start']);
});

test('a hook event is translated into a work status using the X-Lanbao-Tool header', async (t) => {
    const { server, port, announcements } = await startTestServer();
    t.after(() => server.stop());

    const started = await postJson(port, '/hook', {
        session_id: 'thread-9',
        hook_event_name: 'UserPromptSubmit',
        prompt: '修一下登录超时的 bug'
    }, { 'X-Lanbao-Tool': 'codex' });
    assert.equal(started.status, 200);
    assert.deepEqual(JSON.parse(started.text), { ok: true, applied: true, state: 'working', activeCount: 1 });
    assert.equal(announcements[0].job.source, 'Codex');
    assert.equal(announcements[0].job.id, 'thread-9');

    const waiting = await postJson(port, '/hook', {
        session_id: 'thread-9',
        hook_event_name: 'PreToolUse',
        tool_name: 'execute_command',
        tool_input: { command: 'npm test' }
    }, { 'X-Lanbao-Tool': 'codex' });
    assert.equal(JSON.parse(waiting.text).activeCount, 1, '同一个会话的后续事件算同一件活');
    assert.equal(JSON.parse((await request(port, { path: '/status' })).text).jobs[0].detail, 'execute_command：npm test');

    const otherSource = await postJson(port, '/hook', { session_id: 'thread-9', hook_event_name: 'UserPromptSubmit', prompt: 'x' });
    assert.equal(JSON.parse(otherSource.text).activeCount, 2, '没带来源请求头的 hook 事件按默认来源记成另一件活');
});

test('hook events that mean nothing to the work status are accepted and ignored', async (t) => {
    const { server, port, updates } = await startTestServer();
    t.after(() => server.stop());

    const ignored = await postJson(port, '/hook', { session_id: 's1', hook_event_name: 'SessionStart' }, { 'X-Lanbao-Tool': 'codex' });
    assert.equal(ignored.status, 200);
    assert.deepEqual(JSON.parse(ignored.text), { ok: true, applied: false });
    assert.equal(updates.length, 0, '被忽略的事件不会惊动界面');
});

test('requests that could come from a web page are refused', async (t) => {
    const { server, port, updates } = await startTestServer();
    t.after(() => server.stop());

    const crossSite = await postJson(
        port,
        '/status',
        { state: 'working', source: 'codex' },
        { Origin: 'https://evil.example' }
    );
    assert.equal(crossSite.status, 403);
    assert.equal(JSON.parse(crossSite.text).error, 'origin_not_allowed');

    const nullOrigin = await postJson(port, '/status', { state: 'working' }, { Origin: 'null' });
    assert.equal(nullOrigin.status, 403, '来源写成 null 的也不行');

    // DNS 重绑定：网页把自己的域名解析到 127.0.0.1，请求头里的 Host 是它的域名
    const rebind = await postJson(port, '/status', { state: 'working' }, { Host: 'evil.example' });
    assert.equal(rebind.status, 403);
    assert.equal(JSON.parse(rebind.text).error, 'forbidden_host');

    const rebindGet = await request(port, { path: '/status', headers: { Host: 'evil.example' } });
    assert.equal(rebindGet.status, 403, '读取状态同样只限本机');

    assert.equal(updates.length, 0);
    assert.equal(JSON.parse((await request(port, { path: '/status' })).text).state, 'idle');
});

test('requests that do not make sense are refused with a clear status code', async (t) => {
    const { server, port, updates } = await startTestServer();
    t.after(() => server.stop());

    const wrongType = await request(port, {
        method: 'POST',
        path: '/status',
        headers: { 'Content-Type': 'text/plain' },
        body: '{"state":"working"}'
    });
    assert.equal(wrongType.status, 415);
    assert.equal(JSON.parse(wrongType.text).error, 'unsupported_media_type');

    const badJson = await postJson(port, '/status', '{"state":');
    assert.equal(badJson.status, 400);
    assert.equal(JSON.parse(badJson.text).error, 'invalid_json');

    const badState = await postJson(port, '/status', { state: 'sleeping' });
    assert.equal(badState.status, 400);
    assert.equal(JSON.parse(badJson.text).error, 'invalid_json');
    assert.equal(JSON.parse(badState.text).error, 'invalid_event');

    const notAnObject = await postJson(port, '/status', 'working');
    assert.equal(notAnObject.status, 400);

    assert.equal((await request(port, { path: '/nope' })).status, 404);
    assert.equal((await request(port, { method: 'DELETE', path: '/status' })).status, 405);
    assert.equal((await request(port, { method: 'PUT', path: '/hook' })).status, 405);

    assert.equal(updates.length, 0);
});

test('a body that is too large is refused without being kept', async (t) => {
    const { server, port, updates } = await startTestServer();
    t.after(() => server.stop());

    const oversized = await postJson(port, '/status', `${'x'.repeat(MAX_BODY_BYTES + 1)}`);
    assert.equal(oversized.status, 413);
    assert.equal(JSON.parse(oversized.text).error, 'payload_too_large');
    assert.equal(updates.length, 0);

    // 上限以内的请求照常处理：一串空白再加一个合法事件，总长度接近上限
    const padding = ' '.repeat(MAX_BODY_BYTES - 64);
    const fitting = await postJson(port, '/status', `${padding}{"state":"working","source":"codex"}`);
    assert.equal(fitting.status, 200);
});

test('a token, once configured, has to be sent with every request', async (t) => {
    const { server, port, updates } = await startTestServer({ token: 's3cret-1' });
    t.after(() => server.stop());

    const missing = await request(port, { path: '/healthz' });
    assert.equal(missing.status, 401);
    assert.equal(JSON.parse(missing.text).error, 'unauthorized');

    const wrong = await postJson(port, '/status', { state: 'working' }, { Authorization: 'Bearer nope' });
    assert.equal(wrong.status, 401);

    const right = await postJson(port, '/status', { state: 'working' }, { Authorization: 'Bearer s3cret-1' });
    assert.equal(right.status, 200);
    assert.equal(updates.length, 1);
});

test('a busy port is reported instead of silently listening somewhere else, and 0 picks a free port', async (t) => {
    const first = await startTestServer();
    const second = createStatusServer({ tracker: createWorkTracker(), port: first.port });
    t.after(() => Promise.all([first.server.stop(), second.stop()]));

    await assert.rejects(second.start(), { code: 'EADDRINUSE' });

    const freePort = await second.start(0);
    assert.equal(Number.isInteger(freePort), true);
    assert.notEqual(freePort, first.port);
    assert.equal((await request(freePort, { path: '/healthz' })).status, 200);
});

test('createStatusServer needs a tracker', () => {
    assert.throws(() => createStatusServer(), /tracker/);
    assert.throws(() => createStatusServer({ tracker: {} }), /tracker/);
});

test('a port that is not a whole number between 0 and 65535 is refused before anything is opened', async (t) => {
    const before = fs.readdirSync(process.cwd());

    for (const badPort of ['47931', 'not-a-port', -1, 65536, 1.5, NaN, null]) {
        const server = createStatusServer({ tracker: createWorkTracker(), port: badPort });
        t.after(() => server.stop());
        await assert.rejects(server.start(), TypeError, `端口 ${String(badPort)} 应该被拒绝`);
    }

    // listen() 会把字符串当成套接字文件名：被拒绝之后，当前目录里不该多出任何文件
    assert.deepEqual(fs.readdirSync(process.cwd()), before);
});

test('jobs that stopped reporting are pruned on the timer and the interface is told', async (t) => {
    const clock = { value: 0 };
    let fireTimer = null;
    const { server, port, updates } = await startTestServer({
        tracker: createWorkTracker({ now: () => clock.value }),
        setTimer: (callback) => {
            fireTimer = callback;
            return 1;
        },
        clearTimer: () => {
            fireTimer = null;
        }
    });
    t.after(() => server.stop());

    await postJson(port, '/status', { state: 'working', source: 'codex', task: '改登录页' });
    assert.equal(updates.length, 1);

    clock.value = STALE_AFTER_MS - 1;
    fireTimer();
    assert.equal(updates.length, 1, '还没过期，不更新界面');

    clock.value = STALE_AFTER_MS + 1;
    fireTimer();
    assert.equal(updates.length, 2, '过期后被清掉，界面收到“空闲”');
    assert.equal(updates[1].state, 'idle');
});

test('stop closes the server and it can be started again', async (t) => {
    const { server, port } = await startTestServer();
    t.after(() => server.stop());

    await server.stop();
    await assert.rejects(request(port, { path: '/healthz' }), { code: 'ECONNREFUSED' });

    const again = await server.start(0);
    assert.equal((await request(again, { path: '/healthz' })).status, 200);
});

test('a long silent build is not mistaken for a dead job (30 分钟才算过期)', async (t) => {
    const { STALE_AFTER_MS } = require('../work-status');
    assert.ok(STALE_AFTER_MS >= 30 * 60 * 1000, '沉默上限太短会把还在跑的长任务清掉');

    const clock = { value: 0, now: () => clock.value };
    const tracker = createWorkTracker({ now: () => clock.value });
    tracker.apply({ key: 'codex\u0000s1', source: { key: 'codex', label: 'Codex' }, id: 's1', state: 'working', task: '跑 20 分钟的构建' });

    clock.value = 20 * 60 * 1000;   // 二十分钟没有任何新事件
    assert.equal(tracker.tick(), false, '二十分钟没动静也不能清掉');
    assert.equal(tracker.snapshot().activeCount, 1);

    clock.value = STALE_AFTER_MS + 1;
    assert.equal(tracker.tick(), true, '超过上限才清');
});
