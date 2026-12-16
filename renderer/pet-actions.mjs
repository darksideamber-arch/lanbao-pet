import { input } from './dom.mjs';
import {
    isCoffeeTimeWindow,
    state,
    getActiveForm,
    saveBehavior
} from './state.mjs';
import {
    clearActionTimeout,
    pickRandom,
    returnToIdle,
    setMouseInteractivity,
    showBubble,
    startSleepRecovery,
    stopSleepRecovery,
    switchImg,
    updateLove,
    updateSpiritUI
} from './ui.mjs';
import { shouldStayQuiet } from './presence.mjs';
import { playPatMotion } from './window-drag.mjs';
import { workTapLine } from './work-status.mjs';
import { playSound } from './sounds.mjs';

const FALLBACK_REMIND_WATER = ['该喝水啦，去倒杯水休息一下喵～'];
const FALLBACK_REMIND_SIT = ['起来动一动吧，别一直坐着喵～'];

// 主进程发来的提醒：喝水 / 久坐。蓝宝自己开口说一句 + 响一下（睡觉时不吵醒）
export function handlePetReminder(kind) {
    if (kind !== 'water' && kind !== 'sit') return;
    if (state.isSleeping) return;

    const { lines } = getActiveForm();
    const list = kind === 'water'
        ? (lines.remindWater || FALLBACK_REMIND_WATER)
        : (lines.remindSit || FALLBACK_REMIND_SIT);
    if (!Array.isArray(list) || list.length === 0) return;

    showBubble(pickRandom(list), 8000);
    playSound('reply');
}

export function autoTalk() {
    const now = Date.now();

    if (now - state.lastAutoTalkTime < 10000) return;
    if (state.isSleeping || state.isThinking || document.activeElement === input) return;
    // 人不在电脑前，或开了勿扰：不主动碎碎念
    if (shouldStayQuiet()) return;

    const { autoTalk: autoTalkLines } = getActiveForm().lines;

    let pool = autoTalkLines.idle;
    if (state.lovePoints > 45) {
        pool = pool.concat(autoTalkLines.loveHigh);
    } else if (state.lovePoints < 20) {
        pool = autoTalkLines.complain;
    }

    showBubble(pickRandom(pool), 3000);
    state.lastAutoTalkTime = now;
}

// 提示音 'action' 只在吃饭和睡觉时响；摸头、拖拽、点爱心不响
export function eatAction() {
    const { lines } = getActiveForm();

    if (state.isSleeping) {
        showBubble(lines.refuse.eat);
        return;
    }

    if (state.behaviorMemory.petCount > 30) {
        showBubble(lines.petTooMuch);
    }

    clearActionTimeout();
    state.isEating = true;
    switchImg('eat');
    state.spirit += 5;
    updateSpiritUI();
    showBubble(pickRandom(lines.quotes.eat));
    playSound('action');

    state.actionTimeout = setTimeout(() => {
        state.isEating = false;
        returnToIdle();
    }, 4000);
}

export function forceSleep() {
    const { lines } = getActiveForm();

    clearActionTimeout();
    state.isEating = false;
    state.isThinking = false;
    state.isSleeping = true;
    switchImg('sleep');
    showBubble(lines.forceSleep, 5000);
    startSleepRecovery({ spiritStep: 1, wakeSpirit: 20, wakeMessage: lines.reboot });
}

export function handleManualSleep() {
    stopSleepRecovery();
    clearActionTimeout();
    // 先响再睡：playSound 在 isSleeping 时不响
    playSound('action');
    state.isSleeping = true;
    switchImg('sleep');
    showBubble(pickRandom(getActiveForm().lines.quotes.sleep));
    startSleepRecovery({ spiritStep: 1.5, maxTicks: 5 });
}

function randomFishTime() {
    return Math.floor(Math.random() * (8 - 3 + 1) + 3) * 60000;
}

