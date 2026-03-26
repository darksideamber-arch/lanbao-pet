const { loadJson, saveJson } = require('./storage');
const SCHEDULE_FILE = 'schedule.json';
const SCHEDULE_CHECK_INTERVAL_MS = 10000;
const DONE_SCHEDULE_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const GENERIC_SCHEDULE_QUERY_VALUES = new Set(['', '这个', '那个', '这个提醒', '那个提醒', '这条提醒', '那条提醒']);
const WEEKDAY_MAP = {
    '一': 1,
    '二': 2,
    '三': 3,
    '四': 4,
    '五': 5,
    '六': 6,
    '日': 0,
    '天': 0
};
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function resolveTimeParts(raw) {
    const colonMatch = raw.match(/(\d{1,2}):(\d{2})/);
    if (colonMatch) {
        return {
            hours: Number(colonMatch[1]),
            minutes: Number(colonMatch[2]),
            hasExplicitTime: true
        };
    }

    const chineseTimeMatch = raw.match(/(\d{1,2})(?:点|时)(半|一刻|三刻|(\d{1,2})分?)?/);
    if (chineseTimeMatch) {
        let minutes = 0;

        if (chineseTimeMatch[2] === '半') {
            minutes = 30;
        } else if (chineseTimeMatch[2] === '一刻') {
            minutes = 15;
        } else if (chineseTimeMatch[2] === '三刻') {
            minutes = 45;
        } else if (chineseTimeMatch[3]) {
            minutes = Number(chineseTimeMatch[3]);
        }

        return {
            hours: Number(chineseTimeMatch[1]),
            minutes,
            hasExplicitTime: true
        };
    }

    if (/(凌晨)/.test(raw)) {
        return { hours: 1, minutes: 0, hasExplicitTime: false };
    }

    if (/(早上|早晨|今早|明早|上午)/.test(raw)) {
        return { hours: 9, minutes: 0, hasExplicitTime: false };
    }

    if (/(中午)/.test(raw)) {
        return { hours: 12, minutes: 0, hasExplicitTime: false };
    }

    if (/(下午)/.test(raw)) {
        return { hours: 15, minutes: 0, hasExplicitTime: false };
    }

    if (/(傍晚|晚上|今晚)/.test(raw)) {
        return { hours: 20, minutes: 0, hasExplicitTime: false };
    }

    return null;
}

function applyPeriodToHours(raw, hours, hasExplicitTime) {
    if (!Number.isFinite(hours)) return null;

    let normalizedHours = hours;

    if (/(凌晨)/.test(raw)) {
        if (normalizedHours === 12) {
            normalizedHours = 0;
        }
    } else if (/(中午)/.test(raw)) {
        if (normalizedHours >= 1 && normalizedHours <= 10) {
            normalizedHours += 12;
        }
    } else if (/(下午|傍晚|晚上|今晚)/.test(raw)) {
        if (normalizedHours >= 1 && normalizedHours <= 11) {
            normalizedHours += 12;
        } else if (normalizedHours === 12 && /(晚上|今晚)/.test(raw) && hasExplicitTime) {
            normalizedHours = 12;
        }
    }

    return normalizedHours >= 0 && normalizedHours <= 23 ? normalizedHours : null;
}

function resolveWeekdayOffset(raw, now, targetHours, targetMinutes) {
    const weekdayMatch = raw.match(/(下周)?(?:周|星期)([一二三四五六日天])/);
    if (!weekdayMatch) return null;

    const targetWeekday = WEEKDAY_MAP[weekdayMatch[2]];
    if (!Number.isInteger(targetWeekday)) return null;

    const currentWeekday = now.getDay();
    let offset = (targetWeekday - currentWeekday + 7) % 7;

    if (weekdayMatch[1]) {
        offset += offset === 0 ? 7 : 7;
        return offset;
    }

    if (offset === 0) {
        const todayTarget = new Date(now);
        todayTarget.setHours(targetHours, targetMinutes, 0, 0);
        if (todayTarget.getTime() <= now.getTime()) {
            offset = 7;
        }
    }

    return offset;
}

