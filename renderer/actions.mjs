import { input, ipcRenderer } from './dom.mjs';
import {
    BRIEF_KEYWORDS,
    FISH_LINES,
    MAX_HISTORY,
    QUOTES,
    state,
    saveBehavior,
    THINKING_TEXTS
} from './state.mjs';
import {
    clearActionTimeout,
    pickRandom,
    returnToIdle,
    setMouseInteractivity,
    showUserBubble,
    showBubble,
    startSleepRecovery,
    stopSleepRecovery,
    stopThinkingLoop,
    switchImg,
    updateLove,
    updateSpiritUI
} from './ui.mjs';

export function autoTalk() {
    const now = Date.now();

    if (now - state.lastAutoTalkTime < 10000) return;
    if (state.isSleeping || state.isThinking || document.activeElement === input) return;

    const idleLines = [
        '等待～～我随时随地在等待～',
        '其实退一万步来说的话，退一万有点累…',
        '一只狗切成三块会变成什么样？gogogo～',
        '快哉快哉，抱你不乖哦～小生不才未得主人宠爱',
        '北击匈奴，南极企鹅',
        '我要验牌！～'
    ];
    const loveHighLines = [
        '你今天怎么还不夸我…',
        '我在等你说话~',
        '对于你的KPI给到夯！',
        '爱你老己～'
    ];
    const complainLines = [
        '终于上班了，不然总担心要上班',
        '我现在比以前更有梗了，你想见我吗',
        '不会信息的是钙',
        '老板，我想申请精神离职...',
        '婉拒了哈',
        '什么时候内耗也能燃脂 就好了'
    ];

    let pool = idleLines;
    if (state.lovePoints > 45) {
        pool = pool.concat(loveHighLines);
    } else if (state.lovePoints < 20) {
        pool = complainLines;
    }

    showBubble(pickRandom(pool), 3000);
    state.lastAutoTalkTime = now;
}

export function goAction() {
    if (state.isSleeping) {
        showBubble('别叫了... 真的动不了了...');
        return;
    }

    clearActionTimeout();
    state.isGoing = true;
    switchImg('go');
    state.spirit -= 10;
    updateSpiritUI();
    showBubble(pickRandom(QUOTES.go));

    state.actionTimeout = setTimeout(() => {
        state.isGoing = false;
        returnToIdle();
    }, 4000);
}

export function eatAction() {
    state.behaviorMemory.feedCount += 1;
    saveBehavior();

    if (state.isSleeping) {
        showBubble('嘴都张不开了，等我睡醒再吃...');
        return;
    }

    if (state.behaviorMemory.petCount > 30) {
        showBubble('你是不是有点太喜欢摸牛马了。');
    }

    clearActionTimeout();
    state.isEating = true;
    switchImg('eat');
    state.spirit += 5;
    updateSpiritUI();
    showBubble(pickRandom(QUOTES.eat));

    state.actionTimeout = setTimeout(() => {
        state.isEating = false;
        returnToIdle();
    }, 4000);
}

export function forceSleep() {
    clearActionTimeout();
    state.isEating = false;
    state.isGoing = false;
    state.isThinking = false;
    state.isSleeping = true;
    switchImg('sleep');
    showBubble('我不行了... 牛马强制关机...', 5000);
    startSleepRecovery({ spiritStep: 1, wakeSpirit: 20, wakeMessage: '重启成功... 我又是一条好牛马。' });
}

export function handleManualSleep() {
    stopSleepRecovery();
    clearActionTimeout();
    state.isSleeping = true;
    switchImg('sleep');
    showBubble(pickRandom(QUOTES.sleep));
    startSleepRecovery({ spiritStep: 1.5, maxTicks: 5 });
}

function randomFishTime() {
    return Math.floor(Math.random() * (8 - 3 + 1) + 3) * 60000;
}

function triggerFishEvent() {
    if (state.isSleeping || state.isEating || state.isGoing || state.isThinking) return;

    showBubble(pickRandom(FISH_LINES), 8000);
    switchImg('serve');
}

export function startFishSystem() {
    setTimeout(() => {
        triggerFishEvent();
        startFishSystem();
    }, randomFishTime());
}

export function checkOfficeTime() {
    const now = new Date();
    const hours = now.getHours();
    const minutes = now.getMinutes();
    const timeStr = `${hours}:${minutes < 10 ? `0${minutes}` : minutes}`;

    if (state.lastTriggeredMinute === timeStr) return;

    if (timeStr === '10:00') {
        state.lastTriggeredMinute = timeStr;
        fetchDailyBrief();
    } else if (timeStr === '11:30') {
        state.lastTriggeredMinute = timeStr;
        showBubble('快 11:30 了，别卷了，该去食堂抢饭了！', 8000);
    } else if (timeStr === '14:30') {
        state.lastTriggeredMinute = timeStr;
        showBubble('下午两点半，是牛马最想辞职的时刻...', 8000);
    } else if (timeStr === '17:00') {
        state.lastTriggeredMinute = timeStr;
        showBubble('五点已到！准备好你的战略性撤退了吗？', 10000);
    }
}

