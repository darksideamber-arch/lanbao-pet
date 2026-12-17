const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { recoveryBounds } = require('../window-motion');
const { ACTIONS, buildTrayTemplate } = require('../menus');

async function renderer(t) {
    const store = new Map();
    const globals = {
        window: { innerHeight: 400 },
        localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, v) => store.set(key, v) }
    };
    for (const [key, value] of Object.entries(globals)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { configurable: true, value });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, key, original);
            else delete globalThis[key];
        });
    }
    return import('../renderer/state.mjs');
}

test('连续喂食和睡眠恢复后精力不溢出，消耗后不为负数', async t => {
    const { state } = await renderer(t);
    state.spirit = 98.5;
    state.spirit += 5;
    assert.equal(state.spirit, 100);
    for (let i = 0; i < 5; i++) state.spirit += 1.5;
    assert.equal(state.spirit, 100);
    state.spirit -= 101;
    assert.equal(state.spirit, 0);
    state.spirit = NaN;
    assert.equal(state.spirit, 0);
    state.spirit += 1.5;
    assert.equal(state.spirit, 1.5);
});

test('开场白覆盖四种形态，进度与原有摸头次数可一起保存', async t => {
    const { state, saveBehavior } = await renderer(t);
    const { FORMS } = await import('../renderer/forms.mjs');
    for (const { lines } of Object.values(FORMS)) {
        assert.ok(lines.introHover);
        assert.equal(new Set(lines.intro).size, 3);
        assert.ok(lines.intro.every(line => line.trim()));
    }
    assert.equal(state.behaviorMemory.introCount, 0);
    state.behaviorMemory.petCount = 12;
    state.behaviorMemory.introCount++;
    saveBehavior();
    assert.deepEqual(JSON.parse(localStorage.getItem('lanbao_behavior')), { petCount: 12, introCount: 1 });
});

test('音量为零不创建音频，静音场景只停止对应声音，关闭总开关停止全部', async t => {
    const { state } = await renderer(t);
    const { playSound, syncPlayingVolume } = await import('../renderer/sounds.mjs');
    const clips = [];
    globalThis.Audio = class {
        constructor() { clips.push(this); this.paused = false; }
        play() {}
        pause() { this.paused = true; }
    };
    t.after(() => { delete globalThis.Audio; });
    const settings = state.settings;
    settings.soundPicks = { reply: 'answer.mp3', done: 'task.mp3' };
    settings.soundVolume = 0;
    assert.equal(playSound('reply', 5000), false);
    assert.equal(clips.length, 0);
    settings.soundVolume = 0.43;
    assert.equal(playSound('reply', 5000), true);
    assert.equal(playSound('done', 5000), true);
    assert.equal(clips[0].volume, 0.43);
    settings.soundPicks.reply = '';
    syncPlayingVolume();
    assert.equal(playSound('reply', 6500), false);
    assert.deepEqual(clips.map(clip => clip.paused), [true, false]);
    settings.soundEnabled = false;
    syncPlayingVolume();
    assert.equal(clips[1].paused, true);
});

test('找回蓝宝支持负坐标副屏和小于窗口的可用区域', () => {
    const bounds = { x: 9000, y: 9000, width: 320, height: 400 };
    assert.deepEqual(recoveryBounds({ x: -1600, y: -900, width: 1600, height: 900 }, bounds),
        { x: -960, y: -650, width: 320, height: 400 });
    const tiny = { x: 35, y: 50, width: 290, height: 380 };
    assert.deepEqual(recoveryBounds(tiny, bounds), tiny);
    for (const mode of [{}, { standby: true }, { doNotDisturb: true }]) {
        const entries = buildTrayTemplate(mode, mode).filter(item => item.action === ACTIONS.findPet);
        assert.equal(entries.length, 1);
        assert.equal(entries[0].label, '找回蓝宝');
    }
});

test('向导、内置指南与仓库使用指南同步说明快捷键、找回和重发', () => {
    for (const file of ['setup.html', 'guide.html', 'docs/GUIDE.md']) {
        const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
        for (const term of ['Esc', '重新发送', '添加皮肤', '找回蓝宝', '待命']) assert.ok(text.includes(term), file + term);
        assert.doesNotMatch(text, /⌘⇧9.{0,12}显示 ?\/ ?隐藏/);
    }
});
