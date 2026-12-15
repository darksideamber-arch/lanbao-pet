const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    CHAT_LOG_FILE,
    MAX_CHAT_LOG_ENTRIES,
    appendChatExchange,
    clearChatLog,
    loadChatLog,
    normalizeEntries
} = require('../chat-log');

function withTempDataDir(run) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-chatlog-'));
    const previous = process.env.LANBAO_DATA_DIR;
    process.env.LANBAO_DATA_DIR = dataDir;
    try {
        return run(dataDir);
    } finally {
        if (previous === undefined) delete process.env.LANBAO_DATA_DIR;
        else process.env.LANBAO_DATA_DIR = previous;
    }
}

test('聊天记录：一问一答落盘，能读回来也能清空', () => {
    withTempDataDir((dataDir) => {
        assert.deepEqual(loadChatLog(), []);

        appendChatExchange('你好呀', '哼，才没有想你喵', 1700000000000);
        const entries = loadChatLog();
        assert.equal(entries.length, 1);
        assert.equal(entries[0].user, '你好呀');
        assert.equal(entries[0].assistant, '哼，才没有想你喵');
        assert.equal(entries[0].at, 1700000000000);

        assert.ok(fs.existsSync(path.join(dataDir, CHAT_LOG_FILE)), '要写到 userData 的 chat-history.json');

        clearChatLog();
        assert.deepEqual(loadChatLog(), []);
    });
});

test('聊天记录：只留最近 MAX 条，太长的内容会截断', () => {
    withTempDataDir(() => {
        for (let i = 0; i < MAX_CHAT_LOG_ENTRIES + 5; i += 1) {
            appendChatExchange(`问 ${i}`, `答 ${i}`, i);
        }
        const entries = loadChatLog();
        assert.equal(entries.length, MAX_CHAT_LOG_ENTRIES);
        assert.equal(entries[0].user, '问 5', '最旧的几条要丢掉');
        assert.equal(entries.at(-1).user, `问 ${MAX_CHAT_LOG_ENTRIES + 4}`);

        const [entry] = normalizeEntries([{ at: 1, user: 'x'.repeat(9999), assistant: '好' }]);
        assert.ok(entry.user.length <= 4001, '超长内容要截断');
    });
});

test('聊天记录：脏数据不会把窗口弄崩', () => {
    assert.deepEqual(normalizeEntries(null), []);
    assert.deepEqual(normalizeEntries('nope'), []);
    assert.deepEqual(
        normalizeEntries([null, 3, { user: '', assistant: '' }, { user: '你好', assistant: '喵', at: 'bad' }]),
        [{ at: 0, user: '你好', assistant: '喵' }]
    );
});
