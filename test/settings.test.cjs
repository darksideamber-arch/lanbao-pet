const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    DEFAULT_SETTINGS,
    IDLE_SLEEP_OPTIONS,
    SCALE_MAX,
    SCALE_MIN,
    SCALE_OPTIONS,
    loadSettings,
    loadStartupSettings,
    normalizeSettings,
    saveSettings
} = require('../settings');

const PROJECT_ROOT = path.resolve(__dirname, '..');

// 设置文件写到临时目录，不碰真实数据，也不落进源码目录
function withTempDataDir(run) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-settings-'));
    const previous = process.env.LANBAO_DATA_DIR;
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        return run(dataDir);
    } finally {
        if (previous === undefined) {
            delete process.env.LANBAO_DATA_DIR;
        } else {
            process.env.LANBAO_DATA_DIR = previous;
        }
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
}

test('settings fall back to defaults when nothing has been saved', () => {
    withTempDataDir(() => {
        assert.deepEqual(loadSettings(), DEFAULT_SETTINGS);
    });
    assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
    assert.deepEqual(normalizeSettings('garbage'), DEFAULT_SETTINGS);
});

test('scale snaps to the allowed steps and stays inside the range', () => {
    assert.equal(normalizeSettings({ scale: 1.3 }).scale, 1.25);
    assert.equal(normalizeSettings({ scale: 0.2 }).scale, SCALE_MIN);
    assert.equal(normalizeSettings({ scale: 9 }).scale, SCALE_MAX);
    assert.equal(normalizeSettings({ scale: 'abc' }).scale, DEFAULT_SETTINGS.scale);
    assert.deepEqual(SCALE_OPTIONS, [0.75, 1, 1.25, 1.5]);
});

test('idle sleep snaps to the nearest option, and "never" must be chosen explicitly', () => {
    assert.equal(normalizeSettings({ idleSleepMinutes: 7 }).idleSleepMinutes, 5);
    assert.equal(normalizeSettings({ idleSleepMinutes: 12 }).idleSleepMinutes, 10);
    assert.equal(normalizeSettings({ idleSleepMinutes: 0 }).idleSleepMinutes, 0);
    assert.equal(normalizeSettings({ idleSleepMinutes: -5 }).idleSleepMinutes, 3);
    assert.equal(normalizeSettings({ idleSleepMinutes: 'soon' }).idleSleepMinutes, DEFAULT_SETTINGS.idleSleepMinutes);
    assert.deepEqual(IDLE_SLEEP_OPTIONS, [3, 5, 10, 0]);
});

test('toggles only accept real booleans', () => {
    const normalized = normalizeSettings({ doNotDisturb: 'yes', openAtLogin: true });

    assert.equal(normalized.doNotDisturb, false);
    assert.equal(normalized.openAtLogin, true);
});

test('AI work status linking is on by default and can be switched off', () => {
    assert.equal(DEFAULT_SETTINGS.workStatus, true, '默认开启：装好后接上 hook 就能用');
    assert.equal(normalizeSettings({}).workStatus, true);
    assert.equal(normalizeSettings({ workStatus: false }).workStatus, false);
    assert.equal(normalizeSettings({ workStatus: 'off' }).workStatus, true, '只认真正的布尔值');

    withTempDataDir(() => {
        saveSettings({ workStatus: false, workNotify: false });
        assert.equal(loadSettings().workStatus, false, '关掉之后重启还是关着的');
        assert.equal(loadSettings().workNotify, false, '系统通知开关也能持久保存');
    });
    assert.equal(DEFAULT_SETTINGS.workNotify, true);
    assert.equal(normalizeSettings({ workNotify: 'no' }).workNotify, true);
    assert.equal(DEFAULT_SETTINGS.followSpaces, true);
    assert.equal(normalizeSettings({ followSpaces: false }).followSpaces, false);
    assert.deepEqual(normalizeSettings({ windowPosition: { x: 120.4, y: 88.6 } }).windowPosition, { x: 120, y: 89 });
    assert.equal(normalizeSettings({ windowPosition: { x: 'bad', y: 10 } }).windowPosition, null);
});

test('saving merges with what is already saved and writes settings.json', () => {
    withTempDataDir((dataDir) => {
        saveSettings({ doNotDisturb: true });
        const saved = saveSettings({ idleSleepMinutes: 10 });

        assert.deepEqual(saved, { ...DEFAULT_SETTINGS, doNotDisturb: true, idleSleepMinutes: 10 });
        assert.deepEqual(
            JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')),
            saved
        );
        assert.deepEqual(loadSettings(), saved);
    });
});

