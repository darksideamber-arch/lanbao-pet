// AI 干活状态联动的文案规则：纯函数，不碰 DOM，可以直接在 Node 测试里 import。
// 主进程送来的干活状态（形状见 work-status.js 的 snapshot）在这里变成工作牌上的文字和蓝宝说的台词。
//
// 一份状态里的“活”长这样：
//   { source: 'Codex', id: '会话编号', state: 'working | waiting | done | error', task: '一句话任务', detail: '补充说明',
//     startedAt, updatedAt, finishedAt }

// 五种状态/巡检播报：开工、等人确认、干完、出错、久跑关怀
export const WORK_KINDS = Object.freeze(['start', 'waiting', 'done', 'error', 'long']);
// 能说的台词种类：五种播报，加上“你轻点蓝宝问进度”（tap）、“你回到电脑前时的补报”（back）和“点击查看但当前空闲”（idle）
export const WORK_LINE_KINDS = Object.freeze([...WORK_KINDS, 'tap', 'back', 'idle']);

// 工作牌上的图标和状态词
const BADGE_WORDS = Object.freeze({
    working: Object.freeze({ icon: '⏳', status: '干活中' }),
    waiting: Object.freeze({ icon: '🙋', status: '等你确认' }),
    done: Object.freeze({ icon: '✅', status: '干完了' }),
    error: Object.freeze({ icon: '⚠️', status: '出错了' })
});

// 轻点、补报时描述一件活的说法
const STATUS_WORDS = Object.freeze({
    working: '正在干活',
    waiting: '在等你确认',
    done: '把活干完了',
    error: '出了点错'
});

// 状态 → 对应的播报种类
const KIND_FOR_STATE = Object.freeze({ working: 'start', waiting: 'waiting', done: 'done', error: 'error' });

// 每种话在气泡里停留多久（毫秒）。等人确认和出错最要紧，多说一会儿
export const WORK_BUBBLE_MS = Object.freeze({
    start: 4000,
    waiting: 6000,
    done: 5000,
    error: 6000,
    long: 5500,
    tap: 5000,
    back: 5000,
    idle: 3500
});

// 干完 / 出错的结果在头顶的工作牌上留多久。比主进程保留结果的时间短：
// 晚回来的人由“补报”负责告诉，工作牌只负责让人扫一眼就知道刚刚发生了什么
// 活干完之后工作牌还留一会儿，让人别错过结果；原来是 2 分钟，常常一转头就没了
export const WORK_RESULT_SHOW_MS = 5 * 60 * 1000;

// 顶部最多摆几个平台芯片，超出折算成 +N
const MAX_BADGE_AGENTS = 3;

// 工作牌上最多显示多少字，其余交给样式里的省略号
const BADGE_TEXT_LIMIT = 60;

// 按字符（不是按 UTF-16 编码单元）截断，不会切坏 emoji
function truncate(text, limit) {
    const characters = [...String(text ?? '').replace(/\s+/g, ' ').trim()];
    if (characters.length <= limit) return characters.join('');

    return `${characters.slice(0, Math.max(1, limit - 1)).join('')}…`;
}

function jobsOf(snapshot) {
    return Array.isArray(snapshot?.jobs) ? snapshot.jobs.filter(Boolean) : [];
}

function isActive(job) {
    return job.state === 'working' || job.state === 'waiting';
}

function latestBy(jobs, field) {
    return jobs.reduce((best, job) => (!best || job[field] > best[field] ? job : best), null);
}

// 还在进行的活（正在干活、等人确认）
export function activeWorkJobs(snapshot) {
    return jobsOf(snapshot).filter(isActive);
}

// 已经结束的活（干完、出错）
export function finishedWorkJobs(snapshot) {
    return jobsOf(snapshot).filter((job) => job.state === 'done' || job.state === 'error');
}

// 最值得先说的那件活：有人等着确认就先说它，否则说最近有动静的那件
export function leadWorkJob(snapshot) {
    const active = activeWorkJobs(snapshot);
    if (active.length === 0) return null;

    const waiting = active.filter((job) => job.state === 'waiting');
    return latestBy(waiting.length > 0 ? waiting : active, 'updatedAt');
}