function parseNaturalScheduleTime(raw, now = new Date()) {
    const timeParts = resolveTimeParts(raw);
    if (!timeParts) return null;

    const hours = applyPeriodToHours(raw, timeParts.hours, timeParts.hasExplicitTime);
    const minutes = timeParts.minutes;

    if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) {
        return null;
    }

    let dayOffset = null;
    if (raw.includes('今天') || raw.includes('今早') || raw.includes('今晚')) {
        dayOffset = 0;
    } else if (raw.includes('明天') || raw.includes('明早')) {
        dayOffset = 1;
    } else if (raw.includes('后天')) {
        dayOffset = 2;
    } else {
        dayOffset = resolveWeekdayOffset(raw, now, hours, minutes);
    }

    const target = new Date(now);
    target.setSeconds(0, 0);
    target.setHours(hours, minutes, 0, 0);

    if (dayOffset !== null) {
        target.setDate(target.getDate() + dayOffset);
        return target.toISOString();
    }

    if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
    }

    return target.toISOString();
}

function parseRecurringSchedule(raw, now = new Date()) {
    if (typeof raw !== 'string') return null;

    const trimmed = raw.trim();
    if (!trimmed) return null;

    const timeParts = resolveTimeParts(trimmed);
    if (!timeParts) return null;

    const hours = applyPeriodToHours(trimmed, timeParts.hours, timeParts.hasExplicitTime);
    const minutes = timeParts.minutes;

    if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) {
        return null;
    }

    if (/(每天|每日)/.test(trimmed)) {
        const target = new Date(now);
        target.setSeconds(0, 0);
        target.setHours(hours, minutes, 0, 0);

        if (target.getTime() <= now.getTime()) {
            target.setDate(target.getDate() + 1);
        }

        return {
            isoTime: target.toISOString(),
            recurrence: { freq: 'daily' }
        };
    }

    const weeklyMatch = trimmed.match(/每(?:周|星期)([一二三四五六日天])/);
    if (!weeklyMatch) {
        return null;
    }

    const weekday = WEEKDAY_MAP[weeklyMatch[1]];
    if (!Number.isInteger(weekday)) {
        return null;
    }

    const target = new Date(now);
    target.setSeconds(0, 0);
    target.setHours(hours, minutes, 0, 0);

    let offset = (weekday - now.getDay() + 7) % 7;
    if (offset === 0 && target.getTime() <= now.getTime()) {
        offset = 7;
    }

    target.setDate(target.getDate() + offset);

    return {
        isoTime: target.toISOString(),
        recurrence: { freq: 'weekly', weekday }
    };
}

function normalizeScheduleTime(input, now = new Date()) {
    if (typeof input !== 'string') return null;

    const raw = input.trim();

    if (!raw) return null;

    const timeOnlyMatch = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (timeOnlyMatch) {
        const hours = Number(timeOnlyMatch[1]);
        const minutes = Number(timeOnlyMatch[2]);

        if (hours > 23 || minutes > 59) return null;

        const target = new Date(now);
        target.setHours(hours, minutes, 0, 0);

        if (target.getTime() <= now.getTime()) {
            target.setDate(target.getDate() + 1);
        }

        return target.toISOString();
    }

    const normalized = raw.replace(/\//g, '-').replace(' ', 'T');
    const parsed = new Date(normalized);

    if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
    }

    const naturalTime = parseNaturalScheduleTime(raw, now);
    if (naturalTime) {
        return naturalTime;
    }

    return null;
}

function parseScheduleSpec(input, now = new Date()) {
    const recurringSchedule = parseRecurringSchedule(input, now);
    if (recurringSchedule) {
        return {
            time: recurringSchedule.isoTime,
            recurrence: recurringSchedule.recurrence
        };
    }

    const normalizedTime = normalizeScheduleTime(input, now);
    if (!normalizedTime) {
        return null;
    }

    return {
        time: normalizedTime,
        recurrence: null
    };
}