test('relaunch clears manual DND only, including after later settings changes', () => {
    withTempDataDir(() => {
        for (const autoDoNotDisturb of [true, false]) {
            saveSettings({ doNotDisturb: true, autoDoNotDisturb });
            const before = saveSettings({ idleSleepMinutes: 10 });
            assert.equal(before.doNotDisturb, true);
            const expected = { ...before, doNotDisturb: false };
            assert.deepEqual(loadStartupSettings(), expected);
            assert.deepEqual(loadSettings(), expected);
            assert.equal(saveSettings({ scale: 1.5 }).doNotDisturb, false);
        }
    });
});

test('settings never get written into the source directory', () => {
    withTempDataDir(() => {
        saveSettings({ scale: 1.5 });
    });

    assert.equal(fs.existsSync(path.join(PROJECT_ROOT, 'settings.json')), false);
});

test('昵称与性格：默认蓝宝/蓝宝形态，非法值回退，昵称截断到 12 字', () => {
    assert.equal(DEFAULT_SETTINGS.petName, '蓝宝');
    assert.equal(DEFAULT_SETTINGS.petForm, 'lanbao');

    const normalized = normalizeSettings({ petName: '  二狗  ', petForm: 'zhenhuan' });
    assert.equal(normalized.petName, '二狗');
    assert.equal(normalized.petForm, 'zhenhuan');

    // 空昵称回到默认，非法形态回到 lanbao
    assert.equal(normalizeSettings({ petName: '   ' }).petName, '蓝宝');
    assert.equal(normalizeSettings({ petForm: '不存在的形态' }).petForm, 'lanbao');
    assert.equal(normalizeSettings({ petName: '一二三四五六七八九十一二三' }).petName.length, 12);
});

test('喝水/久坐提醒：默认开启，间隔可关闭或设成整数分钟', () => {
    assert.equal(DEFAULT_SETTINGS.reminderEnabled, true);
    assert.equal(DEFAULT_SETTINGS.waterIntervalMinutes, 60);
    assert.equal(DEFAULT_SETTINGS.sitIntervalMinutes, 45);

    assert.equal(normalizeSettings({ waterIntervalMinutes: 0 }).waterIntervalMinutes, 0, '0 = 关闭');
    assert.equal(normalizeSettings({ sitIntervalMinutes: 90 }).sitIntervalMinutes, 90);
    assert.equal(normalizeSettings({ waterIntervalMinutes: 'abc' }).waterIntervalMinutes, 60, '非法值回默认');
    assert.equal(normalizeSettings({ waterIntervalMinutes: 999 }).waterIntervalMinutes, 480, '上限 480');
    assert.equal(normalizeSettings({ reminderEnabled: 'yes' }).reminderEnabled, true, '非布尔回默认(true)');
    assert.equal(normalizeSettings({ reminderEnabled: false }).reminderEnabled, false, '可以显式关掉');
});

test('皮肤工坊的 skinId 默认是空字符串，会 trim', () => {
    assert.equal(DEFAULT_SETTINGS.skinId, '');
    assert.equal(normalizeSettings({ skinId: '  我的蓝宝  ' }).skinId, '我的蓝宝');
    assert.equal(normalizeSettings({ skinId: 123 }).skinId, '123');
});

test('旧版当前人格进入收藏，切回内置再重启仍可选回；原版艾米尔只出现一次', () => {
    const { AIMIR_PROMPT } = require('../settings');
    withTempDataDir(dir => {
        const custom = '风铃\n喜欢唱歌。';
        fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ chatPersona: custom, skinId: '独立皮肤' }));
        assert.deepEqual(loadSettings().savedPersonas, [custom]);
        saveSettings({ chatPersona: '', petForm: 'niuma' });
        assert.deepEqual(loadSettings().savedPersonas, [custom]);
        saveSettings({ chatPersona: AIMIR_PROMPT.replace(/\n/g, '\r\n') });
        const reloaded = loadSettings();
        assert.equal(reloaded.chatPersona, AIMIR_PROMPT);
        assert.deepEqual(reloaded.savedPersonas, [custom]);
        assert.equal(saveSettings({ chatPersona: custom }).skinId, '独立皮肤');
        assert.deepEqual(normalizeSettings({ chatPersona: AIMIR_PROMPT }).savedPersonas, []);
    });
});
