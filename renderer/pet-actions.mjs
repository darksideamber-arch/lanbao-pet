import { input } from './dom.mjs';
import {
    FISH_LINES,
    QUOTES,
    isCoffeeTimeWindow,
    state,
    saveBehavior
} from './state.mjs';
import {
    clearActionTimeout,
    pickRandom,
    playReminderSound,
    returnToIdle,
    setMouseInteractivity,
    showBubble,
    startSleepRecovery,
    stopSleepRecovery,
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
        '节约用驴人人有责'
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
        '不回信息的是钙',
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
    const todayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const reminderKey = `${todayKey} ${timeStr}`;

    if (isCoffeeTimeWindow(now)) {
        if (!state.isSleeping && !state.isEating && !state.isGoing && !state.isThinking && !state.isHovered) {
            switchImg('coffee');
        }

        if (state.lastCoffeePromptDate !== todayKey) {
            state.lastCoffeePromptDate = todayKey;
            showBubble('一起coffee chat吗？', 10000);
        }
    } else if (state.currentState === 'coffee' && !state.isSleeping && !state.isEating && !state.isGoing && !state.isThinking) {
        returnToIdle();
    }

    if (state.lastTriggeredMinute === reminderKey) return;

    if (timeStr === '11:30') {
        state.lastTriggeredMinute = reminderKey;
        showBubble('快 11:30 了，别卷了，该去食堂抢饭了！', 8000);
    } else if (timeStr === '14:30') {
        state.lastTriggeredMinute = reminderKey;
        showBubble('下午两点半，是牛马最想辞职的时刻...', 8000);
    } else if (timeStr === '17:00') {
        state.lastTriggeredMinute = reminderKey;
        showBubble('五点已到！准备好你的战略性撤退了吗？', 10000);
    }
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

export function handleHeartClick() {
    if (state.isSleeping) return;

    state.behaviorMemory.petCount += 1;
    saveBehavior();
    updateLove(1);
    showBubble(pickRandom(QUOTES.pet));
    switchImg('serve');
}

export function handleScheduleAlert(text) {
    playReminderSound();
    showBubble(`⏰ ${text}`, 10000);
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
