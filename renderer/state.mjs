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
        chatCount: normalizeCounter(behavior.chatCount),
        feedCount: normalizeCounter(behavior.feedCount)
    };
}

export function isCoffeeTimeWindow(date = new Date()) {
    const hours = date.getHours();
    const minutes = date.getMinutes();
    return hours === 10 && minutes >= 30;
}

export const MAX_HISTORY = 8;
export const THINKING_TEXTS = [
    '让我想想怎么回你这个牛马...',
    '别急别急，在干了！',
    '我去问下隔壁AI...',
    '完了有点不会了...',
    '等我翻一下摸鱼手册...',
    '有点复杂，等我编一下...'
];
export const FISH_LINES = [
    '我决定先摸鱼三分钟。',
    '老板的梦想，是我的噩梦。',
    '我怀疑今天不适合上班。',
    '先发个呆，等灵感加载。',
    '刚才那个需求，我决定假装没看到。',
    '工作使我困倦。',
    '牛马需要短暂放空。',
    '我在思考人生，其实是在发呆。',
    '今天的效率已经用完了。',
    '摸鱼是为了更好地工作。'
];
export const QUOTES = {
    idle: [
        '又是新的一天，卷起来吧！',
        '再干两年就退休…指精神退休。',
        'KPI又要追着我跑了。'
    ],
    serve: [
        '只要我不干活，Bug就永远追不上我。',
        '您好，很不高兴为您服务喵。',
        '别催，牛马也要缓口气。',
        '这个Bug建议通过离职来解决~'
    ],
    eat: [
        '牛马也得补充点能量。',
        '先吃两口，再继续卷。',
        '这顿算工伤餐。',
        '干饭不积极，思想有问题！'
    ],
    sleep: [
        '先躺会儿，老板来了再叫我。',
        '充电中…牛马也会没电。',
        'ZZZ... 别吵，正在做财务自由的白日梦喵...',
        '让我缓缓，灵魂都加班了。'
    ],
    go: [
        '只要跑得快，需求就追不上我！',
        'GO! GO! GO! 谁也别想拦着我下班！',
        '开溜了，老板再见了哈哈哈哈！'
    ],
    pet: [
        '爱上我了嘛？',
        '打工人也需要被爱🥲',
        '别摸了，老板在看你屏幕',
        '你这样我会误会的',
        '继续摸，我还能再卷一会'
    ]
};

const DEFAULT_BEHAVIOR_MEMORY = { petCount: 0, chatCount: 0, feedCount: 0 };

let initialLovePoints = Number.parseInt(localStorage.getItem('lanbao_love_pts') || '5', 10);
if (Number.isNaN(initialLovePoints)) {
    initialLovePoints = 5;
}

export const state = {
    isSleeping: false,
    isThinking: false,
    isEating: false,
    isGoing: false,
    isHovered: false,
    leaveTimer: null,
    currentState: 'idle',
    actionTimeout: null,
    bubbleTimeout: null,
    sleepRecoveryTimer: null,
    thinkingTimer: null,
    windowResizeFrame: null,
    streamingReply: '',
    hasUserBubble: false,
    spirit: 100,
    lowEnergyCooldown: false,
    baseWindowHeight: window.innerHeight,
    basePetHeight: 0,
    requestedWindowHeight: window.innerHeight,
    lastAutoTalkTime: 0,
    lastTriggeredMinute: '',
    lastCoffeePromptDate: '',
    chatHistory: [],
    lovePoints: initialLovePoints,
    behaviorMemory: normalizeBehaviorMemory(safeParseJSON(
        localStorage.getItem('lanbao_behavior') || JSON.stringify(DEFAULT_BEHAVIOR_MEMORY),
        DEFAULT_BEHAVIOR_MEMORY
    ))
};

export function saveBehavior() {
    localStorage.setItem('lanbao_behavior', JSON.stringify(state.behaviorMemory));
}

export function saveLovePoints() {
    localStorage.setItem('lanbao_love_pts', state.lovePoints);
}
