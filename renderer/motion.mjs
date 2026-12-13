// 动作执行器：把 idle-motion.mjs 里的关键帧真正播到 .motion-layer 上。
// 动作只作用在这一层，和 .pet-stage 的变身动画、.pet-layer 的状态动画互不抢 transform。
// 用 Web Animations API：一段放完就结束，不像 CSS 无限动画那样需要一直重绘。

import { motionLayer } from './dom.mjs';
import {
    IMPACT_MOTIONS,
    MOTIONS,
    WORK_MOTIONS,
    canPlayIdleMotion,
    impactMotionName,
    nextIdleDelayMs,
    pickIdleMotion
} from './idle-motion.mjs';
import { state } from './state.mjs';

const FIRST_MOTION_DELAY_MS = 1500;

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let idleTimer = null;
let idleRunning = false;
let currentAnimation = null;

export function prefersReducedMotion() {
    return reducedMotionQuery.matches;
}

// 同一时间只播一个动作：新动作来了就取消旧的
export function playMotion(name) {
    const motion = MOTIONS[name] || IMPACT_MOTIONS[name] || WORK_MOTIONS[name];
    if (!motion || prefersReducedMotion()) return null;

    currentAnimation?.cancel();
    const animation = motionLayer.animate(motion.keyframes, {
        duration: motion.durationMs,
        easing: motion.easing,
        fill: 'none'
    });
    currentAnimation = animation;
    animation.onfinish = () => {
        if (currentAnimation === animation) currentAnimation = null;
    };
    animation.oncancel = () => {
        if (currentAnimation === animation) currentAnimation = null;
    };
    return animation;
}

export function isMotionPlaying() {
    return currentAnimation !== null;
}

// 拖拽物理的反馈：甩出去沿运动方向拉伸，撞边朝那个方向压扁
export function playDragMotion(payload) {
    const name = impactMotionName(payload);
    if (name) playMotion(name);
}

function scheduleIdleMotion(delayMs) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(runIdleMotion, delayMs);
}

function runIdleMotion() {
    idleTimer = null;
    if (!idleRunning) return;

    if (canPlayIdleMotion(state) && !isMotionPlaying() && document.visibilityState !== 'hidden') {
        const animation = playMotion(pickIdleMotion());
        scheduleIdleMotion((animation?.effect.getTiming().duration || 0) + nextIdleDelayMs());
        return;
    }

    scheduleIdleMotion(nextIdleDelayMs());
}

export function startIdleMotion() {
    if (idleRunning) return;
    idleRunning = true;
    scheduleIdleMotion(FIRST_MOTION_DELAY_MS);
}

export function stopIdleMotion() {
    idleRunning = false;
    clearTimeout(idleTimer);
    idleTimer = null;
    currentAnimation?.cancel();
}

// 想事情的时候轻轻摇：CSS 无限动画只在思考的几秒钟里开着
export function setThinkingMotion(thinking) {
    motionLayer.classList.toggle('is-thinking', Boolean(thinking));
}
