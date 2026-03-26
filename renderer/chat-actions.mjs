import { input, ipcRenderer } from './dom.mjs';
import { MAX_HISTORY, THINKING_TEXTS, state, saveBehavior } from './state.mjs';
import {
    pickRandom,
    returnToIdle,
    showBubble,
    showUserBubble,
    stopThinkingLoop,
    switchImg
} from './ui.mjs';

export async function fetchAI(userText) {
    state.behaviorMemory.chatCount += 1;
    saveBehavior();

    if (state.isSleeping || state.isThinking) return;

    state.isThinking = true;
    state.streamingReply = '';
    showUserBubble(userText);
    switchImg('serve');
    showBubble(pickRandom(THINKING_TEXTS), null, { keepUserBubble: true });
    stopThinkingLoop();

    state.thinkingTimer = setInterval(() => {
        if (!state.isThinking) return;

        showBubble(pickRandom(THINKING_TEXTS), null, { keepUserBubble: true });
    }, 1500);

    try {
        const reply = await ipcRenderer.invoke('get-response', userText, state.chatHistory);
        state.chatHistory.push({ role: 'user', content: userText });
        state.chatHistory.push({ role: 'assistant', content: reply });

        if (state.chatHistory.length > MAX_HISTORY) {
            state.chatHistory = state.chatHistory.slice(-MAX_HISTORY);
        }

        if (!state.streamingReply || state.streamingReply !== reply) {
            showBubble(reply, null, { keepUserBubble: true });
        }
    } catch (error) {
        console.error(error);
        showBubble('网络炸了...', null, { keepUserBubble: true });
    } finally {
        stopThinkingLoop();
        state.isThinking = false;
        state.streamingReply = '';
        returnToIdle();
    }
}

export function handleChatResponseChunk(partialReply) {
    if (typeof partialReply !== 'string' || !partialReply) return;

    state.streamingReply = partialReply;
    stopThinkingLoop();
    showBubble(partialReply, null, { keepUserBubble: true });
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
        showBubble('（呼噜中...睡得很死，完全不想理你）', 2000, { keepUserBubble: true });
    }
}
