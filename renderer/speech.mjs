// 日期关怀由主进程持久化。短时提醒只保留每类最新的一条，避免离开很久后集中补报。
export function createSpeechSchedule(random = Math.random) {
    const reminders = new Map();
    const minutes = { rare:[30,60], normal:[10,20], often:[3,5] };
    let frequency, nextTalk;
    function schedule(value, now = Date.now()) {
        frequency = value;
        const [low, high] = minutes[value] || minutes.normal;
        nextTalk = value === 'off' ? Infinity : now + (low + random() * (high - low)) * 60000;
    }
    return {
        configure(value, now) {
            if (frequency !== value) schedule(value, now);
        },
        queue(kind, text, now = Date.now()) {
            reminders.set(kind, { kind, text, expires: now + 300000 });
        },
        take(now = Date.now()) {
            for (const [kind, item] of reminders) {
                if (now >= item.expires) reminders.delete(kind);
            }
            const item = reminders.get('water') || reminders.get('sit') || reminders.get('office');
            if (item) {
                reminders.delete(item.kind);
                return item;
            }
            if (now >= nextTalk) {
                schedule(frequency, now);
                return { kind: 'talk' };
            }
            return null;
        }
    };
}

export const speech = createSpeechSchedule();