// 最近结束的那件活
export function latestWorkResult(snapshot) {
    return latestBy(finishedWorkJobs(snapshot), 'finishedAt');
}

// 播报可能因输入、勿扰等原因晚到。只允许当时那条完成记录发声，不能借另一轮的结果补报。
export function isCurrentCompletion(snapshot, job) {
    if (job?.state !== 'done') return false;
    const result = latestWorkResult(snapshot);
    return result?.state === 'done' && result.key === job.key && result.finishedAt === job.finishedAt
        && !(job.source === 'Codex' && activeWorkJobs(snapshot).some(active => active.source === job.source));
}

// 某种播报说的是哪件活：干完 / 出错说最近结束的那件，其余说最要紧的正在进行的那件
export function workJobForKind(snapshot, kind) {
    if (kind === 'done' || kind === 'error') {
        const matching = finishedWorkJobs(snapshot).filter((job) => job.state === kind);
        return latestBy(matching, 'finishedAt') || latestWorkResult(snapshot);
    }
    return leadWorkJob(snapshot) || latestWorkResult(snapshot);
}

// 几个来源的名字合成一个说法：“Codex”“Codex 和 WorkBuddy”“Codex 等 3 个工具”
export function describeTools(names) {
    const unique = [...new Set((Array.isArray(names) ? names : [])
        .map((name) => truncate(name, 24))
        .filter(Boolean))];

    if (unique.length === 0) return 'AI';
    if (unique.length === 1) return unique[0];
    if (unique.length === 2) return `${unique[0]} 和 ${unique[1]}`;
    return `${unique[0]} 等 ${unique.length} 个工具`;
}

// 做了多久。已经结束的活、不知道什么时候开始的活，都不提时长
function elapsedWords(job, now) {
    if (!isActive(job) || !Number.isFinite(job.startedAt)) return '';

    const minutes = Math.floor((now - job.startedAt) / 60000);
    if (minutes < 1) return '，刚开始';
    if (minutes < 60) return `，已经 ${minutes} 分钟`;
    return `，已经 ${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}`;
}

// 一件活现在的状况，写成 “ 正在干活，已经 3 分钟”。前面留一个空格，接在工具名后面。
// 这里选出来的活一定处在四种状态之一（上面两个函数只认这四种），所以一定有对应的说法
export function describeWorkStatus(snapshot, now = Date.now()) {
    const job = leadWorkJob(snapshot) || latestWorkResult(snapshot);
    if (!job) return '';

    return ` ${STATUS_WORDS[job.state]}${elapsedWords(job, now)}`;
}

/**
 * 点过 ×「暂时收起」之后，还要不要显示工作牌：
 * 只有出现了一个当时不存在的新任务时才重新出现；原来那批活干完了也不弹。
 * snoozedKeys 为 null 表示没收起过。
 */
export function shouldShowSnoozedBadge(snoozedKeys, snapshot) {
    if (!snoozedKeys || snoozedKeys.size === 0) return true;

    const active = activeWorkJobs(snapshot);
    if (active.length === 0) return false;

    return active.some((job) => !snoozedKeys.has(job.key));
}

// 工作牌还能显示多久（毫秒）。还有活在干时一直显示、不需要收起，返回 null；不该显示时也返回 null
export function workBadgeTtl(snapshot, now = Date.now()) {
    if (activeWorkJobs(snapshot).length > 0) return null;

    const result = latestWorkResult(snapshot);
    if (!result || !Number.isFinite(result.finishedAt)) return null;
    return result.finishedAt + WORK_RESULT_SHOW_MS - now;
}

