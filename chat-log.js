// 聊天记录：把最近聊过的对话落盘，给「聊天记录」窗口用。
// 存在 userData 的 chat-history.json 里，最多留 MAX_CHAT_LOG_ENTRIES 条，超了丢最旧的。
const { loadJson, saveJson } = require('./storage');

const CHAT_LOG_FILE = 'chat-history.json';
const MAX_CHAT_LOG_ENTRIES = 200;
const MAX_MESSAGE_CHARS = 4000;

function clip(value) {
    const text = String(value == null ? '' : value);
    return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text;
}

function normalizeEntries(raw) {
    if (!Array.isArray(raw)) return [];
    const entries = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const user = clip(item.user);
        const assistant = clip(item.assistant);
        if (!user && !assistant) continue;
        entries.push({
            at: Number.isFinite(Number(item.at)) ? Number(item.at) : 0,
            user,
            assistant
        });
    }
    return entries.slice(-MAX_CHAT_LOG_ENTRIES);
}

function loadChatLog() {
    return normalizeEntries(loadJson(CHAT_LOG_FILE, []));
}

function appendChatExchange(userText, assistantText, now = Date.now()) {
    const entry = { at: Number(now), user: clip(userText), assistant: clip(assistantText) };
    const next = [...loadChatLog(), entry].slice(-MAX_CHAT_LOG_ENTRIES);
    saveJson(CHAT_LOG_FILE, next);
    return entry;
}

function clearChatLog() {
    saveJson(CHAT_LOG_FILE, [], { purgeCorrupt: true });
}

module.exports = {
    CHAT_LOG_FILE,
    MAX_CHAT_LOG_ENTRIES,
    appendChatExchange,
    clearChatLog,
    loadChatLog,
    normalizeEntries
};
