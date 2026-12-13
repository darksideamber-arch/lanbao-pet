import { input, ipcRenderer } from './dom.mjs';
import { MAX_HISTORY, getActiveForm, state } from './state.mjs';
import { notifyRevealedChars, resetBlips } from './blips.mjs';
import { setThinkingMotion } from './motion.mjs';
import {
    pickRandom,
    returnToIdle,
    showBubble,
    showUserBubble,
    stopThinkingLoop,
    switchImg
} from './ui.mjs';
import { closeDanglingMarkdown, createRevealController, isRevealPending } from './typewriter.mjs';

// “在想事情”由三样东西一起演：头顶的 💭、气泡里跳动的三个小点、身体的轻轻摇
function setThinking(thinking) {
    document.body.dataset.thinking = thinking ? 'true' : 'false';
    setThinkingMotion(thinking);
}

function stopThinkingPresentation() {
    stopThinkingLoop();
    setThinking(false);
}

let revealedText = '';
// 点气泡“立即显示全文”时不该把剩下的字一口气念完，这一帧跳过念白
let suppressBlipsOnce = false;

// 回复逐字上屏：每刷一次都要重画气泡、重新量窗口高度，所以节奏交给 typewriter.mjs 控制
// 控制器回调的 done = 流已结束且字已全部显示完（每次回复只通知一次）
const reveal = createRevealController({
    onReveal: (visibleText, { done }) => {
        const addedText = visibleText.slice(revealedText.length);
        revealedText = visibleText;

        if (!done && !suppressBlipsOnce && state.settings.voiceBlips) {
            notifyRevealedChars(addedText, state.currentForm);
        }
        suppressBlipsOnce = false;

        // source 标明这是用户问出来的回复：之后干活状态的播报会多让它一会儿（见 renderer/work-status.mjs）
        showBubble(closeDanglingMarkdown(visibleText), null, { keepUserBubble: true, typing: !done, source: 'chat' });
    }
});

// 回复还没显示完（点气泡时据此决定要不要跳过）
export function isTyping() {
    return isRevealPending(reveal.getSnapshot());
}

// 点一下气泡：剩下的字立刻全部显示
export function skipTypewriter() {
    if (!isTyping()) return false;

    suppressBlipsOnce = true;
    reveal.skip();
    return true;
}

export async function fetchAI(userText) {
    if (state.isSleeping || state.isThinking) return;

    const { lines } = getActiveForm();
    state.isThinking = true;
    state.streamingReply = '';
    showUserBubble(userText);
    switchImg('serve');
    reveal.reset();
    revealedText = '';
    resetBlips();

    setThinking(true);
    showBubble(pickRandom(lines.thinking), null, { keepUserBubble: true, thinking: true });
    stopThinkingLoop();

    state.thinkingTimer = setInterval(() => {
        if (!state.isThinking) return;

        showBubble(pickRandom(lines.thinking), null, { keepUserBubble: true, thinking: true });
    }, 1500);

    try {
        const reply = await ipcRenderer.invoke('get-response', userText, state.chatHistory, state.currentForm);
        state.chatHistory.push({ role: 'user', content: userText });
        state.chatHistory.push({ role: 'assistant', content: reply });

        if (state.chatHistory.length > MAX_HISTORY) {
            state.chatHistory = state.chatHistory.slice(-MAX_HISTORY);
        }

        // 流式分片到齐了就只是收尾；没走流式（比如“记住 / 忘记”直接返回结果）则从这里开始逐字放
        reveal.finish(reply || lines.networkDown);
    } catch (error) {
        console.error(error);
        reveal.reset();
        stopThinkingPresentation();
        showBubble(lines.networkDown, null, { keepUserBubble: true });
    } finally {
        stopThinkingPresentation();
        state.isThinking = false;
        state.streamingReply = '';
        returnToIdle();
    }
}

export function handleChatResponseChunk(partialReply) {
    if (typeof partialReply !== 'string' || !partialReply) return;

    state.streamingReply = partialReply;
    // 第一个字到了：思考结束，开始逐字上屏
    stopThinkingPresentation();
    reveal.push(partialReply);
}

export function handleChatInputKeydown(event) {
    if (event.isComposing) return;
    if (event.key !== 'Enter' || event.shiftKey) return;

    event.preventDefault();

    const value = input.value.trim();
    if (!value) return;

    input.value = '';

    if (!state.isSleeping && !state.isThinking) {
        fetchAI(value);
    } else if (state.isSleeping) {
        showUserBubble(value);
        showBubble(getActiveForm().lines.refuse.chat, 2000, { keepUserBubble: true });
    }
}
