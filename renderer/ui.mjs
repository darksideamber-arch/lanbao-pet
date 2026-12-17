import {
    assistantCard,
    bubble,
    bubbleContent,
    bubbleContentWrap,
    bubbleExpandButton,
    heartIcon,
    ipcRenderer,
    layers,
    petContainer,
    petFace,
    petStage,
    spiritFill,
    userBubble,
    userBubbleContent,
    workBadge
} from './dom.mjs';
import { getActiveForm, isCoffeeTimeWindow, state, saveLovePoints } from './state.mjs';
import { typedDelta } from './bubble-text.mjs';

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

// 逐字上屏时，把新增的字追加到最后一个块级元素内部，而不是直接挂到 #bubble-content 下。
// 否则第一帧把「你」包在 <p> 里，后面的字会变成 <p> 外面的兄弟文本节点，被挤到下一行
// （蓝宝回复第一个字单独一行、后面的字另起一行，就是这个原因）。
function appendTypedDelta(text) {
    const last = bubbleContent.lastElementChild;
    let target = last;

    if (target && target.tagName === 'PRE') {
        target = target.querySelector('code') || target;
    }
    if (target && (target.tagName === 'UL' || target.tagName === 'OL')) {
        target = target.lastElementChild || target;
    }

    const canHoldText = target && ['P', 'LI', 'CODE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'SPAN', 'STRONG', 'EM'].includes(target.tagName);
    if (canHoldText) {
        target.appendChild(document.createTextNode(text));
    } else {
        bubbleContent.appendChild(document.createTextNode(text));
    }
}

// 思考中跟在台词后面的三个跳动小点
function createThinkingDots() {
    const dots = document.createElement('span');
    dots.className = 'thinking-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    return dots;
}

export function hideBubbleNow() {
    clearTimeout(state.bubbleTimeout);
    state.bubbleTimeout = null;
    state.bubbleSource = '';
    document.getElementById('care-actions').hidden = true;
    bubble.style.display = 'none';
    clearUserBubble();
    assistantCard.classList.remove('is-thinking', 'is-typing', 'can-retry');
    // 窗口收回到“刚好装下蓝宝”的高度；头顶还挂着工作牌时要多留出它那一段
    syncWindowHeight();

    if (!state.isSleeping && !state.isEating && !state.isThinking) returnToIdle();
}

function scheduleBubbleHide(delayMs) {
    if (state.bubbleTimeout) {
        clearTimeout(state.bubbleTimeout);
    }

    state.bubbleTimeout = setTimeout(() => {
        if (bubble.dataset.locked === 'true' || (assistantCard.classList.contains('is-expanded') && bubble.matches(':hover'))) {
            scheduleBubbleHide(500);
            return;
        }

        state.bubbleTimeout = null;
        hideBubbleNow();
    }, delayMs);
}

export function setMouseInteractivity(ignore, options) {
    if (!ipcRenderer) return;

    ipcRenderer.send('set-ignore-mouse-events', ignore, options);
}

export function clearActionTimeout() {
    if (state.actionTimeout) {
        clearTimeout(state.actionTimeout);
        state.actionTimeout = null;
    }

    // 吃饭 / 冲刺靠定时器收尾并复位标记；定时器被取消后要同步复位，否则会一直卡在动作中
    // （表现为之后悬停不再回应、精力不再消耗、摸鱼小剧场不再触发）
    state.isEating = false;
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

// 窗口要比“刚好装下蓝宝”高出多少：气泡和头顶的工作牌各占多少。
// 量的是布局高度而不是 getBoundingClientRect：待机小动作会缩放舞台，量视觉高度会让窗口跟着一抖一抖。
function extraHeight() {
    const bubbleHeight = bubble.style.display === 'none' ? 0 : Math.ceil(bubble.offsetHeight);
    if (workBadge.hidden) return bubbleHeight;

    // 工作牌下面留的间距也在布局里占着位置，要一起算进去
    const badgeMargin = Number.parseFloat(getComputedStyle(workBadge).marginBottom) || 0;
    return bubbleHeight + Math.ceil(workBadge.offsetHeight + badgeMargin);
}

// 气泡和工作牌都显示出来之后重新量一次窗口需要的高度（工作牌出现、消失或换内容时由 renderer/work-status.mjs 调用）
export function syncWindowHeight() {
    const badge = workBadge.hidden ? 0 : workBadge.offsetHeight + 12;
    const available = Math.floor(screen.availHeight / (state.settings.scale || 1)) - badge - 320;
    bubble.style.setProperty('--chat-limit', Math.max(100, available) + 'px');
    bubble.style.setProperty('--reading-height', Math.max(94, Math.min(420, available - 175)) + 'px');
    scheduleWindowResize(state.baseWindowHeight + extraHeight());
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
    // 形态样式按“当前状态”区分动效，比如单图形态的睡觉、吃饭效果
    petStage.dataset.state = nextTarget;
}

export function returnToIdle() {
    if (state.isSleeping) return;

    if (state.isHovered) {
        switchImg('serve');
        return;
    }

    switchImg(isCoffeeTimeWindow() ? 'coffee' : 'idle');
}

// 超过 5 行就截断并渐隐，给一个「展开全文」的出口，而不是让用户在里面滚动
const BUBBLE_CLAMP_LINES = 5;

function updateBubbleClamp() {
    if (!assistantCard || !bubbleContentWrap) return;

    const wasClamped = assistantCard.classList.contains('is-clamped');

    // 先假设要截断，量一次真实的溢出；内容不够长就把标记摘掉
    assistantCard.classList.add('is-clamped');
    const overflowing = bubbleContentWrap.scrollHeight > bubbleContentWrap.clientHeight + 2;
    if (!overflowing) {
        assistantCard.classList.remove('is-clamped', 'is-expanded');
    }
    // 截断与否会改变气泡高度，窗口也要跟着重算
    if (wasClamped !== overflowing) {
        syncWindowHeight();
    }
    if (bubbleExpandButton) {
        bubbleExpandButton.textContent = assistantCard.classList.contains('is-expanded') ? '收起' : '展开全文';
    }
}

function toggleBubbleExpand(event) {
    event?.stopPropagation();
    assistantCard.classList.toggle('is-expanded');
    syncWindowHeight();
    if (bubbleExpandButton) {
        bubbleExpandButton.textContent = assistantCard.classList.contains('is-expanded') ? '收起' : '展开全文';
    }
}

const readerButton = document.getElementById('read-reply');
readerButton?.addEventListener('mousedown', event => event.stopPropagation());
readerButton?.addEventListener('click', () => ipcRenderer.send('read-reply', state.lastBubbleText || ''));
if (bubbleExpandButton) {
    bubbleExpandButton.addEventListener('mousedown', (event) => event.stopPropagation());
    bubbleExpandButton.addEventListener('click', toggleBubbleExpand);
}

// 上一次画进气泡的原文，以及那时候是不是在逐字上屏：用来判断这次能不能只追加新字
let lastRenderedText = '';
let lastRenderedWhileTyping = false;
// 打字期间气泡高度变化频繁，150ms 量一次就够，不必每 30ms 强制回流
let typingHeightTimer = null;

function scheduleTypingHeight() {
    if (typingHeightTimer !== null) return;
    typingHeightTimer = setTimeout(() => {
        typingHeightTimer = null;
        syncWindowHeight();
    }, 150);
}

function flushTypingHeight() {
    if (typingHeightTimer === null) return;
    clearTimeout(typingHeightTimer);
    typingHeightTimer = null;
    syncWindowHeight();
}

export function canSpeakUnprompted() {
    return !state.standby && !state.isSleeping && !state.isThinking && !state.isEating &&
        !state.isDragging && !state.isTransforming && !state.settings.doNotDisturb &&
        state.presence === 'active' && document.activeElement?.id !== 'pet-input' &&
        bubble.dataset.locked !== 'true' && !bubble.offsetHeight;
}

export function showBubble(text, duration = null, options = {}) {
    const keepUserBubble = options.keepUserBubble ?? false;
    // thinking：想事情中，台词后面跟三个跳动小点；typing：回复正在逐字上屏，末尾带光标
    const thinking = options.thinking ?? false;
    const typing = options.typing ?? false;

    // 记下这句话是谁、在什么时候说的：之后干活状态的播报据此决定要不要等一等再开口（见 renderer/work-status.mjs）
    state.bubbleSource = typeof options.source === 'string' ? options.source : '';
    document.getElementById('care-actions').hidden = !options.careActions;
    state.bubbleShownAt = Date.now();
    state.lastBubbleText = String(text || '');

    setMouseInteractivity(false);
    if (!keepUserBubble) {
        clearUserBubble();
    }
    // 换了一句话就回到截断状态，别把上一条的展开状态带过来
    if (!typing) {
        bubble.scrollTop = 0;
        bubbleContentWrap.scrollTop = 0;
        assistantCard.classList.remove('is-expanded');
    }
    const plainText = String(text || '');
    const delta = typing && lastRenderedWhileTyping && !thinking && bubbleContent.childNodes.length > 0
        ? typedDelta(lastRenderedText, plainText)
        : '';

    if (delta) {
        // 只追加新出现的字，长回复逐字上屏时省掉每 30ms 一次的全量重建
        appendTypedDelta(delta);
    } else {
        bubbleContent.innerHTML = renderMarkdown(plainText);
    }
    lastRenderedText = plainText;
    lastRenderedWhileTyping = typing;

    if (thinking) {
        bubbleContent.appendChild(createThinkingDots());
    }
    assistantCard.classList.toggle('can-retry', options.retry === true);
    assistantCard.classList.toggle('is-chat', state.bubbleSource === 'chat');
    assistantCard.classList.toggle('is-thinking', thinking);
    assistantCard.classList.toggle('is-typing', typing);
    bubble.style.display = 'flex';
    if (typing) {
        scheduleTypingHeight();
    } else {
        flushTypingHeight();
        syncWindowHeight();
        // 逐字上屏期间不量，等整段落定后再判断要不要截断
        window.requestAnimationFrame(updateBubbleClamp);
    }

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
    spiritFill.style.height = state.spirit + '%';
    spiritFill.style.background = state.spirit < 20 ? 'var(--apple-gery)' : 'var(--spirit-color)';

    if (state.spirit < 20 && !state.isSleeping && !state.isThinking) {
        lowSpiritHandler?.();
        return;
    }

    if (state.spirit < 30 && state.spirit >= 20 && !state.lowEnergyCooldown && canSpeakUnprompted()) {
        showBubble(pickRandom(getActiveForm().lines.tired));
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

export function wakePet(minimum = 0) {
    stopSleepRecovery();
    state.spirit = Math.max(minimum, state.spirit);
    updateSpiritUI();
    state.isSleeping = false;
    state.sleepSource = null;
    if (state.bubbleSource === 'sleep') hideBubbleNow();
    else returnToIdle();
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

        wakePet();

        if (wakeMessage && canSpeakUnprompted()) showBubble(wakeMessage);
    }, 1000);
}
