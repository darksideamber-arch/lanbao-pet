const { scheduleOf, careOccurrence, pendingDay, localDay } = require('./important-dates');
const { loadJson, saveJson } = require('./storage');

const STOP_CHARS = new Set(['我', '你', '他', '她', '它', '的', '了', '吗', '呢', '啊', '呀', '是', '在']);
const MEMORY_FILE = 'memory.json';
const MEMORY_LIMIT = 200;
const SEARCH_RESULT_LIMIT = 5;
const MEMORY_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MEMORY_TOUCH_PERSIST_DELAY_MS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;
// 记忆指令：必须写成「记住：xxx」/「忘记：xxx」（冒号可全角或半角）。
// 必须带冒号，聊天里随口一句「你能记住吗」「把这个忘掉」才不会被当成记忆操作。
const PIN_TRIGGER_RE = /^(?:请|麻烦|拜托|帮我|你)?\s*记住[：:]/u;
const FORGET_TRIGGER_RE = /^(?:请|麻烦|拜托|帮我|你)?\s*忘记[：:]/u;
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
// 会话内删除刚问候过的记忆时，仍保留当天的频率限制。
let lastGreetingDay = '';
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
    const date = new Date(value || fallback);
    return Number.isFinite(date.getTime()) ? date.toISOString() : fallback;
}

function buildMemoryEntry(content, existingEntry = null, now = new Date(), options = {}) {
    const timestamp = now.toISOString();
    const trimmedContent = String(content || '').trim();
    const forcePinned = options.isPinned === true;

    return {
        ...existingEntry,
        origin: existingEntry?.origin || (forcePinned ? '聊天指定' : '自动记住'),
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

function readSchedule(entry) {
    try { return scheduleOf(entry); } catch { return scheduleOf(); }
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
        ...readSchedule(entry),
        origin: entry.origin || '早期记忆',
        lastShown: entry.lastShown || '',
        completedOn: entry.completedOn || '',
        retryAt: Number.isFinite(entry.retryAt) ? entry.retryAt : 0,
        snoozeUntil: Number.isFinite(entry.snoozeUntil) ? entry.snoozeUntil : 0,
        allowCare: entry.allowCare === true,
        lastFollowUp: typeof entry.lastFollowUp === 'string' ? entry.lastFollowUp : '',
        careRevision: Number.isSafeInteger(entry.careRevision) ? entry.careRevision : 0,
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
    if (options.debounce) {
        memoryCache = memory;
        schedulePersistMemory();
        return;
    }

    flushPersistTimer();
    saveJson(MEMORY_FILE, memory);
    memoryCache = memory;
}

// 恢复数据后或测试退出时取消尚未执行的写入，防止旧缓存覆盖新数据。
// 单测若只删除 LANBAO_DATA_DIR 而不取消定时器，定时器稍后触发时已拿不到覆盖目录，
// storage.js 在纯 Node 下会退回写到源码目录，把测试夹具泄漏进真实的 memory.json。
function resetMemoryCache() {
    flushPersistTimer();
    memoryCache = null;
    lastGreetingDay = '';
    undo = null;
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
    const current = getMemoryEntries();
    const prunedMemory = pruneMemoryEntries(current, now);
    if (!isSameMemorySnapshot(current, prunedMemory)) persistMemoryEntries(prunedMemory);
    return prunedMemory;
}

function shouldRememberUserText(text) {
    const trimmed = String(text || '').trim();
    if (trimmed.length < 4 || trimmed.length > 120) return false;

    // 疑问、假设和举例并非用户在陈述自己的情况。明确的「记住：」仍走手动路径。
    if (/[?？]|(?:吗|么|呢|对吧|是吧)[。！!…]*$|是不是|有没有|喜不喜欢|是否|什么|为什么|哪[个里些种天]|怎么|多少|谁|你(?:知道|猜|还?记得)|如果|假如|假设|比如|举例|例如|要是我|假装|帮我翻译/.test(trimmed)) return false;
    return Object.values(MEMORY_CAPTURE_PATTERNS)
        .flat()
        .some((pattern) => pattern.test(trimmed));
}

function shouldPinUserText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;

    return PIN_TRIGGER_RE.test(trimmed) && !FORGET_TRIGGER_RE.test(trimmed);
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

    const match = trimmed.match(/^(?:请|麻烦|拜托|帮我|你)?\s*记住[：:]\s*(.+)$/u);
    return match?.[1] ? cleanupPinTarget(match[1]) : '';
}

function shouldForgetUserText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;

    return FORGET_TRIGGER_RE.test(trimmed);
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

    const match = trimmed.match(/^(?:请|麻烦|拜托|帮我|你)?\s*忘记[：:]\s*(.+)$/u);
    return match?.[1] ? cleanupForgetTarget(match[1]) : '';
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
    if (existingIndex < 0 && memory.length >= MEMORY_LIMIT && memory.every(m => m.isPinned)) return null;
    undo = null;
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
    return scoredMemory.map(({ entry }) => entry.date
        ? entry.content + '（' + (entry.annual ? '每年 ' : '') + entry.date + ' ' + entry.time + '）'
        : entry.content).join('\n');
}