// 工作牌上的简短耗时标签：“<1m”“3m”“1h 5m”；已结束或未知开始时间返回空字符串
// 把秒数写成人看的样子：
//   <1 分钟 → "12s"；<5 分钟 → "3m12s"（短任务的秒数变化有反馈感）；
//   <1 小时 → "6m"；再长 → "1h 5m"
function formatDuration(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const totalMinutes = Math.floor(seconds / 60);

    if (seconds < 1) return '刚刚';
    if (totalMinutes < 1) return `${seconds}s`;
    if (totalMinutes < 5) return `${totalMinutes}m${String(seconds % 60).padStart(2, '0')}s`;
    if (totalMinutes < 60) return `${totalMinutes}m`;

    const hours = Math.floor(totalMinutes / 60);
    const rest = totalMinutes % 60;
    return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

// 距上一次有动静多久：比「总共跑了多久」更能说明是还在动还是卡住了
export function formatShortElapsed(job, now = Date.now()) {
    if (!job || !isActive(job)) return '';

    const since = Number.isFinite(job.updatedAt) ? job.updatedAt : job.startedAt;
    if (!Number.isFinite(since)) return '';

    // 时钟对不上（比如上报里带了很奇怪的时间）时宁可不显示时长，也不要显示 NaNh
    const quietMs = now - since;
    if (!Number.isFinite(quietMs)) return '';

    const seconds = Math.max(0, Math.floor(quietMs / 1000));
    if (seconds < 1) return '刚刚';
    if (seconds < 60) return `${seconds}s 前`;
    if (seconds < 60 * 60) return `${Math.floor(seconds / 60)}m 前`;
    return `${Math.floor(seconds / 3600)}h 前`;
}

// 多久没动静就算卡住了（用警告色提醒）
export const QUIET_WARN_MS = 3 * 60 * 1000;

// 已经结束的活：显示「用时 3m12s」，比空着更有信息量
export function formatDoneDuration(job) {
    if (!job || !Number.isFinite(job.startedAt) || !Number.isFinite(job.finishedAt)) return '';

    const seconds = (job.finishedAt - job.startedAt) / 1000;
    if (!Number.isFinite(seconds) || seconds < 1) return '';

    return `用时 ${formatDuration(seconds)}`;
}

// 工作牌上显示的内容；没有活（也没有刚结束的活）时返回 null
export function workBadgeModel(snapshot, now = Date.now()) {
    const lead = leadWorkJob(snapshot);
    if (lead) {
        return {
            state: lead.state,
            icon: BADGE_WORDS[lead.state].icon,
            title: describeTools(activeWorkJobs(snapshot).map((job) => job.source)),
            status: BADGE_WORDS[lead.state].status,
            elapsed: formatShortElapsed(lead, now),
            // 正在干活时说它在做哪件事；等人确认时说它具体在等什么
            detail: truncate(lead.state === 'waiting' ? (lead.detail || lead.task) : (lead.task || lead.detail), BADGE_TEXT_LIMIT)
        };
    }

    const ttl = workBadgeTtl(snapshot, now);
    const result = ttl !== null && ttl > 0 ? latestWorkResult(snapshot) : null;
    if (!result) return null;

    return {
        state: result.state,
        icon: BADGE_WORDS[result.state].icon,
        title: truncate(result.source, BADGE_TEXT_LIMIT),
        status: BADGE_WORDS[result.state].status,
        elapsed: formatDoneDuration(result),
        // 干完了说它做的是哪件事；出错了说出的是什么错
        detail: truncate(result.state === 'error' ? (result.detail || result.task) : (result.task || result.detail), BADGE_TEXT_LIMIT)
    };
}

// 每个平台在电脑上用的那枚图标（从各自的应用包里取出来放在 assets/agents/），
// 比 emoji 好认：一眼就知道是哪个 agent 在跑。
const SOURCE_LOGOS = Object.freeze({
    'DeepSeek Harness': 'assets/agents/deepseek-harness.png',
    Codex: 'assets/agents/codex.png',
    WorkBuddy: 'assets/agents/workbuddy.png'
});
// 没有自带图标的工具（比如终端里的 Claude Code）退回一个中性的字形
const FALLBACK_SOURCE_ICON = '🤖';

export function sourceLogo(source) {
    return SOURCE_LOGOS[String(source || '').trim()] || '';
}

export function sourceIcon(source) {
    return sourceLogo(source) ? '' : FALLBACK_SOURCE_ICON;
}

// 状态灯：绿灯在干活，红灯是遇到问题停了下来（等人确认 / 出错），不亮表示这会儿没它的活
export function lampOf(state) {
    if (state === 'working') return 'on';
    if (state === 'waiting' || state === 'error') return 'alert';
    return 'off';
}

const LAMP_ORDER = Object.freeze({ alert: 2, on: 1, off: 0 });

// 顶部那排平台图标 + 状态灯：每个来源一个，同源多条时取最要紧的那条
export function workBadgeAgents(snapshot, now = Date.now()) {
    const bySource = new Map();

    // 只有还在干活的才上顶部：干完 / 出错的已经不在工作了，不该继续占平台位
    activeWorkJobs(snapshot).forEach((job) => {
        const source = truncate(job.source, 24) || 'AI';
        const previous = bySource.get(source);
        // 等人确认 > 正在干活：同一个平台同时有多条时露最要紧的那条
        const rank = (item) => (item.state === 'waiting' ? 2 : 1);
        if (!previous || rank(job) > rank(previous)) bySource.set(source, job);
    });

    const all = [...bySource.entries()]
        .map(([source, job]) => ({
            source,
            logo: sourceLogo(source),
            icon: sourceIcon(source),
            state: job.state,
            lamp: lampOf(job.state)
        }))
        .sort((left, right) => (LAMP_ORDER[right.lamp] - LAMP_ORDER[left.lamp]) || left.source.localeCompare(right.source));

    // 顶部只露 3 个平台，其余折算成 +N：芯片放大后 4 个就挤不下了
    if (all.length <= MAX_BADGE_AGENTS) return all;

    const shown = all.slice(0, MAX_BADGE_AGENTS);
    const hidden = all.slice(MAX_BADGE_AGENTS);
    shown.push({
        source: `+${hidden.length}`,
        overflow: hidden.length,
        // 折叠芯片用最要紧的那条灯色，一眼知道剩下的里面有没有要看的
        lamp: hidden.some((agent) => agent.lamp === 'alert') ? 'alert' : (hidden.some((agent) => agent.lamp === 'on') ? 'on' : 'off'),
        hiddenNames: hidden.map((agent) => agent.source)
    });
    return shown;
}

// 多任务分栏：同时有 2 个及以上活跃任务时，给每个平台一栏；单任务或无任务返回空数组
export function workBadgeJobList(snapshot, now = Date.now()) {
    const active = activeWorkJobs(snapshot);
    if (active.length < 2) return [];

    // 一个平台一栏：同一个平台的多个会话合并成一条，露最要紧的那条
    const bySource = new Map();
    active.forEach((job) => {
        const source = truncate(job.source, 24) || 'AI';
        const previous = bySource.get(source);
        const weight = (item) => (item.state === 'waiting' ? 2 : 1);
        if (!previous
            || weight(job) > weight(previous)
            || (weight(job) === weight(previous) && (job.updatedAt || 0) > (previous.updatedAt || 0))) {
            bySource.set(source, job);
        }
    });

    // 等人确认的排最前面（最需要看一眼），其余按最近有动静排，列表顺序才不会来回跳
    const ordered = [...bySource.values()].sort((left, right) => {
        const leftWaiting = left.state === 'waiting' ? 0 : 1;
        const rightWaiting = right.state === 'waiting' ? 0 : 1;
        if (leftWaiting !== rightWaiting) return leftWaiting - rightWaiting;
        return (right.updatedAt || 0) - (left.updatedAt || 0);
    });

    // 双保险：只剩已结束的栏不该占位（active 已经筛过，这里防上报乱序）
    return ordered.filter((job) => isActive(job)).map((job) => ({
        state: job.state,
        icon: BADGE_WORDS[job.state].icon,
        platformLogo: sourceLogo(job.source),
        platformIcon: sourceIcon(job.source),
        source: truncate(job.source, 24) || 'AI',
        status: BADGE_WORDS[job.state].status,
        elapsed: formatShortElapsed(job, now),
        // 行里主推「在做什么」：等人确认时说在等什么，干活时说任务名
        summary: truncate(job.state === 'waiting' ? (job.detail || job.task) : (job.task || job.detail), 36),
        // 等你确认的行可以点：一键切到对应工具窗口
        waiting: job.state === 'waiting',
        // 等超过 30 秒就轻微脉动，提醒别再拖了
        urgent: job.state === 'waiting' && (now - (job.updatedAt || now)) >= 30 * 1000,
        // 干活中但很久没上报，可能是卡死了
        stale: job.state === 'working' && (now - (job.updatedAt || now)) >= QUIET_WARN_MS,
        detail: truncate(job.state === 'waiting' ? (job.detail || job.task) : (job.task || job.detail), 40)
    }));
}

/**
 * 现在能不能为干活状态开口说话。
 * 下面任何一种情况都先不说，等有空了再补：人不在电脑前、开了勿扰、蓝宝自己在忙
 * （想事情、回复还没显示完、吃饭、正在变身、被拖着）、你正在给蓝宝打字、气泡里还显示着别的话。
 */
export function canAnnounceWork(view) {
    return Boolean(view)
        && view.presence === 'active'
        && !view.doNotDisturb
        && !view.isSleeping
        && !view.isThinking
        && !view.isTyping
        && !view.isEating
        && !view.isTransforming
        && !view.isDragging
        && !view.isInputFocused
        && !view.bubbleBusy;
}

/**
 * 攒下来的播报里，下一句该说哪一种，以及说完之后哪些种类算“已经说过”（drop）。
 * 攒下的每一种都要在状态里还找得到对应的活才说；找不到（比如那一轮被手动打断、或者活早就结束了）
 * 就跳过它，全都说不上时返回 null。所以什么都没攒下时，这里永远返回 null。
 * 先后顺序：出过错 > 还有活在等人确认 > 干完了 > 还有活在干活。
 * “开工”只在还有活处在“正在干活”时才说：那件活已经进入“等人确认”或已经结束的话，开工就成了旧闻。
 * returned 为 true（你刚回到电脑前）时，先说一句“你不在的时候……”；这句话说的就是这次选中的那件活，
 * 所以它和这件活原本的播报都算说过。
 */
export function nextWorkAnnouncement(pending, snapshot, { returned = false } = {}) {
    const kinds = pending instanceof Set ? [...pending] : (Array.isArray(pending) ? pending : []);
    const result = latestWorkResult(snapshot);
    const active = activeWorkJobs(snapshot);

    let kind = null;
    if (kinds.includes('error') && result?.state === 'error') kind = 'error';
    else if (kinds.includes('waiting') && active.some((job) => job.state === 'waiting')) kind = 'waiting';
    else if (kinds.includes('done') && isCurrentCompletion(snapshot, result)) kind = 'done';
    else if (kinds.includes('long') && active.some((job) => job.state === 'working')) kind = 'long';
    else if (kinds.includes('start') && active.some((job) => job.state === 'working')) kind = 'start';
    if (!kind) return null;

    const spoken = new Set(returned ? ['back', kind] : [kind]);
    const lead = workJobForKind(snapshot, kind);
    if (lead) spoken.add(KIND_FOR_STATE[lead.state]);

    return { kind: returned ? 'back' : kind, drop: [...spoken] };
}

function fillWorkTemplate(template, kind, snapshot, now) {
    const job = workJobForKind(snapshot, kind) || {};
    const active = activeWorkJobs(snapshot);
    // {tools} 说的是「这次播报涉及的工具」：
    //   干完 / 出错 → 刚结束的那件活的来源（别的工具还在干也不能张冠李戴）
    //   其余 → 此刻还在干活的工具
    const isResult = kind === 'done' || kind === 'error';
    const names = isResult
        ? (job.source ? [job.source] : [])
        : (active.length > 0 ? active.map((entry) => entry.source) : (job.source ? [job.source] : []));

    return template
        .replaceAll('{tools}', describeTools(names))
        .replaceAll('{source}', truncate(job.source, 24) || 'AI')
        .replaceAll('{status}', describeWorkStatus(snapshot, now))
        .replaceAll('{task}', truncate(job.task, 30))
        .replaceAll('{detail}', truncate(job.detail, 40));
}

/**
 * 蓝宝为干活状态说的一句话。台词在 forms.mjs 各形态的 lines.work 里，可以带这些占位符：
 *   {tools}  正在干活的工具名        {source} 这句话说的那件活的来源
 *   {status} 那件活的状况和时长      {task}   任务名      {detail} 补充说明
 * kind 取 start / waiting / done / error / tap / back 之一。
 */
export function buildWorkLine(form, kind, snapshot, { now = Date.now(), random = Math.random } = {}) {
    const pool = form?.lines?.work?.[kind];
    if (!Array.isArray(pool) || pool.length === 0) return '';

    const template = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
    return fillWorkTemplate(template, kind, snapshot, now);
}
