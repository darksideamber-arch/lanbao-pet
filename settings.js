// 用户设置的读写与校验。设置保存在 Electron userData 目录下的 settings.json，
// 测试时用 LANBAO_DATA_DIR 指到临时目录即可隔离。
const { loadJson, saveJson } = require('./storage');
const { normalizeSoundPicks } = require('./sounds');

const AIMIR_PROMPT = require('node:fs').readFileSync(
    require('node:path').join(__dirname, 'docs/aimir/persona.txt'), 'utf8'
).trim().replace(/\r\n/g, '\n');
const SETTINGS_FILE = 'settings.json';
const SETUP_STEPS = Object.freeze(['welcome', 'play', 'sounds', 'settings', 'api', 'hooks']);

// 窗口缩放：范围与可选档位
const SCALE_MIN = 0.75;
const SCALE_MAX = 1.5;
const SCALE_STEP = 0.25;
const SCALE_OPTIONS = [0.75, 1, 1.25, 1.5];

// 离开多久后自动睡着（分钟），0 表示从不
const IDLE_SLEEP_OPTIONS = [3, 5, 10, 0];

// 提醒间隔（分钟），0 表示关闭这一类提醒
const WATER_INTERVAL_OPTIONS = [0, 30, 60, 90, 120];
const SIT_INTERVAL_OPTIONS = [0, 30, 45, 60, 90];

// 桌宠的性格（形态）可选值，和 renderer/forms.mjs 的 FORMS、personas.js 的 PERSONAS 一一对应
const PET_FORM_IDS = Object.freeze(['lanbao', 'caishen', 'niuma', 'zhenhuan']);

// 提示音默认选中的音色（来自 assets/sounds/manifest.json 各类别的 default）
const DEFAULT_SOUND_PICKS = Object.freeze(normalizeSoundPicks(null));

