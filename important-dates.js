// 只接受用户明确指定的本地日历日期，不推测聊天中的相对时间。
function localDay(now) {
    return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
}

function scheduleOf(value = {}) {
    const date = String(value.date || '');
    if (!date) return { date: '', time: '', annual: false };
    const time = String(value.time || '09:00');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || localDay(new Date(date+'T12:00')) !== date ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('请检查日期和时间');
    return { date, time, annual: value.annual === true };
}

function dueToday(item, now = new Date()) {
    const today = localDay(now);
    if (!item.date || item.date > today || item.lastShown === today) return false;
    const matches = item.annual ? item.date.slice(5) === today.slice(5) : item.date === today;
    return matches && item.time <= now.toTimeString().slice(0,5);
}

// 面板保留最近一期未处理事项。跨闰年时寻找上一次真实存在的日期。
function pendingDay(item, now = new Date()) {
    if (!item.date) return '';
    const today = localDay(now);
    const year = now.getFullYear();
    for (let y = year; y >= year - 8; y--) {
        const day = item.annual ? y + item.date.slice(4) : item.date;
        if (day < item.date) break;
        if (day <= today && (day !== today || item.time <= now.toTimeString().slice(0,5)) &&
            localDay(new Date(day+'T12:00')) === day) return item.completedOn === day ? '' : day;
        if (!item.annual) break;
    }
    return '';
}

function careOccurrence(item, now = new Date()) {
    const day = pendingDay(item, now);
    if (!day) return null;
    const earliest = new Date(now);
    earliest.setDate(now.getDate() - 7);
    if (item.lastShown === day) {
        if (item.retryAt) return item.retryAt <= now.getTime() ? day : null;
        if (!item.snoozeUntil) return day >= localDay(earliest) ? day : null;
        if (item.snoozeUntil > now.getTime()) return null;
        // 第七天临近午夜点了稍后，仍应兑现这次明确安排的提醒。
        if (now.getTime() - item.snoozeUntil <= 86400000) return day;
    }
    return day >= localDay(earliest) ? day : null;
}

module.exports = { scheduleOf, dueToday, localDay, pendingDay, careOccurrence };
