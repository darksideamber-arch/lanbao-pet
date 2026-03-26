const SEARCH_TOPIC_KEYWORDS = [
    '天气', '新闻', '热搜', '热榜', '头条', '汇率', '股价', '股票', '基金', '比分',
    '赛程', '票房', '航班', '机票', '高铁', '火车票', '油价', '路况'
];
const SEARCH_VERB_PATTERNS = [
    /查(一下|下|查)?/,
    /搜(一下|下|索)?/,
    /查询/,
    /帮我看(看|下)?/,
    /告诉我/,
    /想知道/,
    /看看/,
    /看一下/,
    /看下/,
    /最新/,
    /实时/
];
const SEARCH_TIME_PATTERNS = [
    /今天/,
    /现在/,
    /刚刚/,
    /最新/,
    /实时/,
    /当前/
];
const SEARCH_QUESTION_PATTERNS = [
    /多少/,
    /几点/,
    /怎么样/,
    /什么情况/,
    /有没有/,
    /吗[？?]?$/,
    /呢[？?]?$/
];
const SCHEDULE_CREATE_PATTERNS = [
    /提醒我/,
    /帮我提醒/,
    /帮我记/,
    /记一下/,
    /设(一个|个)?提醒/,
    /加(一个|个)?提醒/,
    /添加提醒/,
    /创建提醒/,
    /记到日程/,
    /加入日程/,
    /设(一个|个)?闹钟/
];
const SCHEDULE_UPDATE_PATTERNS = [
    /改到/,
    /改成/,
    /改为/,
    /调整到/,
    /挪到/,
    /延后到/,
    /提前到/,
    /换成/
];
const SCHEDULE_LIST_PATTERNS = [
    /有哪些/,
    /有什么/,
    /看看/,
    /看下/,
    /看一下/,
    /列出/,
    /列表/,
    /清单/,
    /全部/,
    /当前/
];
const SCHEDULE_DELETE_PATTERNS = [
    /删掉/,
    /删除/,
    /取消/,
    /去掉/,
    /关掉/,
    /不要了/,
    /移除/
];
const SCHEDULE_TOPIC_KEYWORDS = ['提醒', '日程', '待办', '闹钟', '安排'];
const TIME_PATTERNS = [
    /\b\d{1,2}:\d{2}\b/,
    /\b\d{4}-\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2})?\b/,
    /\b\d{4}\/\d{1,2}\/\d{1,2}(?:\s+\d{1,2}:\d{2})?\b/,
    /(今天|明天|后天|今晚|今早|今天晚上|明早|明天早上|下午|上午|中午|傍晚|晚上|周[一二三四五六日天]|下周[一二三四五六日天])/
];

function hasAnyKeyword(text, keywords) {
    return keywords.some((keyword) => text.includes(keyword));
}

function hasAnyPattern(text, patterns) {
    return patterns.some((pattern) => pattern.test(text));
}

function inferLocalToolIntent(userText) {
    const text = String(userText || '').trim();

    if (!text) {
        return {
            shouldAttemptBridge: false,
            enableSearch: false,
            enableSchedule: false
        };
    }

    const enableSchedule = (
        hasAnyPattern(text, SCHEDULE_CREATE_PATTERNS) ||
        (hasAnyKeyword(text, SCHEDULE_TOPIC_KEYWORDS) && hasAnyPattern(text, TIME_PATTERNS)) ||
        (hasAnyPattern(text, SCHEDULE_UPDATE_PATTERNS) && hasAnyPattern(text, TIME_PATTERNS) && hasAnyKeyword(text, SCHEDULE_TOPIC_KEYWORDS)) ||
        (hasAnyPattern(text, SCHEDULE_DELETE_PATTERNS) && hasAnyKeyword(text, SCHEDULE_TOPIC_KEYWORDS)) ||
        (hasAnyPattern(text, SCHEDULE_LIST_PATTERNS) && hasAnyKeyword(text, SCHEDULE_TOPIC_KEYWORDS))
    );

    const enableSearch = (
        !enableSchedule &&
        (
            (
                hasAnyKeyword(text, SEARCH_TOPIC_KEYWORDS) &&
                (
                    hasAnyPattern(text, SEARCH_VERB_PATTERNS) ||
                    hasAnyPattern(text, SEARCH_TIME_PATTERNS) ||
                    hasAnyPattern(text, SEARCH_QUESTION_PATTERNS)
                )
            ) ||
            (hasAnyPattern(text, SEARCH_VERB_PATTERNS) && hasAnyPattern(text, SEARCH_TIME_PATTERNS))
        )
    );

    return {
        shouldAttemptBridge: enableSearch || enableSchedule,
        enableSearch,
        enableSchedule
    };
}

module.exports = {
    inferLocalToolIntent
};