function triggerFishEvent() {
    if (state.isSleeping || state.isEating || state.isThinking) return;
    if (shouldStayQuiet()) return;

    showBubble(pickRandom(getActiveForm().lines.fish), 8000);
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
    const { lines } = getActiveForm();

    if (isCoffeeTimeWindow(now)) {
        if (!state.isSleeping && !state.isEating && !state.isThinking && !state.isHovered) {
            switchImg('coffee');
        }
    } else if (state.currentState === 'coffee' && !state.isSleeping && !state.isEating && !state.isThinking) {
        returnToIdle();
    }

    // 人不在电脑前或开了勿扰：只换图，不弹提醒（回到工位时还在咖啡时段的话，提醒会补上）
    if (shouldStayQuiet()) return;

    if (isCoffeeTimeWindow(now) && state.lastCoffeePromptDate !== todayKey) {
        state.lastCoffeePromptDate = todayKey;
        showBubble(lines.office.coffee, 10000);
    }

    if (state.lastTriggeredMinute === reminderKey) return;

    if (timeStr === '11:30') {
        state.lastTriggeredMinute = reminderKey;
        showBubble(lines.office.lunch, 8000);
    } else if (timeStr === '14:30') {
        state.lastTriggeredMinute = reminderKey;
        showBubble(lines.office.afternoon, 8000);
    } else if (timeStr === '17:00') {
        state.lastTriggeredMinute = reminderKey;
        showBubble(lines.office.offWork, 10000);
    }
}

export function handleInputMouseEnter() {
    setMouseInteractivity(false);
}

// 悬停该不该冒头打招呼：纯函数在 guards.mjs 里，pointerOnChatUi 由下面的坐标反查得出
import { shouldGreetOnHover } from './guards.mjs';
export { shouldGreetOnHover };

// 指针是不是落在聊天界面上。mouseenter 的 target 永远是 #pet-face 本身，
// 靠坐标反查元素才分得清“落在气泡上”和“落在蓝宝身上”。
function isPointerOnChatUi(event) {
    const x = event?.clientX;
    const y = event?.clientY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (typeof document.elementFromPoint !== 'function') return false;

    const hit = document.elementFromPoint(x, y);
    return Boolean(hit && typeof hit.closest === 'function' && hit.closest('#chat-bubble-container, .input-box-wrap'));
}

export function handlePetMouseEnter(event) {
    setMouseInteractivity(false);

    if (state.leaveTimer) {
        clearTimeout(state.leaveTimer);
        state.leaveTimer = null;
    }

    if (!shouldGreetOnHover({
        pointerOnChatUi: isPointerOnChatUi(event),
        isSleeping: state.isSleeping,
        inputFocused: document.activeElement === input,
        isEating: state.isEating,
        isThinking: state.isThinking
    })) return;

    state.isHovered = true;
    switchImg('serve');
    showBubble(pickRandom(getActiveForm().lines.quotes.serve));
}

export function handlePetMouseLeave() {
    state.isHovered = false;

    if (state.leaveTimer) {
        clearTimeout(state.leaveTimer);
    }

    state.leaveTimer = setTimeout(() => {
        if (!state.isHovered && !state.isSleeping && !state.isEating && !state.isThinking) {
            setMouseInteractivity(true, { forward: true });
        }
    }, 60000);
}

// 摸一下：亲密度 +1，说句撒娇的话。line 用于替换撒娇台词（比如有别的 AI 工具在干活时改为汇报进度）
function petOnce(line) {
    state.behaviorMemory.petCount += 1;
    saveBehavior();
    updateLove(1);
    showBubble(line || pickRandom(getActiveForm().lines.quotes.pet));
    switchImg('serve');
}

export function handleHeartClick() {
    if (state.isSleeping) return;

    petOnce();
}

// 轻点身体 = 摸头：和点爱心是同一件事，另外压一下再弹回来。
// 有别的 AI 工具在干活时，这次轻点改为汇报进度
export function handlePetTap() {
    if (state.isSleeping) return;

    playPatMotion();
    petOnce(workTapLine());
    playSound('tap');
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