function getNextRecurringTime(currentTime, recurrence, now = Date.now()) {
    const current = new Date(currentTime);

    if (Number.isNaN(current.getTime()) || !recurrence || typeof recurrence !== 'object') {
        return null;
    }

    const next = new Date(current);
    const intervalDays = recurrence.freq === 'weekly' ? 7 : recurrence.freq === 'daily' ? 1 : 0;

    if (!intervalDays) {
        return null;
    }

    while (next.getTime() <= now) {
        next.setDate(next.getDate() + intervalDays);
    }

    return next.toISOString();
}

function formatScheduleTime(isoString) {
    const date = new Date(isoString);

    if (Number.isNaN(date.getTime())) {
        return isoString;
    }

    return date.toLocaleString('zh-CN', { hour12: false });
}

function formatRecurrenceLabel(recurrence) {
    if (!recurrence || typeof recurrence !== 'object') {
        return '';
    }

    if (recurrence.freq === 'daily') {
        return '每天';
    }

    if (recurrence.freq === 'weekly' && Number.isInteger(recurrence.weekday)) {
        return WEEKDAY_LABELS[recurrence.weekday] ? `每${WEEKDAY_LABELS[recurrence.weekday]}` : '';
    }

    return '';
}

function formatScheduleDisplay(isoString, recurrence) {
    const displayTime = formatScheduleTime(isoString);
    const recurrenceLabel = formatRecurrenceLabel(recurrence);

    if (!recurrenceLabel) {
        return displayTime;
    }

    return `${recurrenceLabel}（下次：${displayTime}）`;
}

