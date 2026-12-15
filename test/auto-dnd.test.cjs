const test = require('node:test');
const assert = require('node:assert/strict');

const {
    classifyGame,
    createAutoDndMonitor,
    summarizeAutoDnd
} = require('../auto-dnd');

test('自动勿扰：三个来源合成一份结果，总开关关了就不生效', () => {
    assert.deepEqual(summarizeAutoDnd({}, true), { active: false, reasons: [] });
    assert.deepEqual(summarizeAutoDnd({ fullscreen: true }, true), { active: true, reasons: ['fullscreen'] });
    assert.deepEqual(
        summarizeAutoDnd({ locked: true, game: true }, true),
        { active: true, reasons: ['locked', 'game'] }
    );

    const off = summarizeAutoDnd({ locked: true, fullscreen: true, game: true }, false);
    assert.equal(off.active, false);
    assert.deepEqual(off.reasons, []);
});

test('游戏判定：分类、steamapps 路径、名字特征都算，普通 App 不算', () => {
    assert.equal(classifyGame({ category: 'public.app-category.games' }), true);
    assert.equal(classifyGame({ path: '/Users/x/Library/Application Support/Steam/steamapps/common/Game.app' }), true);
    assert.equal(classifyGame({ name: 'Steam' }), true);
    assert.equal(classifyGame({ name: '原神' }), true);
    assert.equal(
        classifyGame({ name: 'ChatGPT', path: '/Applications/ChatGPT.app', category: 'public.app-category.productivity' }),
        false
    );
    assert.equal(classifyGame(), false);
});

test('自动勿扰监控：状态变了才通知，探测失败保持上一次的结论', async () => {
    let next = { fullscreen: false, game: false };
    const calls = [];
    const monitor = createAutoDndMonitor({
        probe: async () => {
            if (next.fail) throw new Error('probe boom');
            return next;
        },
        onChange: (summary) => calls.push(summary),
        log: () => {}
    });

    await monitor.tick();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].active, false);

    await monitor.tick(); // 状态没变，不再通知
    assert.equal(calls.length, 1);

    next = { fullscreen: true, game: false };
    await monitor.tick();
    assert.equal(calls.at(-1).active, true);
    assert.deepEqual(calls.at(-1).reasons, ['fullscreen']);

    monitor.setLocked(true);
    assert.deepEqual(calls.at(-1).reasons, ['locked', 'fullscreen']);

    // 探测失败不能把勿扰误关掉
    next = { fail: true };
    await monitor.tick();
    assert.equal(calls.at(-1).active, true);
    assert.deepEqual(calls.at(-1).reasons, ['locked', 'fullscreen']);

    monitor.stop();
});

test('自动勿扰总开关：关掉时立刻不算生效，打开时用最近一次探测结果恢复', async () => {
    let enabled = false;
    const calls = [];
    const monitor = createAutoDndMonitor({
        probe: async () => ({ fullscreen: true, game: false }),
        isEnabled: () => enabled,
        onChange: (summary) => calls.push(summary)
    });

    await monitor.tick();
    assert.equal(calls.at(-1).active, false);

    enabled = true;
    monitor.refresh();
    assert.equal(calls.at(-1).active, true);
    assert.deepEqual(calls.at(-1).reasons, ['fullscreen']);

    enabled = false;
    monitor.refresh();
    assert.equal(calls.at(-1).active, false);
});
