const { localDay, scheduleOf } = require('./important-dates');

function hourNumber(value) {
    if (/^\d+$/.test(value)) return Number(value);
    const digits = '零一二三四五六七八九';
    const number = value.replace('两', '二');
    if (!number.includes('十')) return digits.indexOf(number);
    const [tens, ones] = number.split('十');
    return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
}

// 仅解释明确的提醒或记住指令。所有结果交给用户确认，不调用远程模型。
function parseReminder(text, now = new Date()) {
    const source = text.trim().normalize('NFKC');
    const command = /^(?:请|麻烦|拜托|帮我|你)?\s*记住:/.test(source);
    const asks = /提醒我|叫我|提醒一下/.test(source);
    if ((!command && !asks) || /(?:不用|取消|别|不要|无需)再?提醒|[?？]$/.test(source)) return null;
    const datePattern = /(?:(\d{4})[年.\/-])?(\d{1,2})[月.\/-](\d{1,2})[日号]?|今天|明天|后天|(?:下周|本周|周|星期)[一二三四五六日天]/g;
    const days = [...source.matchAll(datePattern)];
    if (!asks && !days.length) return null;
    const clocks = [...source.matchAll(/(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上)?\s*(\d{1,2}|[零一二三四五六七八九十两]{1,3})(?:[:](\d{1,2})|[点时](半|\d{1,2}分?)?)/g)];
    if (days.length > 1 || clocks.length > 1 || /每天|每周|每月|提前|大后天|下下周/.test(source)) {
        return { error: '一次只能安排一个日期和时间。请分开告诉我，或在管理记忆里设置每年重复。' };
    }
    if (!days.length && !clocks.length) return { error:'请告诉我哪天、几点和什么事，例如「明天上午九点提醒我开会」。' };
    const day = days[0], clock = clocks[0];
    const when = new Date(now);
    const annual = source.includes('每年');
    if (day?.[2]) {
        const year = Number(day[1] || now.getFullYear());
        const month = Number(day[2]), date = Number(day[3]);
        when.setFullYear(year, month-1, date);
        if (when.getMonth() !== month-1 || when.getDate() !== date) return { error:'日期无效，请核对年月日。' };
        if (!day[1] && localDay(when) < localDay(now)) when.setFullYear(year+1);
    } else if (day) {
        let offset = ['今天','明天','后天'].indexOf(day[0]);
        if (offset === -1) {
            const target = '一二三四五六日'.indexOf(day[0].slice(-1).replace('天','日'));
            offset = target - ((now.getDay()+6)%7);
            if (day[0].startsWith('下周') || (offset < 0 && !day[0].startsWith('本周'))) offset += 7;
        }
        when.setDate(when.getDate()+offset);
    }
    let hour = 9, minute = 0;
    if (clock) {
        hour = hourNumber(clock[2]);
        minute = clock[4] === '半' ? 30 : parseInt(clock[3] || clock[4] || '0',10);
        if (['下午','晚上','傍晚'].includes(clock[1]) && hour < 12) hour += 12;
        if (clock[1] === '中午' && hour < 6) hour += 12;
        if (clock[1] === '凌晨' && hour === 12) hour = 0;
        if (hour < 0 || hour > 23 || minute > 59) return {error:'时间无效，请用 24 小时制，例如 14:30。'};
    }
    when.setHours(hour,minute,0,0);
    if (when.getTime() + 60000 <= now.getTime()) {
        if (annual) when.setFullYear(now.getFullYear() + (when.getMonth() < now.getMonth() || (when.getMonth() === now.getMonth() && when.getDate() <= now.getDate()) ? 1 : 0));
        else return { error:'这个时间已过，请指定一个未来时间，例如「明天 09:00 提醒我开会」。' };
    }
    const content = source.replace(/^(?:请|麻烦|拜托|帮我|你)?\s*记住:/,'')
        .replace(day?.[0] || '', '').replace(clock?.[0] || '', '')
        .replace(/每年|(?:请|帮我|麻烦)?(?:提醒我|叫我|提醒一下)/g,'').replace(/^[,:\s]+|[。!\s,]+$/g,'');
    if (!content) return {error:'还缺一件事，请告诉我要提醒你做什么。'};
    return { content, ...scheduleOf({ date:localDay(when), time:when.toTimeString().slice(0,5), annual }) };
}
module.exports = { parseReminder };