let undo;
function rememberUndo(entry, previous = null) {
    undo = { entry, previous, until: Date.now() + 30000 };
    return entry.id;
}

function undoMemory(id) {
    if (!undo || undo.entry.id !== id || undo.until < Date.now()) return false;
    const { entry, previous } = undo;
    const memory = getMemoryEntries().filter(item => item.id !== id);
    if (previous && findExistingMemoryIndex(memory, previous.content) >= 0) return false;
    if (previous) memory.push(previous);
    persistMemoryEntries(memory);
    undo = null;
    return true;
}

function editMemory(input, origin = '手动添加') {
    const content = String(input.content || '').trim();
    if (!content || content.length > 4000) throw new Error('请填写 1 至 4000 个字');
    const memory = pruneMemoryEntries(getMemoryEntries());
    const old = memory.find(m => m.id === input.id);
    if (input.id && (!old || (input.updatedAt && old.updatedAt !== input.updatedAt))) throw new Error('记忆已变化，请刷新');
    if (memory.some(m => m.id !== input.id && normalizeText(m.content) === normalizeText(content))) throw new Error('已经记住这件事了');
    if (!old && memory.length >= MEMORY_LIMIT) throw new Error('记忆已满，请先整理');
    const schedule = scheduleOf(input);
    const unchanged = old && old.date === schedule.date && old.time === schedule.time && old.annual === schedule.annual;
    const entry = {
        ...buildMemoryEntry(content), ...schedule,
        origin: old?.origin || origin,
        isPinned: Boolean(schedule.date || input.pinned),
        lastShown: unchanged ? old.lastShown : '',
        completedOn: unchanged ? old.completedOn : '',
        retryAt: unchanged ? old.retryAt : 0,
        snoozeUntil: unchanged ? old.snoozeUntil : 0,
        allowCare: input.allowCare === true,
        lastFollowUp: old?.lastFollowUp || '',
        careRevision: (old?.careRevision || 0) + 1
    };
    if (old) Object.assign(entry, { id: old.id, createdAt: old.createdAt, accessCount: old.accessCount, mentionCount: old.mentionCount });
    persistMemoryEntries([...memory.filter(m => m !== old), entry]);
    undo = null;
    return entry;
}

function forgetMemory(query) {
    const key = normalizeText(String(query || '').trim());
    if (!key) return [];
    const memory = pruneMemoryEntries(getMemoryEntries());
    const exact = memory.find(m => normalizeText(m.content) === key);
    const matches = exact ? [exact] : memory.filter(m => normalizeText(m.content).includes(key));
    if (matches.length !== 1) return [];
    deleteMemoryById(matches[0].id);
    return matches;
}

function clearMemories() {
    flushPersistTimer();
    saveJson(MEMORY_FILE, [], { purgeCorrupt: true });
    memoryCache = [];
    lastGreetingDay = '';
    undo = null;
}

