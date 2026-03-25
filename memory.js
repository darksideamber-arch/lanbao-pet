const { loadJson, saveJson } = require('./storage');

const STOP_CHARS = new Set(['我', '你', '他', '她', '它', '的', '了', '吗', '呢', '啊', '呀', '是', '在']);
const MEMORY_FILE = 'memory.json';
const MEMORY_LIMIT = 200;
const SEARCH_RESULT_LIMIT = 5;

function normalizeText(text) {
    return String(text || "")
        .replace(/\s+/g, "")
        .replace(/[，。！？、,.!?：:“”"'‘’（）()\[\]【】]/g, "");
}

function getMeaningfulUniqueChars(text) {
    return [...new Set(text)].filter((char) => !STOP_CHARS.has(char));
}

function similarityScore(query, content) {
    const normalizedQuery = normalizeText(query);
    const normalizedContent = normalizeText(content);

    if (!normalizedQuery || !normalizedContent) return 0;
    if (normalizedContent.includes(normalizedQuery)) return normalizedQuery.length + 10;

    let score = 0;
    const uniqueChars = getMeaningfulUniqueChars(normalizedQuery);

    uniqueChars.forEach((char) => {
        if (normalizedContent.includes(char)) {
            score += 1;
        }
    });

    for (let i = 0; i < normalizedQuery.length - 1; i += 1) {
        const fragment = normalizedQuery.slice(i, i + 2);

        if ([...fragment].every((char) => STOP_CHARS.has(char))) continue;
        if (normalizedContent.includes(fragment)) {
            score += 3;
        }
    }

    return score;
}

// ⭐ 添加记忆
function addMemory(text) {
    const memory = loadJson(MEMORY_FILE, []);
    memory.push({
        content: text,
        time: new Date().toISOString()
    });
    saveJson(MEMORY_FILE, memory.slice(-MEMORY_LIMIT));
}

// ⭐ 搜索记忆（简单版，可升级向量）
function searchMemory(query) {
    const memory = loadJson(MEMORY_FILE, []);

    return memory
        .map((item) => ({
            ...item,
            score: similarityScore(query, item.content)
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || new Date(b.time) - new Date(a.time))
        .slice(0, SEARCH_RESULT_LIMIT)
        .map(m => m.content)
        .join("\n");
}

module.exports = { addMemory, searchMemory };