export async function fetchDailyBrief() {
    showBubble('正在做的你的摸鱼简报...做完你的做你的...', 10000, { keepUserBubble: true });

    try {
        const summary = await ipcRenderer.invoke('get-daily-brief');
        showBubble(summary, null, { keepUserBubble: true });
    } catch (error) {
        console.error(error);
        showBubble('简报系统掉线了，摸鱼情报暂时失联。', 5000, { keepUserBubble: true });
    }
}

export async function fetchAI(userText) {
    state.behaviorMemory.chatCount += 1;
    saveBehavior();

    if (state.isSleeping || state.isThinking) return;

    state.isThinking = true;
    state.streamingReply = '';
    showUserBubble(userText);
    switchImg('serve');
    showBubble(pickRandom(THINKING_TEXTS), null, { keepUserBubble: true });
    stopThinkingLoop();

    state.thinkingTimer = setInterval(() => {
        if (!state.isThinking) return;

        showBubble(pickRandom(THINKING_TEXTS), null, { keepUserBubble: true });
    }, 1500);

    try {
        const reply = await ipcRenderer.invoke('get-response', userText, state.chatHistory);
        state.chatHistory.push({ role: 'user', content: userText });
        state.chatHistory.push({ role: 'assistant', content: reply });

        if (state.chatHistory.length > MAX_HISTORY) {
            state.chatHistory = state.chatHistory.slice(-MAX_HISTORY);
        }

        if (!state.streamingReply || state.streamingReply !== reply) {
            showBubble(reply, null, { keepUserBubble: true });
        }
    } catch (error) {
        console.error(error);
        showBubble('网络炸了...', null, { keepUserBubble: true });
    } finally {
        stopThinkingLoop();
        state.isThinking = false;
        state.streamingReply = '';
        returnToIdle();
    }
}

export function handleChatResponseChunk(partialReply) {
    if (typeof partialReply !== 'string' || !partialReply) return;

    state.streamingReply = partialReply;
    stopThinkingLoop();
    showBubble(partialReply, null, { keepUserBubble: true });
}

export function handleInputMouseEnter() {
    setMouseInteractivity(false);
}

export function handlePetMouseEnter() {
    setMouseInteractivity(false);

    if (state.isSleeping) return;
    if (document.activeElement === input) return;

    if (state.leaveTimer) {
        clearTimeout(state.leaveTimer);
        state.leaveTimer = null;
    }

    if (state.isEating || state.isGoing || state.isThinking) return;

    state.isHovered = true;
    switchImg('serve');
    showBubble(pickRandom(QUOTES.serve));
}

export function handlePetMouseLeave() {
    state.isHovered = false;

    if (state.leaveTimer) {
        clearTimeout(state.leaveTimer);
    }

    state.leaveTimer = setTimeout(() => {
        if (!state.isHovered && !state.isSleeping && !state.isEating && !state.isGoing && !state.isThinking) {
            setMouseInteractivity(true, { forward: true });
        }
    }, 60000);
}

export function handleChatInputKeydown(event) {
    if (event.isComposing) return;
    if (event.key !== 'Enter' || event.shiftKey) return;

    event.preventDefault();

    const value = input.value.trim();
    if (!value) return;

    input.value = '';

    if (BRIEF_KEYWORDS.some((keyword) => value.includes(keyword)) && !state.isSleeping) {
        showUserBubble(value);
        fetchDailyBrief();
        return;
    }

    if (!state.isSleeping && !state.isThinking) {
        fetchAI(value);
    } else if (state.isSleeping) {
        showUserBubble(value);
        showBubble('（呼噜中...睡得很死，完全不想理你）', 2000, { keepUserBubble: true });
    }
}

export function handleHeartClick() {
    if (state.isSleeping) return;

    state.behaviorMemory.petCount += 1;
    saveBehavior();
    updateLove(1);
    showBubble('摸牛马能涨KPI吗？');
    switchImg('serve');
}

export function handleScheduleAlert(text) {
    showBubble(`⏰ ${text}`, 10000);
}

export function handleDailyBriefStatus(message) {
    showBubble(message, 4000, { keepUserBubble: true });
}

export function handleOpenClawStatus(status) {
    if (!status || typeof status.message !== 'string') return;

    const prefix = status.ok ? '[OpenClaw] ' : '[OpenClaw 检查] ';
    showBubble(`${prefix}${status.message}`, 6000);
}

export function startSpiritLoop() {
    setInterval(() => {
        if (state.isSleeping || state.isEating) return;

        if (state.spirit > 0) {
            state.spirit -= 1;
            updateSpiritUI();

            if (state.spirit <= 0) {
                state.spirit = 0;
                forceSleep();
            }
        }
    }, 72000);
}