const DEFAULT_SETTINGS = Object.freeze({
    temporaryChat: false,
    autoMemory: true,
    dateCare: true,
    memoryCare: true,
    talkFrequency: 'normal',
    scale: 1,
    openAtLogin: false,
    // 手动勿扰：开启后整个蓝宝隐藏，托盘图标带小月亮
    doNotDisturb: false,
    // 自动勿扰：全屏应用 / 玩游戏 / 锁屏时自动进入勿扰，退出就恢复
    autoDoNotDisturb: true,
    idleSleepMinutes: 5,
    // 跟随 macOS 所有桌面空间（Space）和全屏应用
    followSpaces: true,
    // 上次拖拽停稳后的桌面坐标 { x, y }，null 表示由系统决定
    windowPosition: null,
    // 待命模式下小头像的位置 { x, y }，null 表示默认（右上角）
    standbyPosition: null,
    // AI 干活状态联动：在本机开一个只收状态的接口，别的 AI 工具把“开始干活 / 等人确认 / 干完了 / 出错了”报给蓝宝
    workStatus: true,
    codexLocalActivity: false,
    // AI 等你确认或出错时发送系统通知（勿扰模式下自动静默）
    workNotify: true,
    // 提醒：喝水 / 久坐时蓝宝主动提醒（勿扰时不打扰）
    reminderEnabled: true,
    waterIntervalMinutes: 60,
    sitIntervalMinutes: 45,
    // 提示音：AI 等你确认 / 干完了 / 出错、回复完、吃饭睡觉摸摸时响一声
    soundEnabled: true,
    soundVolume: 0.6,
    // 每个提示音类别当前选中的音色（类别 id → 文件名）
    soundPicks: DEFAULT_SOUND_PICKS,
    // 桌宠向导里定的昵称与性格
    petName: '蓝宝',
    petForm: 'lanbao',
    chatPersona: '',
    savedPersonas: Object.freeze([]),
    // 皮肤工坊：userData/skins/<名字>/ 里的自定义皮肤；'' = 默认皮肤
    skinId: '',
    // 只在首次向导中记录所在页。配置 API 或接入工具都不能替代最后的确认。
    setupStep: 'welcome',
    setupCompleted: false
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

function normalizeWindowPosition(value) {
    if (!value || typeof value !== 'object') return null;

    const x = Number(value.x);
    const y = Number(value.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: Math.round(x), y: Math.round(y) };
}

function normalizeReminderInterval(value, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    if (parsed <= 0) return 0;
    return Math.min(480, Math.max(1, Math.round(parsed)));
}

function normalizeSoundVolume(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_SETTINGS.soundVolume;
    return Math.round(Math.min(1, Math.max(0, parsed)) * 100) / 100;
}

function normalizePetName(value) {
    const name = String(value == null ? '' : value).trim().slice(0, 12);
    return name || DEFAULT_SETTINGS.petName;
}

function normalizeSkinId(value) {
    return String(value == null ? '' : value).trim().slice(0, 80);
}

function normalizePetForm(value) {
    return PET_FORM_IDS.includes(value) ? value : DEFAULT_SETTINGS.petForm;
}

function personaText(value) {
    return typeof value === 'string' && value.length <= 6000 ? value.trim().replace(/\r\n/g, '\n') : '';
}

function normalizeSettings(rawSettings) {
    const raw = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};

    const chatPersona = personaText(raw.chatPersona);
    const library = Array.isArray(raw.savedPersonas) ? raw.savedPersonas : [];
    // 旧版本只有正在使用的文本，第一次读取时也把它收进列表。
    const savedPersonas = [...new Set([...library, chatPersona].map(personaText))]
        .filter(text => text && text !== AIMIR_PROMPT);

    return {
        ...require('./role-studio').rolePrefs(raw),
        temporaryChat: normalizeBoolean(raw.temporaryChat, false),
        autoMemory: normalizeBoolean(raw.autoMemory, true),
        dateCare: normalizeBoolean(raw.dateCare, true),
        memoryCare: normalizeBoolean(raw.memoryCare, true),
        talkFrequency: ['off', 'rare', 'normal', 'often'].includes(raw.talkFrequency)
            ? raw.talkFrequency : DEFAULT_SETTINGS.talkFrequency,
        scale: normalizeScale(raw.scale),
        openAtLogin: normalizeBoolean(raw.openAtLogin, DEFAULT_SETTINGS.openAtLogin),
        doNotDisturb: normalizeBoolean(raw.doNotDisturb, DEFAULT_SETTINGS.doNotDisturb),
        autoDoNotDisturb: normalizeBoolean(raw.autoDoNotDisturb, DEFAULT_SETTINGS.autoDoNotDisturb),
        idleSleepMinutes: normalizeIdleSleepMinutes(raw.idleSleepMinutes),
        followSpaces: normalizeBoolean(raw.followSpaces, DEFAULT_SETTINGS.followSpaces),
        windowPosition: normalizeWindowPosition(raw.windowPosition),
        standbyPosition: normalizeWindowPosition(raw.standbyPosition),
        workStatus: normalizeBoolean(raw.workStatus, DEFAULT_SETTINGS.workStatus),
        codexLocalActivity: raw.codexLocalActivity === true,
        workNotify: normalizeBoolean(raw.workNotify, DEFAULT_SETTINGS.workNotify),
        reminderEnabled: normalizeBoolean(raw.reminderEnabled, DEFAULT_SETTINGS.reminderEnabled),
        waterIntervalMinutes: normalizeReminderInterval(raw.waterIntervalMinutes, DEFAULT_SETTINGS.waterIntervalMinutes),
        sitIntervalMinutes: normalizeReminderInterval(raw.sitIntervalMinutes, DEFAULT_SETTINGS.sitIntervalMinutes),
        soundEnabled: normalizeBoolean(raw.soundEnabled, DEFAULT_SETTINGS.soundEnabled),
        soundVolume: normalizeSoundVolume(raw.soundVolume),
        soundPicks: normalizeSoundPicks(raw.soundPicks),
        petName: normalizePetName(raw.petName),
        petForm: normalizePetForm(raw.petForm),
        chatPersona,
        savedPersonas,
        skinId: normalizeSkinId(raw.skinId),
        setupStep: raw.setupCompleted !== true && SETUP_STEPS.includes(raw.setupStep)
            ? raw.setupStep : DEFAULT_SETTINGS.setupStep,
        setupCompleted: normalizeBoolean(raw.setupCompleted, DEFAULT_SETTINGS.setupCompleted)
    };
}

function loadSettings() {
    return normalizeSettings(loadJson(SETTINGS_FILE, {}));
}

// 只在启动时清除手动勿扰。运行期间保存其他设置也会读盘，不能在 loadSettings 里重置。
function loadStartupSettings() {
    const settings = loadSettings();
    if (!settings.doNotDisturb) return settings;
    settings.doNotDisturb = false;
    saveJson(SETTINGS_FILE, settings);
    return settings;
}

function saveSettings(patch) {
    const nextSettings = normalizeSettings({ ...loadSettings(), ...(patch || {}) });
    saveJson(SETTINGS_FILE, nextSettings);
    return nextSettings;
}

module.exports = {
    AIMIR_PROMPT,
    DEFAULT_SETTINGS,
    DEFAULT_SOUND_PICKS,
    IDLE_SLEEP_OPTIONS,
    PET_FORM_IDS,
    isBuiltinSkin: id => typeof id === 'string' && id.startsWith('builtin:') && PET_FORM_IDS.includes(id.slice(8)),
    WATER_INTERVAL_OPTIONS,
    SIT_INTERVAL_OPTIONS,
    SCALE_MAX,
    SCALE_MIN,
    SCALE_OPTIONS,
    SCALE_STEP,
    SETTINGS_FILE,
    SETUP_STEPS,
    loadSettings,
    loadStartupSettings,
    normalizeSettings,
    saveSettings
};