function pendingCare(now = new Date()) {
    const today = localDay(now);
    const due = getMemoryEntries().map(item => ({ item, day: careOccurrence(item, now) }))
        .filter(record => record.day)
        .sort((a,b) => b.day.localeCompare(a.day) || a.item.time.localeCompare(b.item.time));
    if (!due.length) return null;
    const { item, day } = due[0];
    const message = day === today ? item.time + ' · ' + careMessage(item)
        : '补提醒 · ' + day + ' ' + item.time + ' 的「' + item.content.slice(0,80) + '」，还需要处理吗？';
    return { id: item.id, updatedAt: item.updatedAt, day, revision: item.careRevision || 0, message };
}

function markCareShown(ref, now = new Date()) {
    const memory = getMemoryEntries();
    const item = memory.find(m => m.id === ref.id && m.updatedAt === ref.updatedAt);
    if (!item || ref.revision !== (item.careRevision || 0) || !ref.day || ref.day !== careOccurrence(item, now)) return false;
    persistMemoryEntries(memory.map(m => m === item ? { ...m, lastShown: ref.day, retryAt: now.getTime() + 15 * 60000, snoozeUntil: 0 } : m));
    return true;
}

function actOnCare(ref, action, now = new Date(), fromPanel = false) {
    if (!['snooze','complete'].includes(action)) return false;
    const memory = getMemoryEntries();
    const item = memory.find(m => m.id === ref.id && m.updatedAt === ref.updatedAt);
    if (!item?.date || !ref.day || pendingDay(item, now) !== ref.day || (!fromPanel && item.lastShown !== ref.day) ||
        (item.careRevision || 0) !== ref.revision) return false;
    const patch = action === 'snooze' ? { snoozeUntil: now.getTime() + 600000 }
        : { completedOn: ref.day, snoozeUntil: 0 };
    persistMemoryEntries(memory.map(m => m === item ? { ...m, ...patch, retryAt: 0, lastShown: ref.day, careRevision: ref.revision + 1 } : m));
    return true;
}

// 主动关心只使用本机模板。桌面不展示原文、人名、地点或项目名。
function avoidsCoffee(text) {
    return /(?:不喝|不爱|不喜欢|不能喝|少喝|戒|别|避免|讨厌|不要|不想).{0,8}(?:咖啡|拿铁|美式)|(?:咖啡|拿铁|美式).{0,6}(?:戒了|过敏|不喝)/.test(text);
}

function skipCoffeePrompt() {
    return getMemoryEntries().some(m => m.allowCare && !isExpired(m) && avoidsCoffee(m.content));
}

function followUpMessage(item, tomorrow, yesterday, hour) {
    const text = item.content;
    const event = text.match(/面试|考试|答辩|汇报|演讲|比赛/)?.[0];
    if (item.date) {
        const matches = day => day >= item.date && (item.annual ? item.date.slice(5) === day.slice(5) : item.date === day);
        if (matches(tomorrow) && hour >= 16) {
            if (/生日/.test(text)) return '明天有个生日，要不要先想好一句祝福？';
            return event ? '明天有' + event + '，把要带的东西放在手边，今晚早点休息吧。'
                : '明天有件你在意的事。要不要花两分钟，想想还要准备什么？';
        }
        if (matches(yesterday)) return event ? '昨天的' + event + '辛苦了。想聊聊感受吗？我听着呢。'
            : '昨天那件重要的事，后来怎么样了？想说的时候我在。';
        return '';
    }
    if (/咖啡|拿铁|美式/.test(text)) {
        if (avoidsCoffee(text)) return '休息一下吧，今天就用一杯温水陪你缓缓。';
        if (hour < 14) return '忙到现在，想给自己留一小段咖啡时间吗？';
        return '';
    }
    if (/早睡|熬夜/.test(text)) return hour >= 19 ? '记得你提过作息。把明天要做的事记下来，今晚早点收工吧。' : '';
    if (/项目|作品|论文|进度/.test(text)) return '上次提到的' + (text.match(/项目|作品|论文/)?.[0] || '进度') + '，最近顺利吗？有卡住的地方，可以一起理一理。';
    if (/跑步|散步|运动/.test(text)) return '今天有空活动一下吗？哪怕只是慢慢走一小段也好。';
    return '之前你想让我记挂的那件事，最近还顺利吗？想聊的时候我在。';
}

