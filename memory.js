const { loadJson, saveJson } = require('./storage');

const STOP_CHARS = new Set(['我', '你', '他', '她', '它', '的', '了', '吗', '呢', '啊', '呀', '是', '在']);
const MEMORY_FILE = 'memory.json';
const MEMORY_LIMIT = 200;
const SEARCH_RESULT_LIMIT = 5;
const MEMORY_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MEMORY_TOUCH_PERSIST_DELAY_MS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;
const PIN_COMMAND_PATTERNS = [
    /记住/,
    /记牢/,
    /记清楚/,
    /别忘/,
    /务必记住/,
    /一定要记住/
];
const FORGET_COMMAND_PATTERNS = [
    /忘掉/,
    /忘记/,
    /忘了/,
    /别记住/,
    /不要记住/,
    /别记得/,
    /不要记得/,
    /删掉/,
    /删除/,
    /清掉/,
    /清除/,
    /移除/
];
const GENERIC_FORGET_TARGETS = new Set([
    '这件事',
    '这件事情',
    '这个事',
    '这个事情',
    '刚才那件事',
    '刚刚那件事',
    '刚才说的',
    '刚刚说的',
    '这个',
    '这个东西'
]);
const GENERIC_PIN_TARGETS = new Set([
    '这件事',
    '这件事情',
    '这个事',
    '这个事情',
    '刚才那件事',
    '刚刚那件事',
    '刚才说的',
    '刚刚说的',
    '这个',
    '这个东西'
]);

let memoryCache = null;
let persistTimer = null;

const CATEGORY_RULES = {
    identity: { ttlDays: 365, rankBoost: 40 },
    preference: { ttlDays: 120, rankBoost: 28 },
    habit: { ttlDays: 90, rankBoost: 32 },
    context: { ttlDays: 21, rankBoost: 12 }
};

const MEMORY_CAPTURE_PATTERNS = {
    identity: [/我叫/, /我是/, /我是个/, /我在.*上班/, /我住在/, /我来自/, /我的名字/, /我是做/],
    preference: [/我喜欢/, /我爱吃/, /我最爱/, /我讨厌/, /我不喜欢/, /我不吃/, /我想吃/, /我爱喝/],
    habit: [/我一般/, /我通常/, /我经常/, /我习惯/, /我每天/, /我总是/, /我早上/, /我晚上/, /我周末/],
    context: [/最近在/, /这周在/, /今天要/, /我刚刚/, /我现在在/]
};

