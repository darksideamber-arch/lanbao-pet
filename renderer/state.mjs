import { aimirLines } from './aimir-lines.mjs';
import { DEFAULT_FORM_ID, getForm } from './forms.mjs';

function safeParseJSON(raw, fallback) {
    try {
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch (error) {
        console.error('本地数据解析失败:', error);
        return fallback;
    }
}

function normalizeCounter(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizeBehaviorMemory(rawBehavior) {
    const behavior = rawBehavior && typeof rawBehavior === 'object' ? rawBehavior : {};

    return {
        petCount: normalizeCounter(behavior.petCount),
        introCount: Math.floor(normalizeCounter(behavior.introCount))
    };
}

export function isCoffeeTimeWindow(date = new Date()) {
    const hours = date.getHours();
    const minutes = date.getMinutes();
    return hours === 10 && minutes >= 30;
}

export const MAX_HISTORY = 8;

const DEFAULT_BEHAVIOR_MEMORY = { petCount: 0 };

let initialLovePoints = Number.parseInt(localStorage.getItem('lanbao_love_pts') || '5', 10);
if (Number.isNaN(initialLovePoints)) {
    initialLovePoints = 5;
}

let spirit = 100;

export const state = {
    isSleeping: false,
    isThinking: false,
    isEating: false,
    isHovered: false,
    leaveTimer: null,
    currentState: 'idle',
    lastPetPose: null,
    actionTimeout: null,
    bubbleTimeout: null,
    sleepRecoveryTimer: null,
    thinkingTimer: null,
    windowResizeFrame: null,
    streamingReply: '',
    hasUserBubble: false,
    // 气泡里这句话是谁（source：'chat' 是蓝宝的回复，'work' 是干活状态的播报，'' 是其他）在什么时候说的。
    // 干活状态的播报据此决定要不要等一等再开口（见 renderer/work-status.mjs）
    bubbleShownAt: 0,
    bubbleSource: '',
    get spirit() { return spirit; },
    set spirit(value) {
        if (Number.isFinite(value)) spirit = Math.min(100, Math.max(0, value));
    },
    lowEnergyCooldown: false,
    baseWindowHeight: window.innerHeight,
    basePetHeight: 0,
    requestedWindowHeight: window.innerHeight,
    checkingCare: false,
    lastTriggeredMinute: '',
    lastCoffeePromptDate: '',
    currentForm: DEFAULT_FORM_ID,
    isDragging: false,
    isTransforming: false,
    // 待命模式：主窗口缩成 100×100，显示待命插画（见 main.js setStandbyMode）
    standby: false,
    // 在场状态：active / away / sleep / locked（见 presence.mjs）
    presence: 'active',
    // 这一觉是谁让睡的：'presence'（人不在）或 'locked'（锁屏）；手动小憩、没电强制关机时为 null
    sleepSource: null,
    lockedWasSleeping: false,
    // 主进程下发的设置里，渲染层用得到的部分（见 settings.mjs）
    settings: {
        doNotDisturb: false,
        talkFrequency: 'normal',
        temporaryChat: false,
        petName: '蓝宝',
        petForm: 'lanbao',
        soundEnabled: true,
        soundVolume: 0.6,
        soundPicks: {}
    },
    chatHistory: [],
    lovePoints: initialLovePoints,
    behaviorMemory: normalizeBehaviorMemory(safeParseJSON(
        localStorage.getItem('lanbao_behavior') || JSON.stringify(DEFAULT_BEHAVIOR_MEMORY),
        DEFAULT_BEHAVIOR_MEMORY
    ))
};

// 当前形态的数据：精灵图、台词、界面文案都在里面
export function getActiveForm() {
    const form = getForm(state.currentForm);
    if (state.settings.workPersona !== 'aimir') return form;
    return {
        ...form,
        inputPlaceholder: '给艾米尔写张便条…',
        lines: { ...form.lines, ...aimirLines }
    };
}

// 把台词里的「蓝宝」换成朋友起的昵称（没有自定义时原样返回）
export function personalize(text) {
    const name = state.settings.petName || '蓝宝';
    return String(text || '').replaceAll('蓝宝', name);
}

export function saveBehavior() {
    localStorage.setItem('lanbao_behavior', JSON.stringify(state.behaviorMemory));
}

export function saveLovePoints() {
    localStorage.setItem('lanbao_love_pts', state.lovePoints);
}
