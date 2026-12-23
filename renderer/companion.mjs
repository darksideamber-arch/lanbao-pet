// 只保留本次运行的时间和事件计数，沿用闲聊时间表，不读取窗口或聊天内容。
const minute = 60000;
export function createCompanion(started = Date.now()) {
    let activeSince = started, lastOffer = -Infinity, longFinish = 0, away = false;
    let failures = [], waiting = false, lastTalk = false;
    const seen = new Map();
    function presence(value, now = Date.now()) {
        if (value !== 'active') away = true;
        else if (away) { activeSince = now; away = false; }
    }
    function observe(event, now = Date.now()) {
        const job = event?.job;
        if (!job || job.id === 'lanbao-demo' || away) return;
        if (event.kind === 'error') failures = [...failures.filter(t => now-t < 20*minute), now].slice(-3);
        if (event.kind === 'done') {
            failures = [];
            if (job.durationMs >= 30*minute) longFinish = now;
        }
    }
    function next({now = Date.now(), hour = new Date(now).getHours(), chef = false, custom = '', quiet = false} = {}) {
        if (quiet || away || waiting) return '';
        const candidates = [
            ['errors',failures.length >= 2 && now - failures.at(-1) < 20*minute,
                '刚才接连出了几次错。要不要先歇一会儿，再回来看看？','这锅有点难炖。先喝口热汤，回头一起想办法。'],
            ['finish',longFinish && now - longFinish < 25*minute,
                '刚才那件跑了好久的任务终于结束了。要不要起来伸个懒腰？','这道慢炖菜总算出锅啦。起来尝一口？'],
            ['late',hour >= 23 || hour < 5,'夜深啦。还有没做完的事，记下来留给明天也行。','厨房准备熄灯啦。给你留了盏小灯，忙完就去睡吧。'],
            ['rest',now-activeSince >= 90*minute,'我们坐了好一阵了。一起看看窗外，让眼睛歇一会儿？','我去窗边晾面包。一起走两步吧？'],
            ['meal',hour === 12 || hour === 18,'到饭点啦。今天想吃点什么？','围裙系好了！今天想吃烤鱼，还是热汤面？'],
            ['morning',hour >= 7 && hour < 10,'早呀。今天最想先做完哪件小事？','早呀，刚烤好的面包分你一半。']
        ];
        if (now - lastOffer >= 35*minute) {
            for (const [key,match,normal,aimir] of candidates) {
                const cooldown = key === 'rest' ? 90 : key === 'errors' || key === 'finish' ? 60 : 300;
                if (!match || now - (seen.get(key) ?? -Infinity) < cooldown*minute) continue;
                seen.set(key, now);
                lastOffer = now;
                lastTalk = false;
                if (key === 'errors') failures = [];
                if (key === 'finish') longFinish = 0;
                return chef ? aimir : normal;
            }
        }
        lastTalk = !!custom && !lastTalk;
        return lastTalk ? custom : '';
    }
    return {presence,observe,next, status(snapshot) {waiting = snapshot?.jobs?.some(j=>j.state === 'waiting');}, get waiting(){return waiting;}};
}
export const companion = createCompanion();