function normalizeText(text) {
    return String(text || '')
        .replace(/\s+/g, '')
        .replace(/[，。！？、,.!?：:“”"'‘’（）()\[\]【】]/g, '');
}

function getMeaningfulUniqueChars(text) {
    return [...new Set(text)].filter((char) => !STOP_CHARS.has(char));
}

function normalizePhrase(phrase) {
    const normalized = normalizeText(phrase);
    if (normalized.length < 2) return '';
    if ([...normalized].every((char) => STOP_CHARS.has(char))) return '';
    return normalized;
}

function extractKeywords(text) {
    const normalized = normalizeText(text);
    const phraseMatches = String(text || '').match(/[\u4e00-\u9fa5A-Za-z0-9]{2,12}/g) || [];
    const phrases = phraseMatches.map(normalizePhrase).filter(Boolean);
    const fragments = [];

    for (let index = 0; index < normalized.length - 1; index += 1) {
        const fragment = normalizePhrase(normalized.slice(index, index + 2));
        if (fragment) {
            fragments.push(fragment);
        }
    }

    return [...new Set([...phrases, ...fragments])].slice(0, 12);
}

function inferCategory(text) {
    for (const [category, patterns] of Object.entries(MEMORY_CAPTURE_PATTERNS)) {
        if (patterns.some((pattern) => pattern.test(text))) {
            return category;
        }
    }

    return 'context';
}

function createMemoryId(now) {
    return `mem_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTimestamp(value, fallback) {
    const timestamp = new Date(value || fallback).toISOString();
    return timestamp === 'Invalid Date' ? fallback : timestamp;
}

function buildMemoryEntry(content, existingEntry = null, now = new Date(), options = {}) {
    const timestamp = now.toISOString();
    const trimmedContent = String(content || '').trim();
    const forcePinned = options.isPinned === true;

    return {
        id: existingEntry?.id || createMemoryId(now),
        content: trimmedContent,
        category: existingEntry?.category || inferCategory(trimmedContent),
        keywords: [...new Set([...(existingEntry?.keywords || []), ...extractKeywords(trimmedContent)])],
        createdAt: existingEntry?.createdAt || timestamp,
        updatedAt: timestamp,
        lastAccessedAt: existingEntry?.lastAccessedAt || timestamp,
        mentionCount: Math.max(1, Number(existingEntry?.mentionCount || 0) + 1),
        accessCount: Math.max(0, Number(existingEntry?.accessCount || 0)),
        isPinned: forcePinned || Boolean(existingEntry?.isPinned)
    };
}

function normalizeMemoryEntry(entry, index, now = new Date()) {
    if (!entry) return null;

    if (typeof entry === 'string') {
        return buildMemoryEntry(entry, null, now);
    }

    if (typeof entry.content !== 'string' || !entry.content.trim()) {
        return null;
    }

    const content = entry.content.trim();
    const timestamp = now.toISOString();

    return {
        id: typeof entry.id === 'string' && entry.id ? entry.id : createMemoryId(new Date(now.getTime() + index)),
        content,
        category: typeof entry.category === 'string' && entry.category ? entry.category : inferCategory(content),
        keywords: Array.isArray(entry.keywords) && entry.keywords.length > 0 ? entry.keywords : extractKeywords(content),
        createdAt: getTimestamp(entry.createdAt || entry.time, timestamp),
        updatedAt: getTimestamp(entry.updatedAt || entry.time || entry.createdAt, timestamp),
        lastAccessedAt: getTimestamp(entry.lastAccessedAt || entry.updatedAt || entry.time || entry.createdAt, timestamp),
        mentionCount: Math.max(1, Number(entry.mentionCount || 1)),
        accessCount: Math.max(0, Number(entry.accessCount || 0)),
        isPinned: Boolean(entry.isPinned)
    };
}

function loadMemoryEntriesFromDisk() {
    const rawMemory = loadJson(MEMORY_FILE, []);
    const now = new Date();

    if (!Array.isArray(rawMemory)) {
        return [];
    }

    return rawMemory
        .map((entry, index) => normalizeMemoryEntry(entry, index, now))
        .filter(Boolean);
}

function getMemoryEntries() {
    if (memoryCache) {
        return memoryCache;
    }

    memoryCache = loadMemoryEntriesFromDisk();
    return memoryCache;
}

function dedupeMemoryEntries(memory) {
    const deduped = new Map();

    memory.forEach((entry) => {
        const normalizedContent = normalizeText(entry.content);
        if (!normalizedContent) return;

        const existingEntry = deduped.get(normalizedContent);
        if (!existingEntry) {
            deduped.set(normalizedContent, entry);
            return;
        }

        existingEntry.keywords = [...new Set([...(existingEntry.keywords || []), ...(entry.keywords || [])])];
        existingEntry.mentionCount = Math.max(existingEntry.mentionCount, entry.mentionCount);
        existingEntry.accessCount = Math.max(existingEntry.accessCount, entry.accessCount);
        existingEntry.isPinned = existingEntry.isPinned || entry.isPinned;
        existingEntry.updatedAt = new Date(existingEntry.updatedAt) > new Date(entry.updatedAt) ? existingEntry.updatedAt : entry.updatedAt;
        existingEntry.lastAccessedAt =
            new Date(existingEntry.lastAccessedAt) > new Date(entry.lastAccessedAt)
                ? existingEntry.lastAccessedAt
                : entry.lastAccessedAt;
        if (new Date(entry.createdAt) < new Date(existingEntry.createdAt)) {
            existingEntry.createdAt = entry.createdAt;
        }
    });

    return [...deduped.values()];
}

function isExpired(entry, now = Date.now()) {
    if (entry.isPinned) {
        return false;
    }

    const categoryRule = CATEGORY_RULES[entry.category] || CATEGORY_RULES.context;
    const referenceTime = Math.max(
        new Date(entry.updatedAt).getTime() || 0,
        new Date(entry.lastAccessedAt).getTime() || 0
    );

    return referenceTime > 0 && now - referenceTime > categoryRule.ttlDays * DAY_MS;
}

function memoryRank(entry, now = Date.now()) {
    const categoryRule = CATEGORY_RULES[entry.category] || CATEGORY_RULES.context;
    const updatedAt = new Date(entry.updatedAt).getTime() || now;
    const ageDays = Math.max(0, (now - updatedAt) / DAY_MS);
    const freshnessScore = Math.max(0, 18 - ageDays);
    const pinScore = entry.isPinned ? 80 : 0;

    return (
        pinScore +
        categoryRule.rankBoost +
        freshnessScore +
        Math.min(entry.mentionCount * 3, 18) +
        Math.min(entry.accessCount * 2, 18)
    );
}

function flushPersistTimer() {
    if (!persistTimer) return;

    clearTimeout(persistTimer);
    persistTimer = null;
}

function schedulePersistMemory() {
    if (persistTimer) return;

    persistTimer = setTimeout(() => {
        persistTimer = null;
        saveJson(MEMORY_FILE, memoryCache || []);
    }, MEMORY_TOUCH_PERSIST_DELAY_MS);
}

function persistMemoryEntries(memory, options = {}) {
    memoryCache = memory;

    if (options.debounce) {
        schedulePersistMemory();
        return;
    }

    flushPersistTimer();
    saveJson(MEMORY_FILE, memoryCache);
}

// 仅供测试调用：取消费中的防抖持久化并丢弃缓存。
// 单测若只删除 LANBAO_DATA_DIR 而不取消定时器，定时器稍后触发时已拿不到覆盖目录，
// storage.js 在纯 Node 下会退回写到源码目录，把测试夹具泄漏进真实的 memory.json。
function disposeMemoryForTests() {
    flushPersistTimer();
    memoryCache = null;
}

function pruneMemoryEntries(memory, now = Date.now()) {
    const activeMemory = dedupeMemoryEntries(memory).filter((entry) => !isExpired(entry, now));

    return activeMemory
        .sort((a, b) => memoryRank(b, now) - memoryRank(a, now))
        .slice(0, MEMORY_LIMIT)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

function isSameMemorySnapshot(left, right) {
    if (left === right) return true;
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;

    return left.every((entry, index) => {
        const other = right[index];
        return other &&
            other.id === entry.id &&
            other.updatedAt === entry.updatedAt &&
            other.lastAccessedAt === entry.lastAccessedAt &&
            other.mentionCount === entry.mentionCount &&
            other.accessCount === entry.accessCount;
    });
}

function cleanupMemory() {
    const now = Date.now();
    const prunedMemory = pruneMemoryEntries(getMemoryEntries(), now);
    persistMemoryEntries(prunedMemory);
    return prunedMemory;
}

function shouldRememberUserText(text) {
    const trimmed = String(text || '').trim();
    if (trimmed.length < 4 || trimmed.length > 120) return false;

    return Object.values(MEMORY_CAPTURE_PATTERNS)
        .flat()
        .some((pattern) => pattern.test(trimmed));
}

function shouldPinUserText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;

    return PIN_COMMAND_PATTERNS.some((pattern) => pattern.test(trimmed)) &&
        !FORGET_COMMAND_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function cleanupPinTarget(target) {
    const cleaned = String(target || '')
        .trim()
        .replace(/^(关于|有关|那个|那个叫|那个是)/, '')
        .replace(/(这段记忆|这个记忆|那段记忆|这些记忆|这个事情|这件事情|这件事|这个事)$/g, '')
        .replace(/^(“|”|"|'|‘|’)+|(?:“|”|"|'|‘|’)+$/g, '')
        .replace(/[，。！？、,.!?：:；;]+$/g, '')
        .trim();

    return GENERIC_PIN_TARGETS.has(cleaned) ? '' : cleaned;
}

function extractPinMemoryTarget(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return '';

    const patterns = [
        /^(?:请|麻烦|拜托|帮我|你)?(?:把|将)?(.+?)(?:一定要记住|务必记住|记住|记牢|记清楚|别忘了|别忘)(?:吧|哈|呀|啦|好吗|行吗)?$/u,
        /^(?:请|麻烦|拜托|帮我|你)?(?:一定要记住|务必记住|记住|记牢|记清楚|别忘了|别忘)(.+?)(?:吧|哈|呀|啦|了|好吗|行吗)?$/u
    ];

    for (const pattern of patterns) {
        const match = trimmed.match(pattern);
        if (match?.[1]) {
            return cleanupPinTarget(match[1]);
        }
    }

    return '';
}

function shouldForgetUserText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;

    return FORGET_COMMAND_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function cleanupForgetTarget(target) {
    const cleaned = String(target || '')
        .trim()
        .replace(/^(关于|有关|那个|那个叫|那个是)/, '')
        .replace(/(这段记忆|这个记忆|那段记忆|这些记忆|这个事情|这件事情|这件事|这个事)$/g, '')
        .replace(/^(“|”|"|'|‘|’)+|(?:“|”|"|'|‘|’)+$/g, '')
        .replace(/[，。！？、,.!?：:；;]+$/g, '')
        .trim();

    return GENERIC_FORGET_TARGETS.has(cleaned) ? '' : cleaned;
}

function extractForgetMemoryTarget(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return '';

    const patterns = [
        /^(?:请|麻烦|拜托|帮我|你)?(?:把|将)?(.+?)(?:忘掉|忘记|忘了|删掉|删除|清掉|清除|移除)(?:吧|哈|呀|啦|好吗|行吗)?$/u,
        /^(?:请|麻烦|拜托|帮我|你)?(?:忘掉|忘记|忘了|删掉|删除|清掉|清除|移除|别记住|不要记住|别记得|不要记得)(.+?)(?:吧|哈|呀|啦|了|好吗|行吗)?$/u
    ];

    for (const pattern of patterns) {
        const match = trimmed.match(pattern);
        if (match?.[1]) {
            return cleanupForgetTarget(match[1]);
        }
    }

    return '';
}

function findExistingMemoryIndex(memory, text) {
    const normalizedText = normalizeText(text);
    return memory.findIndex((entry) => normalizeText(entry.content) === normalizedText);
}

function upsertMemory(text, options = {}) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return null;
    if (!options.force && !shouldRememberUserText(trimmed)) return null;

    const memory = pruneMemoryEntries(getMemoryEntries());
    const existingIndex = findExistingMemoryIndex(memory, trimmed);
    const now = new Date();

    if (existingIndex >= 0) {
        memory[existingIndex] = buildMemoryEntry(trimmed, memory[existingIndex], now, { isPinned: options.isPinned });
    } else {
        memory.push(buildMemoryEntry(trimmed, null, now, { isPinned: options.isPinned }));
    }

    const finalMemory = pruneMemoryEntries(memory);

    persistMemoryEntries(finalMemory);
    return finalMemory[findExistingMemoryIndex(finalMemory, trimmed)] || null;
}

function addMemory(text) {
    return upsertMemory(text);
}

function pinMemory(text) {
    return upsertMemory(text, { force: true, isPinned: true });
}

function similarityScore(query, entry) {
    const normalizedQuery = normalizeText(query);
    const normalizedContent = normalizeText(entry.content);

    if (!normalizedQuery || !normalizedContent) return 0;
    if (normalizedContent.includes(normalizedQuery)) return normalizedQuery.length + 16;

    let score = 0;
    const uniqueChars = getMeaningfulUniqueChars(normalizedQuery);

    uniqueChars.forEach((char) => {
        if (normalizedContent.includes(char)) {
            score += 1;
        }
    });

    for (let index = 0; index < normalizedQuery.length - 1; index += 1) {
        const fragment = normalizedQuery.slice(index, index + 2);

        if ([...fragment].every((char) => STOP_CHARS.has(char))) continue;
        if (normalizedContent.includes(fragment)) {
            score += 3;
        }
    }

    const queryKeywords = extractKeywords(query);
    const matchedKeywords = queryKeywords.filter((keyword) => entry.keywords.includes(keyword));
    score += matchedKeywords.length * 4;

    if (queryKeywords.some((keyword) => keyword.includes('习惯') || keyword.includes('经常') || keyword.includes('每天'))) {
        score += entry.category === 'habit' ? 6 : 0;
    }

    if (queryKeywords.some((keyword) => keyword.includes('喜欢') || keyword.includes('爱吃') || keyword.includes('讨厌'))) {
        score += entry.category === 'preference' ? 6 : 0;
    }

    if (queryKeywords.some((keyword) => keyword.includes('名字') || keyword.includes('叫') || keyword.includes('是谁'))) {
        score += entry.category === 'identity' ? 6 : 0;
    }

    return score;
}

function touchMemoryEntries(memory, matchedIds) {
    const now = new Date().toISOString();
    let changed = false;

    const nextMemory = memory.map((entry) => {
        if (!matchedIds.has(entry.id)) return entry;

        changed = true;
        return {
            ...entry,
            lastAccessedAt: now,
            accessCount: entry.accessCount + 1
        };
    });

    if (changed) {
        persistMemoryEntries(nextMemory, { debounce: true });
    }

    return nextMemory;
}

function searchMemory(query) {
    const cachedMemory = getMemoryEntries();
    const prunedMemory = pruneMemoryEntries(cachedMemory);

    if (!isSameMemorySnapshot(cachedMemory, prunedMemory)) {
        persistMemoryEntries(prunedMemory, { debounce: true });
    }

    const scoredMemory = prunedMemory
        .map((entry) => ({
            entry,
            score: similarityScore(query, entry)
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => (
            b.score - a.score ||
            memoryRank(b.entry) - memoryRank(a.entry) ||
            new Date(b.entry.updatedAt) - new Date(a.entry.updatedAt)
        ))
        .slice(0, SEARCH_RESULT_LIMIT);

    if (scoredMemory.length === 0) {
        return '';
    }

    touchMemoryEntries(prunedMemory, new Set(scoredMemory.map((item) => item.entry.id)));
    return scoredMemory.map((item) => item.entry.content).join('\n');
}

function getForgetMatchScore(query, entry) {
    const normalizedQuery = normalizeText(query);
    const normalizedContent = normalizeText(entry.content);
    const queryKeywords = extractKeywords(query);
    const matchedKeywords = queryKeywords.filter((keyword) => entry.keywords.includes(keyword));

    let score = similarityScore(query, entry);

    if (normalizedQuery && normalizedContent === normalizedQuery) {
        score += 120;
    } else if (normalizedQuery && normalizedContent.includes(normalizedQuery)) {
        score += 80;
    } else if (normalizedQuery && normalizedQuery.includes(normalizedContent)) {
        score += 40;
    }

    score += matchedKeywords.length * 6;
    return score;
}

function forgetMemory(query) {
    const trimmed = String(query || '').trim();
    if (!trimmed) return [];

    const memory = pruneMemoryEntries(getMemoryEntries());
    const matches = memory
        .map((entry) => ({
            entry,
            score: getForgetMatchScore(trimmed, entry)
        }))
        .filter((item) => item.score >= 10)
        .sort((a, b) => b.score - a.score);

    if (!matches.length) {
        return [];
    }

    const removedIds = new Set(matches.map((item) => item.entry.id));
    const nextMemory = memory.filter((entry) => !removedIds.has(entry.id));
    persistMemoryEntries(nextMemory);

    return matches.map((item) => item.entry);
}

function listMemories() {
    const memory = pruneMemoryEntries(getMemoryEntries());
    return [...memory]
        .sort((a, b) => {
            if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
            return new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime();
        })
        .map((entry) => ({
            id: entry.id,
            category: entry.category,
            content: entry.content,
            pinned: Boolean(entry.isPinned),
            updatedAt: entry.updatedAt || entry.createdAt
        }));
}

function deleteMemoryById(id) {
    const targetId = String(id || '').trim();
    if (!targetId) return false;

    const memory = pruneMemoryEntries(getMemoryEntries());
    const nextMemory = memory.filter((entry) => entry.id !== targetId);
    if (nextMemory.length === memory.length) return false;

    persistMemoryEntries(nextMemory);
    return true;
}

function toggleMemoryPinById(id) {
    const targetId = String(id || '').trim();
    if (!targetId) return null;

    const memory = pruneMemoryEntries(getMemoryEntries());
    const target = memory.find((entry) => entry.id === targetId);
    if (!target) return null;

    target.isPinned = !target.isPinned;
    target.updatedAt = new Date().toISOString();
    persistMemoryEntries(memory);
    return {
        id: target.id,
        category: target.category,
        content: target.content,
        pinned: Boolean(target.isPinned),
        updatedAt: target.updatedAt
    };
}

module.exports = {
    MEMORY_CLEANUP_INTERVAL_MS,
    addMemory,
    cleanupMemory,
    deleteMemoryById,
    disposeMemoryForTests,
    extractForgetMemoryTarget,
    extractPinMemoryTarget,
    forgetMemory,
    listMemories,
    pinMemory,
    searchMemory,
    shouldForgetUserText,
    shouldPinUserText,
    shouldRememberUserText,
    toggleMemoryPinById
};
