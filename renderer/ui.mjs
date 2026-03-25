import { bubble, bubbleContent, heartIcon, ipcRenderer, layers, petContainer, petFace, spiritFill, userBubble, userBubbleContent } from './dom.mjs';
import { state, saveLovePoints } from './state.mjs';

export function pickRandom(items) {
    return items[Math.floor(Math.random() * items.length)];
}

export function setMouseInteractivity(ignore, options) {
    if (!ipcRenderer) return;

    ipcRenderer.send('set-ignore-mouse-events', ignore, options);
}

export function clearActionTimeout() {
    if (!state.actionTimeout) return;

    clearTimeout(state.actionTimeout);
    state.actionTimeout = null;
}

export function stopSleepRecovery() {
    if (!state.sleepRecoveryTimer) return;

    clearInterval(state.sleepRecoveryTimer);
    state.sleepRecoveryTimer = null;
}

export function stopThinkingLoop() {
    if (!state.thinkingTimer) return;

    clearInterval(state.thinkingTimer);
    state.thinkingTimer = null;
}

export function setBubbleLock(locked) {
    bubble.dataset.locked = locked ? 'true' : 'false';
}

export function setUiExpanded(expanded) {
    petContainer.classList.toggle('ui-active', expanded);
}

function flushWindowResize() {
    state.windowResizeFrame = null;
    ipcRenderer?.send('set-window-height', state.requestedWindowHeight);
}

function scheduleWindowResize(nextHeight) {
    state.requestedWindowHeight = Math.max(state.baseWindowHeight, Math.ceil(nextHeight));

    if (state.windowResizeFrame !== null) return;

    state.windowResizeFrame = window.requestAnimationFrame(flushWindowResize);
}

function syncWindowHeight() {
    const currentPetHeight = Math.ceil(petFace.getBoundingClientRect().height);
    const extraHeight = Math.max(0, currentPetHeight - state.basePetHeight);
    scheduleWindowResize(state.baseWindowHeight + extraHeight);
}

export function captureWindowBaseline() {
    state.baseWindowHeight = window.innerHeight;
    state.basePetHeight = Math.ceil(petFace.getBoundingClientRect().height);
    state.requestedWindowHeight = state.baseWindowHeight;
}

export function showUserBubble(text) {
    userBubbleContent.innerText = text;
    userBubble.style.display = 'block';
    state.hasUserBubble = true;
}

export function clearUserBubble() {
    userBubble.style.display = 'none';
    userBubbleContent.innerText = '';
    state.hasUserBubble = false;
}

export function switchImg(target) {
    const nextTarget = layers[target] ? target : state.isHovered ? 'serve' : 'idle';

    if (state.currentState === nextTarget) return;

    Object.values(layers).forEach((layer) => {
        layer.classList.add('hidden');
    });

    layers[nextTarget].classList.remove('hidden');
    layers[nextTarget].style.display = 'none';
    layers[nextTarget].offsetHeight;
    layers[nextTarget].style.display = 'block';
    state.currentState = nextTarget;
}

export function returnToIdle() {
    if (state.isSleeping) return;

    switchImg(state.isHovered ? 'serve' : 'idle');
}

export function showBubble(text, duration = null, options = {}) {
    const keepUserBubble = options.keepUserBubble ?? false;

    setMouseInteractivity(false);
    if (!keepUserBubble) {
        clearUserBubble();
    }
    bubbleContent.innerText = text;
    bubble.style.display = 'flex';
    syncWindowHeight();

    if (state.bubbleTimeout) {
        clearTimeout(state.bubbleTimeout);
    }

    if (bubble.dataset.locked === 'true') return;

    const autoHideTime = typeof duration === 'number' ? duration : 30000;
    state.bubbleTimeout = setTimeout(() => {
        if (bubble.dataset.locked === 'true') return;

        bubble.style.display = 'none';
        clearUserBubble();
        scheduleWindowResize(state.baseWindowHeight);

        if (!state.isSleeping && !state.isEating && !state.isGoing) {
            state.isThinking = false;
            returnToIdle();
        }
    }, autoHideTime);
}

let lowSpiritHandler = null;

export function setLowSpiritHandler(handler) {
    lowSpiritHandler = handler;
}

export function updateSpiritUI() {
    const percent = Math.max(0, Math.min(100, state.spirit));
    spiritFill.style.height = `${percent}%`;
    spiritFill.style.background = state.spirit < 20 ? 'var(--apple-gery)' : 'var(--apple-green)';

    if (state.spirit < 20 && !state.isSleeping) {
        lowSpiritHandler?.();
        return;
    }

    if (state.spirit < 30 && state.spirit >= 20 && !state.lowEnergyCooldown && !state.isSleeping) {
        const tiredLines = [
            '快不行了，这班谁爱上谁上。',
            '电量过低... 感觉随时要当场去世...',
            '老板，我想申请精神离职...'
        ];
        showBubble(pickRandom(tiredLines));
        state.lowEnergyCooldown = true;
        setTimeout(() => {
            state.lowEnergyCooldown = false;
        }, 30000);
    }
}

export function updateLove(delta) {
    state.lovePoints = Math.max(0, Math.min(60, state.lovePoints + delta));
    saveLovePoints();

    heartIcon.classList.remove('heart-gray', 'heart-orange', 'heart-pink', 'heart-red');

    if (state.lovePoints < 15) {
        heartIcon.classList.add('heart-gray');
    } else if (state.lovePoints < 30) {
        heartIcon.classList.add('heart-orange');
    } else if (state.lovePoints < 50) {
        heartIcon.classList.add('heart-pink');
    } else {
        heartIcon.classList.add('heart-red');
    }

    if (delta > 0) {
        heartIcon.style.transform = 'scale(1.4)';
        setTimeout(() => {
            heartIcon.style.transform = 'scale(1)';
        }, 200);
    }
}

export function startSleepRecovery({ spiritStep, maxTicks = null, wakeSpirit = null, wakeMessage = '' }) {
    let ticks = 0;

    stopSleepRecovery();
    state.sleepRecoveryTimer = setInterval(() => {
        state.spirit += spiritStep;
        updateSpiritUI();
        ticks += 1;

        const reachedSpiritTarget = typeof wakeSpirit === 'number' && state.spirit >= wakeSpirit;
        const reachedTickTarget = typeof maxTicks === 'number' && ticks >= maxTicks;

        if (!reachedSpiritTarget && !reachedTickTarget) return;

        stopSleepRecovery();
        state.isSleeping = false;
        returnToIdle();

        if (wakeMessage) {
            showBubble(wakeMessage);
        }
    }, 1000);
}
