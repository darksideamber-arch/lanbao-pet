import { bubble, bubbleCopyButton, input, ipcRenderer } from './dom.mjs';
import { MAX_HISTORY, getActiveForm, state } from './state.mjs';
import { setThinkingMotion } from './motion.mjs';
import {
    clearUserBubble,
    hideBubbleNow,
    pickRandom,
    returnToIdle,
    showBubble,
    showUserBubble,
    wakePet,
    stopThinkingLoop,
    switchImg
} from './ui.mjs';
import { closeDanglingMarkdown, createRevealController, isRevealPending } from './typewriter.mjs';
import { playSound } from './sounds.mjs';

// “在想事情”由三样东西一起演：头顶的 💭、气泡里跳动的三个小点、身体的轻轻摇
function setThinking(thinking) {
    document.body.dataset.thinking = thinking ? 'true' : 'false';
    setThinkingMotion(thinking);
}

function stopThinkingPresentation() {
    stopThinkingLoop();
    setThinking(false);
}

// 回复逐字上屏：每刷一次都要重画气泡、重新量窗口高度，所以节奏交给 typewriter.mjs 控制
// 控制器回调的 done = 流已结束且字已全部显示完（每次回复只通知一次）
const reveal = createRevealController({
    onReveal: (visibleText, { done }) => {
        // source 标明这是用户问出来的回复：之后干活状态的播报会多让它一会儿（见 renderer/work-status.mjs）
        showBubble(closeDanglingMarkdown(visibleText), null, { keepUserBubble: true, typing: !done, source: 'chat' });
        if (done) playSound('reply');
    }
});

// 回复还没显示完（点气泡时据此决定要不要跳过）
export function isTyping() {
    return isRevealPending(reveal.getSnapshot());
}

// 点一下气泡：剩下的字立刻全部显示
export function skipTypewriter() {
    if (!isTyping()) return false;

    reveal.skip();
    return true;
}

let activeRequest = null;
let dismissed = false;
let retryText = '';

// Esc 只收起本轮显示。保留草稿、上下文与正在接收的回答，不让后续分片重新弹出。
export function dismissBubble() {
    if (!bubble.offsetHeight) return false;
    dismissed = true;
    retryText = '';
    reveal.reset();
    stopThinkingPresentation();
    document.getElementById('memory-notice').hidden = true;
    hideBubbleNow();
    return true;
}

function showFailure(userText, message) {
    if (dismissed) return;
    reveal.reset();
    retryText = userText;
    showUserBubble(userText);
    showBubble(message, null, { keepUserBubble: true, source: 'chat', retry: true });
}

export function retryChat() {
    if (!retryText || activeRequest || state.isSleeping || state.isThinking) return;
    fetchAI(retryText, true);
}

export async function fetchAI(userText, retry = false) {
    if (state.isSleeping || state.isThinking) return;

    const { lines } = getActiveForm();
    document.getElementById('memory-notice').hidden = true;
    const id = crypto.randomUUID();
    activeRequest = id;
    dismissed = false;
    retryText = '';
    state.isThinking = true;
    state.streamingReply = '';
    showUserBubble(userText);
    switchImg('serve');
    reveal.reset();

    setThinking(true);
    showBubble(pickRandom(lines.thinking), null, { keepUserBubble: true, thinking: true });
    stopThinkingLoop();

    state.thinkingTimer = setInterval(() => {
        if (!state.isThinking) return;

        showBubble(pickRandom(lines.thinking), null, { keepUserBubble: true, thinking: true });
    }, 1500);

    try {
        const result = await ipcRenderer.invoke('get-response', userText, state.chatHistory, state.currentForm, id, state.contextVersion || 0, retry);
        if (activeRequest !== id) return;
        if (result?.failed || !result) {
            showFailure(userText, result?.text || lines.networkDown);
            return;
        }
        const reply = result?.localOnly ? result.text : result;
        if (!result?.localOnly) {
            state.chatHistory.push({ role: 'user', content: userText });
            state.chatHistory.push({ role: 'assistant', content: reply });
        }

        if (state.chatHistory.length > MAX_HISTORY) {
            state.chatHistory = state.chatHistory.slice(-MAX_HISTORY);
        }

        // 流式分片到齐了就只是收尾；没走流式（比如“记住 / 忘记”直接返回结果）则从这里开始逐字放
        if (!dismissed) reveal.finish(reply || lines.networkDown);
    } catch (error) {
        if (activeRequest !== id) return;
        console.error(error);
        showFailure(userText, lines.networkDown);
    } finally {
        if (activeRequest !== id) return;
        activeRequest = null;
        stopThinkingPresentation();
        state.isThinking = false;
        state.streamingReply = '';
        returnToIdle();
    }
}

export function handleChatResponseChunk(partialReply, id) {
    if (dismissed || !activeRequest || activeRequest !== id) return;
    if (typeof partialReply !== 'string' || !partialReply) return;

    state.streamingReply = partialReply;
    // 第一个字到了：思考结束，开始逐字上屏
    stopThinkingPresentation();
    reveal.push(partialReply);
}

let copyFeedbackTimer = null;

// 复制当前回复全文（若还在逐字上屏，优先复制已收到的完整文本）
export function copyLastReply() {
    const text = state.streamingReply || state.lastBubbleText || '';
    if (!text) return false;

    ipcRenderer?.send('copy-text', text);
    if (bubbleCopyButton) {
        bubbleCopyButton.textContent = '已复制';
        clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = setTimeout(() => {
            bubbleCopyButton.textContent = '复制';
        }, 1400);
    }
    return true;
}

// 清空最近几轮对话上下文，开启新对话
export function resetMemoryContext({ version, cancel }) {
    retryText = '';
    state.contextVersion = version;
    state.chatHistory = [];
    if (cancel) {
        document.getElementById('memory-notice').hidden = true;
        if (activeRequest) stopThinkingPresentation();
        activeRequest = null;
        state.isThinking = false;
        state.streamingReply = '';
        reveal.reset();
        clearUserBubble();
        returnToIdle();
        showBubble('记忆已更新，已开始新对话。', 2200);
    }
}

export function clearChatHistory() {
    retryText = '';
    document.getElementById('memory-notice').hidden = true;
    if (activeRequest) {
        ipcRenderer.send('cancel-chat', activeRequest);
        activeRequest = null;
        stopThinkingPresentation();
        state.isThinking = false;
        returnToIdle();
    }
    state.chatHistory = [];
    state.streamingReply = '';
    reveal.reset();
    clearUserBubble();
    showBubble('对话上下文已清空，我们重新聊吧～', 2800);
}

// 回车该做什么：纯函数在 guards.mjs 里（thinking 时不能清空输入框，否则等于吞掉用户打的话）
import { decideChatSubmit } from './guards.mjs';

export function handleChatInputKeydown(event) {
    if (event.isComposing) return;
    if (event.key !== 'Enter' || event.shiftKey) return;

    event.preventDefault();

    const value = input.value.trim();
    const decision = decideChatSubmit({
        value,
        isSleeping: state.isSleeping,
        isThinking: state.isThinking
    });
    if (decision === 'ignore') return;

    // 还在等上一条回复：留着输入框里的字，只提示一句
    if (decision === 'busy') {
        showBubble(getActiveForm().lines.refuse.busy, 1600);
        return;
    }

    if (decision === 'sleeping') {
        if (state.presence === 'locked') return;
        wakePet(20);
    }
    input.value = '';
    fetchAI(value);
}
