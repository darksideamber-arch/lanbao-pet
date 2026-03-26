import { bubble, bubbleContent, heartIcon, ipcRenderer, layers, petContainer, petFace, spiritFill, userBubble, userBubbleContent } from './dom.mjs';
import { isCoffeeTimeWindow, state, saveLovePoints } from './state.mjs';

let reminderAudioContext = null;

export function pickRandom(items) {
    return items[Math.floor(Math.random() * items.length)];
}

function escapeHtml(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(text) {
    const escaped = escapeHtml(text);
    const inlineCodeTokens = [];
    const withCodeTokens = escaped.replace(/`([^`\n]+)`/g, (_match, code) => {
        const token = `@@INLINE_CODE_${inlineCodeTokens.length}@@`;
        inlineCodeTokens.push(`<code>${code}</code>`);
        return token;
    });

    let html = withCodeTokens
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        .replace(/(^|[^\*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>')
        .replace(/\n/g, '<br>');

    inlineCodeTokens.forEach((token, index) => {
        html = html.replace(`@@INLINE_CODE_${index}@@`, token);
    });

    return html;
}

function renderMarkdown(text) {
    const normalized = String(text || '').replace(/\r/g, '').trim();
    if (!normalized) return '';

    const lines = normalized.split('\n');
    const blocks = [];

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];

        if (!line.trim()) {
            continue;
        }

        const codeFenceMatch = line.match(/^```([\w-]+)?\s*$/);
        if (codeFenceMatch) {
            const language = codeFenceMatch[1] ? escapeHtml(codeFenceMatch[1]) : '';
            const codeLines = [];
            index += 1;

            while (index < lines.length && !/^```\s*$/.test(lines[index])) {
                codeLines.push(lines[index]);
                index += 1;
            }

            const languageAttr = language ? ` data-language="${language}"` : '';
            blocks.push(`<pre><code${languageAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
            continue;
        }

        if (/^\s*[-*+]\s+/.test(line)) {
            const items = [];

            while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
                items.push(lines[index].replace(/^\s*[-*+]\s+/, ''));
                index += 1;
            }

            index -= 1;
            blocks.push(`<ul>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ul>`);
            continue;
        }

        if (/^\s*\d+\.\s+/.test(line)) {
            const items = [];

            while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
                items.push(lines[index].replace(/^\s*\d+\.\s+/, ''));
                index += 1;
            }

            index -= 1;
            blocks.push(`<ol>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ol>`);
            continue;
        }

        const paragraphLines = [line];

        while (
            index + 1 < lines.length &&
            lines[index + 1].trim() &&
            !/^```/.test(lines[index + 1]) &&
            !/^\s*[-*+]\s+/.test(lines[index + 1]) &&
            !/^\s*\d+\.\s+/.test(lines[index + 1])
        ) {
            paragraphLines.push(lines[index + 1]);
            index += 1;
        }

        blocks.push(`<p>${renderInlineMarkdown(paragraphLines.join('\n'))}</p>`);
    }

    return blocks.join('');
}

function hideBubbleNow() {
    bubble.style.display = 'none';
    clearUserBubble();
    scheduleWindowResize(state.baseWindowHeight);

    if (!state.isSleeping && !state.isEating && !state.isGoing) {
        state.isThinking = false;
        returnToIdle();
    }
}

function scheduleBubbleHide(delayMs) {
    if (state.bubbleTimeout) {
        clearTimeout(state.bubbleTimeout);
    }

    state.bubbleTimeout = setTimeout(() => {
        if (bubble.dataset.locked === 'true') {
            scheduleBubbleHide(500);
            return;
        }

        state.bubbleTimeout = null;
        hideBubbleNow();
    }, delayMs);
}

async function getReminderAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;

    if (!reminderAudioContext) {
        reminderAudioContext = new AudioContextClass();
    }

    if (reminderAudioContext.state === 'suspended') {
        try {
            await reminderAudioContext.resume();
        } catch (_error) {
            return null;
        }
    }

    return reminderAudioContext;
}

function scheduleReminderTone(audioContext, tone) {
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    const startAt = audioContext.currentTime + tone.offset;
    const endAt = startAt + tone.duration;

    oscillator.type = tone.type;
    oscillator.frequency.setValueAtTime(tone.frequency, startAt);

    gainNode.gain.setValueAtTime(0.0001, startAt);
    gainNode.gain.exponentialRampToValueAtTime(tone.gain, startAt + 0.02);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt);

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    oscillator.start(startAt);
    oscillator.stop(endAt);
}

export async function playReminderSound() {
    const audioContext = await getReminderAudioContext();
    if (!audioContext) return;

    const tones = [
        { frequency: 784, offset: 0.00, duration: 0.12, gain: 0.035, type: 'triangle' },
        { frequency: 988, offset: 0.16, duration: 0.12, gain: 0.03, type: 'triangle' },
        { frequency: 1175, offset: 0.32, duration: 0.18, gain: 0.025, type: 'sine' }
    ];

    tones.forEach((tone) => {
        scheduleReminderTone(audioContext, tone);
    });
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

    if (state.isHovered) {
        switchImg('serve');
        return;
    }

    switchImg(isCoffeeTimeWindow() ? 'coffee' : 'idle');
}

export function showBubble(text, duration = null, options = {}) {
    const keepUserBubble = options.keepUserBubble ?? false;

    setMouseInteractivity(false);
    if (!keepUserBubble) {
        clearUserBubble();
    }
    bubbleContent.innerHTML = renderMarkdown(text);
    bubble.style.display = 'flex';
    syncWindowHeight();

    if (state.bubbleTimeout) {
        clearTimeout(state.bubbleTimeout);
    }

    const autoHideTime = typeof duration === 'number' ? duration : 30000;
    scheduleBubbleHide(autoHideTime);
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
