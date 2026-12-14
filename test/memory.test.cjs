const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function createTempDataDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-memory-'));
}

function cleanupTempDataDir(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
}

const loadedMemoryModules = [];

function loadFreshModule(modulePath) {
    delete require.cache[require.resolve(modulePath)];
    const freshModule = require(modulePath);
    loadedMemoryModules.push(freshModule);
    return freshModule;
}

function cleanupWithDataDir(dataDir) {
    // 顺序不能反：先取消防抖持久化定时器，再撤掉 LANBAO_DATA_DIR。
    // 否则定时器稍后触发时已没有覆盖目录，storage.js 会退回把测试夹具写进源码目录的 memory.json。
    loadedMemoryModules.splice(0).forEach((memoryModule) => {
        memoryModule.disposeMemoryForTests();
    });
    delete process.env.LANBAO_DATA_DIR;
    cleanupTempDataDir(dataDir);
}

test('memory records preference and habit, then retrieves relevant entries', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const memory = loadFreshModule('../memory');

        assert.equal(memory.shouldRememberUserText('我喜欢吃辣'), true);
        assert.equal(memory.shouldRememberUserText('我每天早上都要先喝咖啡'), true);
        assert.equal(memory.shouldRememberUserText('你好呀'), false);

        memory.addMemory('我喜欢吃辣');
        memory.addMemory('我每天早上都要先喝咖啡');

        const preferenceResult = memory.searchMemory('我喜欢吃什么');
        const habitResult = memory.searchMemory('我每天早上会做什么');

        assert.match(preferenceResult, /我喜欢吃辣/);
        assert.match(habitResult, /我每天早上都要先喝咖啡/);
    } finally {
        cleanupWithDataDir(dataDir);
    }
});

test('memory cleanup removes expired context entries', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const staleDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
        const filePath = path.join(dataDir, 'memory.json');

        fs.writeFileSync(filePath, JSON.stringify([
            {
                id: 'old-context',
                content: '我最近在准备面试',
                category: 'context',
                keywords: ['最近', '面试'],
                createdAt: staleDate,
                updatedAt: staleDate,
                lastAccessedAt: staleDate,
                mentionCount: 1,
                accessCount: 0
            },
            {
                id: 'identity',
                content: '我叫小刘',
                category: 'identity',
                keywords: ['小刘'],
                createdAt: staleDate,
                updatedAt: staleDate,
                lastAccessedAt: staleDate,
                mentionCount: 1,
                accessCount: 0
            }
        ], null, 2));

        const memory = loadFreshModule('../memory');
        const activeMemory = memory.cleanupMemory();

        assert.equal(activeMemory.some((entry) => entry.id === 'old-context'), false);
        assert.equal(activeMemory.some((entry) => entry.id === 'identity'), true);
    } finally {
        cleanupWithDataDir(dataDir);
    }
});

test('memory supports forgetting remembered content by natural language target', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const memory = loadFreshModule('../memory');

        memory.addMemory('我喜欢吃辣');
        memory.addMemory('我每天早上都要先喝咖啡');

        // 触发词必须是「忘记：」，普通说法不再误触发
        assert.equal(memory.shouldForgetUserText('忘记：我喜欢吃辣'), true);
        assert.equal(memory.shouldForgetUserText('忘记:我喜欢吃辣'), true, '半角冒号也认');
        assert.equal(memory.shouldForgetUserText('把我喜欢吃辣忘掉'), false, '没带「忘记：」不算指令');
        assert.equal(memory.shouldForgetUserText('忘掉这件事'), false);
        assert.equal(memory.extractForgetMemoryTarget('忘记：我喜欢吃辣'), '我喜欢吃辣');
        assert.equal(memory.extractForgetMemoryTarget('忘记：这件事'), '');

        const removedEntries = memory.forgetMemory('喜欢吃辣');
        const preferenceResult = memory.searchMemory('我喜欢吃什么');
        const habitResult = memory.searchMemory('我每天早上会做什么');

        assert.equal(removedEntries.length, 1);
        assert.equal(removedEntries[0].content, '我喜欢吃辣');
        assert.equal(preferenceResult.includes('我喜欢吃辣'), false);
        assert.match(habitResult, /我每天早上都要先喝咖啡/);
    } finally {
        cleanupWithDataDir(dataDir);
    }
});

test('memory supports pinning important content as long-term memory', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const memory = loadFreshModule('../memory');
        const staleDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
        const filePath = path.join(dataDir, 'memory.json');

        fs.writeFileSync(filePath, JSON.stringify([
            {
                id: 'pinned-context',
                content: '我最近在准备面试',
                category: 'context',
                keywords: ['最近', '面试'],
                createdAt: staleDate,
                updatedAt: staleDate,
                lastAccessedAt: staleDate,
                mentionCount: 1,
                accessCount: 0,
                isPinned: true
            }
        ], null, 2));

        const pinnedMemory = loadFreshModule('../memory');

        // 触发词必须是「记住：」，聊天里的「你能记住吗」不能再钉住东西
        assert.equal(pinnedMemory.shouldPinUserText('记住：我最近在准备面试'), true);
        assert.equal(pinnedMemory.shouldPinUserText('记住:我最近在准备面试'), true, '半角冒号也认');
        assert.equal(pinnedMemory.shouldPinUserText('把我最近在准备面试一定要记住'), false);
        assert.equal(pinnedMemory.shouldPinUserText('我给你取名字你能记住吗'), false);
        assert.equal(pinnedMemory.extractPinMemoryTarget('记住：我最近在准备面试'), '我最近在准备面试');

        const activeMemory = pinnedMemory.cleanupMemory();
        const pinnedEntry = pinnedMemory.pinMemory('我老板叫王总');

        assert.equal(activeMemory.some((entry) => entry.id === 'pinned-context'), true);
        assert.equal(pinnedEntry.isPinned, true);
        assert.match(pinnedMemory.searchMemory('我老板叫什么'), /我老板叫王总/);
    } finally {
        cleanupWithDataDir(dataDir);
    }
});

test('memory manager helpers list, toggle pin and delete entries by id', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const memory = loadFreshModule('../memory');
        memory.addMemory('我喜欢喝美式咖啡');
        memory.addMemory('我叫小刘');

        const listed = memory.listMemories();
        assert.equal(listed.length, 2);

        const toggled = memory.toggleMemoryPinById(listed[1].id);
        assert.equal(toggled.pinned, true);
        assert.equal(memory.listMemories()[0].id, listed[1].id, '置顶条目排在前面');

        assert.equal(memory.deleteMemoryById(listed[0].id), true);
        assert.equal(memory.listMemories().length, 1);
    } finally {
        cleanupWithDataDir(dataDir);
    }
});
