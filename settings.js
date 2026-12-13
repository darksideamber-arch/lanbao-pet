// 用户设置的读写与校验。设置保存在 Electron userData 目录下的 settings.json，
// 测试时用 LANBAO_DATA_DIR 指到临时目录即可隔离。
const { loadJson, saveJson } = require('./storage');

const SETTINGS_FILE = 'settings.json';

// 窗口缩放：范围与可选档位
const SCALE_MIN = 0.75;
const SCALE_MAX = 1.5;
const SCALE_STEP = 0.25;
const SCALE_OPTIONS = [0.75, 1, 1.25, 1.5];

// 离开多久后自动睡着（分钟），0 表示从不
const IDLE_SLEEP_OPTIONS = [3, 5, 10, 0];

const DEFAULT_SETTINGS = Object.freeze({
    scale: 1,
    openAtLogin: false,
    voiceBlips: false,
    doNotDisturb: false,
    idleSleepMinutes: 5,
    // AI 干活状态联动：在本机开一个只收状态的接口，别的 AI 工具把“开始干活 / 等人确认 / 干完了 / 出错了”报给蓝宝
    workStatus: true
});

function normalizeScale(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_SETTINGS.scale;

    const snapped = Math.round(parsed / SCALE_STEP) * SCALE_STEP;
    return Math.min(SCALE_MAX, Math.max(SCALE_MIN, Number(snapped.toFixed(2))));
}

function normalizeBoolean(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}

function normalizeIdleSleepMinutes(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_SETTINGS.idleSleepMinutes;
    if (IDLE_SLEEP_OPTIONS.includes(parsed)) return parsed;

    // 不在档位上的值取最接近的档位（“从不”只能显式选）
    return IDLE_SLEEP_OPTIONS
        .filter((minutes) => minutes > 0)
        .reduce((best, minutes) => (
            Math.abs(minutes - parsed) < Math.abs(best - parsed) ? minutes : best
        ));
}

function normalizeSettings(rawSettings) {
    const raw = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};

    return {
        scale: normalizeScale(raw.scale),
        openAtLogin: normalizeBoolean(raw.openAtLogin, DEFAULT_SETTINGS.openAtLogin),
        voiceBlips: normalizeBoolean(raw.voiceBlips, DEFAULT_SETTINGS.voiceBlips),
        doNotDisturb: normalizeBoolean(raw.doNotDisturb, DEFAULT_SETTINGS.doNotDisturb),
        idleSleepMinutes: normalizeIdleSleepMinutes(raw.idleSleepMinutes),
        workStatus: normalizeBoolean(raw.workStatus, DEFAULT_SETTINGS.workStatus)
    };
}

function loadSettings() {
    return normalizeSettings(loadJson(SETTINGS_FILE, {}));
}

function saveSettings(patch) {
    const nextSettings = normalizeSettings({ ...loadSettings(), ...(patch || {}) });
    saveJson(SETTINGS_FILE, nextSettings);
    return nextSettings;
}

module.exports = {
    DEFAULT_SETTINGS,
    IDLE_SLEEP_OPTIONS,
    SCALE_MAX,
    SCALE_MIN,
    SCALE_OPTIONS,
    SCALE_STEP,
    SETTINGS_FILE,
    loadSettings,
    normalizeSettings,
    saveSettings
};
