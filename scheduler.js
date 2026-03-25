const { loadJson, saveJson } = require('./storage');
const SCHEDULE_FILE = 'schedule.json';
const SCHEDULE_CHECK_INTERVAL_MS = 10000;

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

    if (Number.isNaN(parsed.getTime())) {
        return null;
    }

    return parsed.toISOString();
}

function formatScheduleTime(isoString) {
    const date = new Date(isoString);

    if (Number.isNaN(date.getTime())) {
        return isoString;
    }

    return date.toLocaleString('zh-CN', { hour12: false });
}

function addSchedule(text, time) {
    const data = loadJson(SCHEDULE_FILE, []);
    const normalizedTime = normalizeScheduleTime(time);

    if (!normalizedTime) {
        throw new Error(`无法识别的日程时间: ${time}`);
    }

    data.push({ text, time: normalizedTime, originalTime: time, done: false });
    saveJson(SCHEDULE_FILE, data);

    return {
        isoTime: normalizedTime,
        displayTime: formatScheduleTime(normalizedTime)
    };
}

function checkSchedule(callback) {
    setInterval(() => {
        const now = Date.now();
        const data = loadJson(SCHEDULE_FILE, []);
        let changed = false;

        data.forEach((item) => {
            const normalizedTime = normalizeScheduleTime(item.time);

            if (!normalizedTime) return;

            if (item.time !== normalizedTime) {
                item.time = normalizedTime;
                changed = true;
            }

            if (!item.done && new Date(item.time).getTime() <= now) {
                item.done = true;
                changed = true;
                callback(item.text);
            }
        });

        if (changed) {
            saveJson(SCHEDULE_FILE, data);
        }
    }, SCHEDULE_CHECK_INTERVAL_MS);
}

module.exports = { addSchedule, checkSchedule, normalizeScheduleTime, formatScheduleTime };
