// 拖拽：这里只报告“按下 / 松开”，窗口移动和松手后的惯性、回弹、贴边都在主进程（window-motion.js）。
// 放在主进程的好处：不受页面节流影响，窗口缩放后坐标也不会错位。
// 这个文件另外负责两件事：区分“轻点”和“拖拽”；拖拽过程中的视觉反馈。

import { ipcRenderer, motionLayer, petStage, standbyAvatar } from './dom.mjs';
import { playDragMotion, playMotion } from './motion.mjs';
import { state } from './state.mjs';

// 位移没超过这个距离、按住没超过这个时间，就算“轻点”而不是拖拽
const TAP_MAX_DISTANCE_PX = 6;
const TAP_MAX_DURATION_MS = 400;

let press = null;
let tapHandler = () => {};

function beginDrag(event) {
    state.isDragging = true;
    document.body.classList.add('dragging-window');
    motionLayer.classList.add('is-grabbed');

    try {
        petStage.setPointerCapture(event.pointerId);
    } catch (_error) {
        // 某些环境不支持指针捕获，忽略即可
    }

    ipcRenderer.send('drag-start');
}

function endDrag() {
    if (!state.isDragging) return;

    state.isDragging = false;
    document.body.classList.remove('dragging-window');
    motionLayer.classList.remove('is-grabbed');
    ipcRenderer.send('drag-end');
}

function handlePointerDown(event) {
    if (event.button !== 0) return;
    if (event.target instanceof HTMLTextAreaElement) return;

    press = {
        pointerId: event.pointerId,
        startX: event.screenX,
        startY: event.screenY,
        pressedAt: performance.now(),
        dragged: false
    };
}

function handlePointerMove(event) {
    if (!press) return;

    // 按键已经松开却没收到 pointerup（比如松在了别的应用上）：当场收尾，免得一直“粘”在光标上
    if (press.dragged && event.buttons === 0) {
        endDrag();
        press = null;
        return;
    }

    if (!press.dragged && Math.hypot(event.screenX - press.startX, event.screenY - press.startY) >= TAP_MAX_DISTANCE_PX) {
        press.dragged = true;
        beginDrag(event);
    }
}

function handlePointerUp(event) {
    if (!press || event.pointerId !== press.pointerId) return;

    if (press.dragged) {
        endDrag();
    } else if (performance.now() - press.pressedAt <= TAP_MAX_DURATION_MS) {
        // 轻点身体 = 摸头
        tapHandler();
    }

    press = null;
}

function handlePointerCancel() {
    endDrag();
    press = null;
}

// 主进程报上来的甩出、撞边、贴边
export function handleDragMotion(payload) {
    playDragMotion(payload);

    // 松手贴到屏幕左/右边缘时，朝那一边靠一下（趴窗口边）
    if (payload?.phase === 'snap' && (payload.side === 'left' || payload.side === 'right')) {
        motionLayer.classList.remove('edge-lean-left', 'edge-lean-right');
        void motionLayer.offsetWidth; // 强制重排，让动画能重头放
        motionLayer.classList.add(payload.side === 'left' ? 'edge-lean-left' : 'edge-lean-right');
        setTimeout(() => motionLayer.classList.remove('edge-lean-left', 'edge-lean-right'), 900);
    }
}

// 摸头时压一下再弹回来
export function playPatMotion() {
    playMotion('pat');
}

export function bindWindowDrag({ onPetTap } = {}) {
    tapHandler = typeof onPetTap === 'function' ? onPetTap : () => {};

    const targets = [petStage, standbyAvatar].filter(Boolean);
    targets.forEach((el) => {
        el.addEventListener('pointerdown', handlePointerDown);
        el.addEventListener('pointermove', handlePointerMove);
        el.addEventListener('pointerup', handlePointerUp);
        el.addEventListener('pointercancel', handlePointerCancel);
    });
    window.addEventListener('blur', () => {
        endDrag();
        press = null;
    });
}
