// 在场感知在渲染层的落地：主进程每 10 秒报告一次在场状态，这里据此安静、睡着回血、人回来再叫醒问好。
//
//   active  正常
//   away    发呆：不再主动碎碎念，也不做待机小动作
//   sleep   睡着回血，直到人回来
//   locked  锁屏：换成睡姿、动画全停，解锁后恢复

import { state, getActiveForm } from './state.mjs';
import {
    clearActionTimeout,
    pickRandom,
    returnToIdle,
    showBubble,
    startSleepRecovery,
    stopSleepRecovery,
    switchImg
} from './ui.mjs';

const PRESENCE_STATES = ['active', 'away', 'sleep', 'locked'];

// 人不在时的主动行为（碎碎念、时段提醒、摸鱼小剧场）都要让路；勿扰模式下也一样
export function shouldStayQuiet() {
    return state.presence !== 'active' || state.settings.doNotDisturb;
}

function enterSleep() {
    clearActionTimeout();
    state.isSleeping = true;
    state.sleepSource = 'presence';
    switchImg('sleep');
    // 回满血也不自己醒，等人回来再叫醒
    startSleepRecovery({ spiritStep: 1.5 });
}

function wakeUp() {
    stopSleepRecovery();
    state.isSleeping = false;
    state.sleepSource = null;
    state.spirit = Math.min(100, state.spirit);
    returnToIdle();
}

function enterLocked() {
    state.lockedWasSleeping = state.isSleeping;
    if (state.isSleeping) return;

    clearActionTimeout();
    state.isSleeping = true;
    state.sleepSource = 'locked';
    switchImg('sleep');
}

function leaveLocked() {
    if (state.sleepSource !== 'locked') return;

    state.isSleeping = false;
    state.sleepSource = null;
    returnToIdle();
}

/**
 * 幂等：每个周期都会被调用一次，所以正在吃饭、想事情时被打断的“睡着”会在下一个周期自动补上。
 */
export function applyPresence(presence) {
    if (!PRESENCE_STATES.includes(presence)) return;

    const previous = state.presence;
    state.presence = presence;
    document.body.dataset.presence = presence;

    if (presence === 'active') {
        const wasAway = previous !== 'active';
        leaveLocked();
        if (state.sleepSource === 'presence') wakeUp();

        if (wasAway && !state.isSleeping && !state.settings.doNotDisturb) {
            showBubble(pickRandom(getActiveForm().lines.back), 5000);
        }
        return;
    }

    if (presence === 'locked') {
        if (previous !== 'locked') enterLocked();
        return;
    }

    // 思考、吃饭、起飞这几种几秒钟就结束的动作先让它们自己收尾
    const isBusy = state.isThinking || state.isEating || state.isGoing;
    if (presence === 'sleep' && !state.isSleeping && !isBusy) {
        enterSleep();
    }
    // away：只是安静下来，不换图
}