function normalizeScheduleQuery(query) {
    return String(query || '')
        .trim()
        .replace(/\s+/g, '')
        .replace(/[，。！？、,.!?：:“”"'‘’（）()\[\]【】]/g, '')
        .replace(/(提醒|日程|闹钟|安排|待办|那个|这个|一下|帮我|请|吧|哈|呀|啦)$/g, '')
        .trim();
}

function scoreScheduleMatch(query, item) {
    const normalizedQuery = normalizeScheduleQuery(query);
    if (!normalizedQuery) return 0;

    const haystacks = [
        normalizeScheduleQuery(item.text),
        normalizeScheduleQuery(item.originalTime),
        normalizeScheduleQuery(formatRecurrenceLabel(item.recurrence))
    ].filter(Boolean);

    let score = 0;
    haystacks.forEach((haystack) => {
        if (haystack === normalizedQuery) {
            score = Math.max(score, 120);
        } else if (haystack.includes(normalizedQuery) || normalizedQuery.includes(haystack)) {
            score = Math.max(score, 80);
        } else {
            const chars = [...new Set(normalizedQuery)];
            const matched = chars.filter((char) => haystack.includes(char)).length;
            score = Math.max(score, matched * 6);
        }
    });

    return score;
}

function getScheduleDisplayRecord(item) {
    return {
        ...item,
        displayTime: formatScheduleDisplay(item.time, item.recurrence)
    };
}

function listSchedules() {
    const now = Date.now();
    const data = loadJson(SCHEDULE_FILE, []);
    let changed = false;
    const nextData = [];
    const activeSchedules = [];

    data.forEach((item) => {
        const normalizedTime = normalizeScheduleTime(item.time);
        if (!normalizedTime) {
            changed = true;
            return;
        }

        if (item.time !== normalizedTime) {
            item.time = normalizedTime;
            changed = true;
        }

        const completedAt = new Date(item.time).getTime();
        const shouldRemoveCompletedItem =
            item.done &&
            Number.isFinite(completedAt) &&
            completedAt <= now - DONE_SCHEDULE_RETENTION_MS;

        if (shouldRemoveCompletedItem) {
            changed = true;
            return;
        }

        nextData.push(item);

        if (!item.done || item.recurrence) {
            activeSchedules.push(getScheduleDisplayRecord(item));
        }
    });

    activeSchedules.sort((left, right) => new Date(left.time) - new Date(right.time));

    if (changed) {
        saveJson(SCHEDULE_FILE, nextData);
    }

    return activeSchedules;
}

function findScheduleMatchIndex(data, query) {
    const normalizedQuery = normalizeScheduleQuery(query);
    const activeIndexes = data
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !item.done || item.recurrence);

    if (!activeIndexes.length) {
        return -1;
    }

    if (GENERIC_SCHEDULE_QUERY_VALUES.has(normalizedQuery)) {
        return activeIndexes[activeIndexes.length - 1].index;
    }

    const scored = activeIndexes
        .map(({ item, index }) => ({ index, score: scoreScheduleMatch(normalizedQuery, item) }))
        .filter((item) => item.score >= 10)
        .sort((a, b) => b.score - a.score);

    return scored.length ? scored[0].index : -1;
}

function addSchedule(text, time) {
    const data = loadJson(SCHEDULE_FILE, []);
    const scheduleSpec = parseScheduleSpec(time);

    if (!scheduleSpec) {
        throw new Error(`无法识别的日程时间: ${time}`);
    }

    data.push({
        text,
        time: scheduleSpec.time,
        originalTime: time,
        done: false,
        recurrence: scheduleSpec.recurrence
    });
    saveJson(SCHEDULE_FILE, data);

    return {
        isoTime: scheduleSpec.time,
        displayTime: formatScheduleDisplay(scheduleSpec.time, scheduleSpec.recurrence),
        recurrence: scheduleSpec.recurrence
    };
}

function removeSchedule(query) {
    const data = loadJson(SCHEDULE_FILE, []);
    const targetIndex = findScheduleMatchIndex(data, query);

    if (targetIndex < 0) {
        return null;
    }

    const [removedItem] = data.splice(targetIndex, 1);
    saveJson(SCHEDULE_FILE, data);
    return getScheduleDisplayRecord(removedItem);
}

function updateSchedule(query, nextTime) {
    const data = loadJson(SCHEDULE_FILE, []);
    const targetIndex = findScheduleMatchIndex(data, query);
    const scheduleSpec = parseScheduleSpec(nextTime);

    if (targetIndex < 0) {
        return null;
    }

    if (!scheduleSpec) {
        throw new Error(`无法识别的日程时间: ${nextTime}`);
    }

    const targetItem = data[targetIndex];
    data[targetIndex] = {
        ...targetItem,
        time: scheduleSpec.time,
        originalTime: nextTime,
        recurrence: scheduleSpec.recurrence,
        done: false
    };
    saveJson(SCHEDULE_FILE, data);

    return getScheduleDisplayRecord(data[targetIndex]);
}

function checkSchedule(callback, options = {}) {
    const intervalMs = Number.isFinite(options.intervalMs) && options.intervalMs > 0
        ? options.intervalMs
        : SCHEDULE_CHECK_INTERVAL_MS;

    return setInterval(() => {
        const now = Date.now();
        const data = loadJson(SCHEDULE_FILE, []);
        let changed = false;
        const nextData = [];

        data.forEach((item) => {
            const normalizedTime = normalizeScheduleTime(item.time);

            if (!normalizedTime) return;

            if (item.time !== normalizedTime) {
                item.time = normalizedTime;
                changed = true;
            }

            const isDue = new Date(item.time).getTime() <= now;

            if (item.recurrence && isDue) {
                callback(item.text);
                changed = true;

                const nextRecurringTime = getNextRecurringTime(item.time, item.recurrence, now);
                if (!nextRecurringTime) {
                    item.done = true;
                } else {
                    item.time = nextRecurringTime;
                    item.done = false;
                }
            } else if (!item.recurrence && !item.done && isDue) {
                callback(item.text);
                changed = true;
                item.done = true;
            }

            const completedAt = new Date(item.time).getTime();
            const shouldRemoveCompletedItem =
                item.done &&
                Number.isFinite(completedAt) &&
                completedAt <= now - DONE_SCHEDULE_RETENTION_MS;

            if (shouldRemoveCompletedItem) {
                changed = true;
                return;
            }

            nextData.push(item);
        });

        if (changed) {
            saveJson(SCHEDULE_FILE, nextData);
        }
    }, intervalMs);
}

module.exports = {
    addSchedule,
    checkSchedule,
    formatScheduleTime,
    getNextRecurringTime,
    listSchedules,
    normalizeScheduleTime,
    removeSchedule,
    updateSchedule
};
