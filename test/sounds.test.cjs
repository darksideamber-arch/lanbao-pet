const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { SOUND_CATEGORY_IDS, listSoundCategories, normalizeSoundPicks } = require('../sounds');
const { DEFAULT_SETTINGS, normalizeSettings } = require('../settings');

const ROOT = path.join(__dirname, '..');

test('提示音目录：7 类、65 个文件都在，默认值在各自列表里', () => {
    const categories = listSoundCategories();

    assert.deepEqual(SOUND_CATEGORY_IDS, ['start', 'confirm', 'done', 'error', 'reply', 'action', 'tap']);
    assert.deepEqual(categories.map((category) => category.id), [...SOUND_CATEGORY_IDS]);

    let total = 0;
    for (const category of categories) {
        assert.ok(category.label, `${category.id} 要有显示名`);
        assert.ok(category.files.length > 0, `${category.id} 不能是空的`);
        total += category.files.length;

        assert.ok(category.files.some((entry) => entry.file === category.default),
            `${category.id} 的默认音要在列表里`);
        for (const entry of category.files) {
            assert.ok(entry.name, `${entry.file} 要有显示名`);
            const relative = entry.file.includes('/') ? entry.file : `${category.id}/${entry.file}`;
            assert.ok(fs.existsSync(path.join(ROOT, 'assets/sounds', relative)),
                `缺文件 assets/sounds/${relative}`);
        }
    }

    assert.equal(total, 65);
});

test('音色选择：未知类别忽略，非法文件名回到默认', () => {
    const defaults = normalizeSoundPicks(null);
    assert.deepEqual(Object.keys(defaults).sort(), [...SOUND_CATEGORY_IDS].sort());

    const picks = normalizeSoundPicks({ confirm: 'nope.mp3', done: 'universfield-game-bonus-144751.mp3', stranger: 'x' });
    assert.equal(picks.confirm, defaults.confirm, '不存在的文件回默认');
    assert.equal(picks.done, 'universfield-game-bonus-144751.mp3', '合法的选择要保留');
    assert.equal(picks.stranger, undefined, '未知类别不进来');

    // 类别混用（把 done 的文件填到 confirm）也不行
    const crossed = normalizeSoundPicks({ confirm: defaults.done });
    assert.equal(crossed.confirm, defaults.confirm);
});

test('设置默认带提示音；音量会被夹到 0–1', () => {
    assert.equal(DEFAULT_SETTINGS.soundEnabled, true);
    assert.equal(DEFAULT_SETTINGS.soundVolume, 0.6);
    assert.deepEqual(DEFAULT_SETTINGS.soundPicks, normalizeSoundPicks(null));

    const loud = normalizeSettings({ soundVolume: 99 });
    assert.equal(loud.soundVolume, 1);
    const quiet = normalizeSettings({ soundVolume: -2 });
    assert.equal(quiet.soundVolume, 0);
    assert.equal(normalizeSettings({ soundEnabled: false }).soundEnabled, false);
    assert.equal(normalizeSettings({}).soundEnabled, true);
});

test('播放中的 Audio 要一直有人引用着，防止被 GC 半路收走', () => {
    const sounds = fs.readFileSync(path.join(ROOT, 'renderer/sounds.mjs'), 'utf8');
    const settingsWindow = fs.readFileSync(path.join(ROOT, 'settings-window.js'), 'utf8');

    assert.ok(sounds.includes('keepAlive('), '提示音要留引用');
    assert.ok(sounds.includes('playingAudio'), '播放中的 Audio 放进 Set');
    assert.ok(sounds.includes("addEventListener('ended'"), '播完再放掉引用');
    assert.ok(settingsWindow.includes('let previewAudio'), '试听也要留引用');
    assert.ok(settingsWindow.includes('previewAudio.pause()'), '新的试听先停掉上一个');
});

test('开工音效直接借用确认 / 干完了 / 出错 的音效，不另存一份文件', () => {
    const categories = listSoundCategories();
    const start = categories.find((category) => category.id === 'start');
    const pools = categories.filter((category) => ['confirm', 'done', 'error'].includes(category.id));

    assert.equal(start.files.length, pools.reduce((sum, category) => sum + category.files.length, 0));
    assert.ok(start.files.every((entry) => /^(confirm|done|error)\//.test(entry.file)));
    for (const category of pools) {
        for (const entry of category.files) {
            assert.ok(start.files.some((option) => option.file === `${category.id}/${entry.file}`),
                `开工 里应该有 ${category.id}/${entry.file}`);
        }
    }
    assert.equal(fs.existsSync(path.join(ROOT, 'assets/sounds/start')), false, '不再另建 start 文件夹');
});

test('每个音效类别都可以选「静音」：空字符串会被保留', () => {
    const defaults = normalizeSoundPicks(null);
    assert.ok(defaults.confirm, '默认还是有声的');

    const picks = normalizeSoundPicks({ confirm: '', error: '' });
    assert.equal(picks.confirm, '', '静音要原样保留');
    assert.equal(picks.error, '');
    assert.equal(picks.done, defaults.done, '没动过的类别保持默认');

    // 不是静音、也不是合法文件 → 还是回默认
    assert.equal(normalizeSoundPicks({ confirm: 'nope.mp3' }).confirm, defaults.confirm);
});