function pendingFollowUp(now = new Date()) {
    const hour = now.getHours();
    if (hour < 9 || hour >= 21) return null;
    const memory = getMemoryEntries();
    const day = localDay(now);
    if (lastGreetingDay === day || memory.some(m => m.lastFollowUp === day)) return null;
    const offset = n => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12));
    const weekAgo = offset(-7), tomorrow = offset(1), yesterday = offset(-1);
    const candidates = memory.filter(m => m.allowCare && !isExpired(m, now.getTime()) &&
        (m.date || !m.lastFollowUp || m.lastFollowUp <= weekAgo))
        .sort((a,b) => Boolean(b.date) - Boolean(a.date) || (a.lastFollowUp || '').localeCompare(b.lastFollowUp || ''));
    for (const item of candidates) {
        const message = followUpMessage(item, tomorrow, yesterday, hour);
        if (message) return { kind:'followUp', id:item.id, revision:item.careRevision, day, message };
    }
    return null;
}

function updateFollowUp(ref, mute, now = new Date()) {
    const memory = getMemoryEntries();
    const item = memory.find(m => m.id === ref.id);
    if (!item?.allowCare || ref.revision !== item.careRevision || !ref.day) return false;
    if (mute) {
        if (item.lastFollowUp !== ref.day) return false;
    } else {
        const next = pendingFollowUp(now);
        if (next?.id !== ref.id || next.day !== ref.day || next.message !== ref.message) return false;
    }
    const patch = mute ? { allowCare:false, careRevision:item.careRevision + 1 } : { lastFollowUp:ref.day };
    persistMemoryEntries(memory.map(m => m === item ? { ...m, ...patch } : m));
    if (!mute) lastGreetingDay = ref.day;
    return true;
}

function careMessage(item) {
    const title = item.content.slice(0, 80);
    if (/生日/.test(title)) return '今天是「' + title + '」，愿今天有蛋糕，也有好心情～';
    if (/面试|考试|答辩|汇报/.test(title)) return '今天有「' + title + '」。深呼吸，慢慢来，我给你加油！';
    return '今天别忘了「' + title + '」呀。我陪着你，慢慢来～';
}

function listMemories(now = new Date()) {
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
            ...readSchedule(entry),
            pendingDay: pendingDay(entry, now), careRevision: entry.careRevision || 0,
            allowCare: entry.allowCare === true,
            lastShown: entry.lastShown, completedOn: entry.completedOn, snoozeUntil: entry.snoozeUntil,
            createdAt: entry.createdAt, origin: entry.origin,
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
    const removed = memory.find(m => m.id === targetId);
    rememberUndo(removed, removed);
    return true;
}

function toggleMemoryPinById(id) {
    const targetId = String(id || '').trim();
    if (!targetId) return null;

    const memory = pruneMemoryEntries(getMemoryEntries());
    const target = memory.find((entry) => entry.id === targetId);
    if (!target) return null;

    if (target.date) throw new Error('请先移除重要日期');
    undo = null;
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
    editMemory, clearMemories, pendingCare, markCareShown, actOnCare, pendingFollowUp, updateFollowUp, skipCoffeePrompt, rememberUndo, undoMemory,
    MEMORY_CLEANUP_INTERVAL_MS,
    addMemory,
    cleanupMemory,
    deleteMemoryById,
    disposeMemoryForTests: resetMemoryCache, resetMemoryCache,
    backupMemory: () => getMemoryEntries().map(entry => ({ ...entry })),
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
