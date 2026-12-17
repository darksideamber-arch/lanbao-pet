// AI 干活状态联动的规则：纯函数，不碰 Electron 和网络，可以直接在 Node 测试里 require。
//
// 方向是“外部事件 → 桌宠”，和之前删掉的“桌宠调工具”正好相反：
// 别的 AI 工具（Codex、Claude Code、WorkBuddy 的 hook，或任何能发 HTTP 请求的脚本）
// 把“开始干活 / 等人确认 / 干完了 / 出错了”报给蓝宝，蓝宝据此表演。蓝宝只收不发，不会反过来调用任何工具。
//
// 一件活（下面叫 job）由“来源 + 编号”区分，比如 WorkBuddy 的两个会话、Codex 的一个线程，互不干扰。

const WORK_STATES = Object.freeze(['working', 'waiting', 'done', 'error']);
const IDLE_STATE = 'idle';
const CLEAR_STATE = 'clear';
// 汇总后可能处于的状态：没有活时是 idle，否则是下面四种之一
const AGGREGATE_STATES = Object.freeze([IDLE_STATE, ...WORK_STATES]);

// 发事件时自报的名字 → 界面上显示的名字。没登记过的来源按原文显示
const TOOL_LABELS = Object.freeze({
    'deepseek-harness': 'DeepSeek Harness',
    'claude-code': 'Claude Code',
    workbuddy: 'WorkBuddy',
    codex: 'Codex'
});

// 本机接收器默认监听的端口；被别的程序占用时会自动换一个空闲端口
const DEFAULT_STATUS_PORT = 47931;

// 访问令牌只允许这些字符：转发脚本是 POSIX sh 写的，读不了带引号、反斜杠或中文的值
const TOKEN_PATTERN = /^[A-Za-z0-9._~-]+$/;

function normalizeStatusPort(value, fallback = DEFAULT_STATUS_PORT) {
    if (value === undefined || value === null || String(value).trim() === '') return fallback;

    const parsed = Number(value);
    // 0 表示每次启动随机挑一个空闲端口
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : fallback;
}

// 不合法的令牌当作没配（而不是带着一个脚本读不出来的值启动）
function normalizeStatusToken(value) {
    const text = String(value ?? '').trim();
    return TOKEN_PATTERN.test(text) ? text : '';
}

const MAX_SOURCE_LENGTH = 24;
const MAX_ID_LENGTH = 64;
const MAX_TASK_LENGTH = 80;
const MAX_DETAIL_LENGTH = 160;
// 一次请求体最多这么大，超了直接拒收
const MAX_BODY_BYTES = 16 * 1024;
// 同时记着这么多件活就够了，超出的丢掉最久没动静的那一件
const MAX_ACTIVE_JOBS = 16;
// 干着干着没了动静：这么久没有任何新事件，就当这件活已经结束（工具崩了、没发收尾事件）
// 一件活多久没有新动静就当作已经结束。给足 30 分钟：长构建、长训练、模型长时间思考期间
// 可能一个 hook 都不发，10 分钟太容易把还在跑的任务误清掉，工作牌就凭空消失了。
const STALE_AFTER_MS = 30 * 60 * 1000;
// 干完 / 出错的结果在状态里保留多久，供晚回来的人看到
const RESULT_TTL_MS = 10 * 60 * 1000;
// 同一件活反复“等确认”时，多久内不重复提醒
const WAITING_REMIND_INTERVAL_MS = 30 * 1000;
// 几秒就干完的短活不值得庆祝：只有开了头、并且干了这么久以上的活才播报“干完了”
const QUICK_JOB_MS = 15 * 1000;
// Stop 之后其他 hook 仍可能要求 Codex 继续。短暂保留工作牌，期间有新活动就撤销完成。
const CODEX_STOP_GRACE_MS = 3000;
// 单个任务连续跑这么久还在 working，提醒主人瞄一眼是不是卡住了（每件活最多提醒一次）
const LONG_JOB_REMIND_MS = 5 * 60 * 1000;

// 汇总状态时谁的优先级高：等确认 > 正在干活 > 出错 > 干完（同类里取最近有动静的）
const STATE_RANK = Object.freeze({ waiting: 0, working: 1, error: 2, done: 3 });

function isActiveState(state) {
    return state === 'working' || state === 'waiting';
}

function isWorkState(state) {
    return WORK_STATES.includes(state);
}

function truncate(text, maxLength) {
    if (text.length <= maxLength) return text;

    let head = text.slice(0, Math.max(1, maxLength - 1));
    // 别把一个 emoji（两个字符）从中间切开
    const lastCode = head.charCodeAt(head.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) head = head.slice(0, -1);
    return `${head}…`;
}

// 给人看的短文本：压成一行、去掉首尾空白、超长时截断
function cleanText(value, maxLength) {
    return truncate(String(value ?? '').replace(/\s+/g, ' ').trim(), maxLength);
}

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeSource(value) {
    // 统一成小写，单词之间用连字符：“Claude Code”和“claude-code”是同一个来源
    const key = cleanText(value, MAX_SOURCE_LENGTH)
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9._-]/g, '');
    // 名字里一个可用字符都没有（比如纯中文）：保留原文当标识，界面上也按原文显示
    if (!key) {
        const raw = cleanText(value, MAX_SOURCE_LENGTH);
        return raw ? { key: raw.toLowerCase(), label: raw } : { key: 'other', label: 'AI' };
    }

    return { key, label: TOOL_LABELS[key] || key };
}

function jobKey(source, id) {
    return `${source.key}\u0000${id}`;
}

function createEvent({ state, source, id, task = '', detail = '' }) {
    return { state, key: jobKey(source, id), source, id, task, detail };
}

// 直接报状态的请求：POST /status 的请求体
//   state   必填：working / waiting / done / error / clear
//   source  来源，可选（也可以用 X-Lanbao-Tool 请求头传）
//   id      同一来源里区分不同会话，可选，默认 default
//   task    一句话说明在干什么，可选
//   detail  补充说明（比如等你批准什么、最后一句回复），可选
function normalizeStatusEvent(rawPayload, { tool = '' } = {}) {
    if (!isPlainObject(rawPayload)) return null;

    const state = cleanText(rawPayload.state, 16).toLowerCase();
    if (state !== CLEAR_STATE && !isWorkState(state)) return null;

    const source = normalizeSource(rawPayload.source || tool);
    const id = cleanText(rawPayload.id, MAX_ID_LENGTH) || 'default';
    const isActive = isActiveState(state);
    const detail = cleanText(rawPayload.detail, MAX_DETAIL_LENGTH);

    return createEvent({
        state,
        source,
        id,
        task: isActive ? cleanText(rawPayload.task, MAX_TASK_LENGTH) : '',
        detail: state === CLEAR_STATE ? '' : detail
    });
}

function firstText(...values) {
    for (const value of values) {
        const text = cleanText(value, MAX_DETAIL_LENGTH);
        if (text) return text;
    }
    return '';
}

// Codex 的「向你提问」request_user_input_async、Claude Code 的 AskUserQuestion：
// 不是权限弹窗，但一调用就说明它在等用户回答 —— 这个 PreToolUse 就该算「等你确认」。
function isWaitingToolName(toolName) {
    return /(?:request_user_input|askuserquestion|ask_user_question)/i.test(String(toolName || ''));
}

// 正在调用的工具，写成人能看懂的一句话，比如 “Bash：npm test”
function describeToolUse(toolName, toolInput) {
    const input = isPlainObject(toolInput) ? toolInput : {};
    const firstQuestion = Array.isArray(input.questions) && isPlainObject(input.questions[0])
        ? input.questions[0]
        : null;
    const target = firstText(
        firstQuestion?.question,
        firstQuestion?.title,
        input.question,
        input.description,
        input.command,
        input.CommandLine,
        input.file_path,
        input.path,
        input.Path,
        input.pattern,
        input.query
    );
    const label = isWaitingToolName(toolName) ? '提问' : (cleanText(toolName, 40) || '工具');
    return target ? `${label}：${truncate(target, 60)}` : label;
}

// 把工具自带的 hook 事件翻译成蓝宝的状态事件。Codex、Claude Code、WorkBuddy 的 hook 事件名和字段是同一套：
//   UserPromptSubmit                    用户提交了一句话 → 开始干活
//   PreToolUse / PostToolUse            正在调用工具 → 还在干活
//   PermissionRequest                   弹出确认框 → 等人确认
//   Notification (permission_prompt 等)  权限请求、提问等了一会儿没人理 → 等人确认
//   Stop                                这一轮回答结束 → 干完了
//   StopFailure                         这一轮因为出错结束 → 出错了
//   Interrupt                           这一轮被用户手动打断 → 清掉（用户自己打断的，不用播报）
//   SessionEnd                          会话结束 → 清掉
// 其余事件（会话启动、压缩、空闲提醒等）和蓝宝没关系，返回 null 表示忽略。
// Codex 旧版的 notify 是另一种格式：JSON 作为命令的最后一个参数传进来，靠 type 字段认出来。
const WAITING_NOTIFICATION_TYPES = Object.freeze(['permission_prompt', 'agent_needs_input']);
function hookToStatusEvent(tool, rawPayload) {
    if (!isPlainObject(rawPayload)) return null;

    const source = normalizeSource(tool);
    const event = parseHookEvent(source, rawPayload);
    if (!event || source.key !== 'codex') return event;

    // session_id 标识线程，turn_id 才标识这一轮。旧版 notify 使用带连字符的字段。
    const turnId = cleanText(rawPayload.turn_id || rawPayload['turn-id'], MAX_ID_LENGTH);
    if (turnId) event.turnId = turnId;
    if (turnId && rawPayload.hook_event_name === 'PreToolUse') event.toolStarting = true;
    if (event.state === 'done') event.codexStop = true;
    return event;
}

function parseHookEvent(source, rawPayload) {
    const id = cleanText(rawPayload.session_id || rawPayload.thread_id || rawPayload['thread-id'] || rawPayload.conversationId, MAX_ID_LENGTH) || 'default';
    const toolCall = isPlainObject(rawPayload.toolCall) ? rawPayload.toolCall : null;
    const input = isPlainObject(rawPayload.tool_input)
        ? rawPayload.tool_input
        : (isPlainObject(toolCall?.args) ? toolCall.args : {});
    const toolName = rawPayload.tool_name || toolCall?.name;
    const name = cleanText(rawPayload.hook_event_name || rawPayload.hookEventName, 40);

    if (rawPayload.type === 'agent-turn-complete') {
        return createEvent({ state: 'done', source, id, detail: firstText(rawPayload['last-assistant-message']) });
    }

    switch (name) {
        case 'UserPromptSubmit':
        case 'PreInvocation': {
            const prompt = firstText(rawPayload.prompt, rawPayload.lastUserInput);
            // Codex 提问渠道的回答会包成 <send_user_message_question_reply>… 再塞回成一条“用户消息”：
            // 这不是新任务，别把那串 JSON 当任务名（沿用上一轮的任务名）。
            // 任何一条用户消息都说明用户开口了 → 挂着的提问可以结束了（questionResolved）。
            if (prompt.trimStart().startsWith('<send_user_message_question_reply>')) {
                return { ...createEvent({ state: 'working', source, id }), questionResolved: true };
            }
            return { ...createEvent({ state: 'working', source, id, task: prompt }), questionResolved: true };
        }
        case 'PreToolUse':
            // Codex 的 request_user_input_async / Claude Code 的 AskUserQuestion：它在等人回答，不是在干活
            if (isWaitingToolName(toolName)) {
                return {
                    ...createEvent({ state: 'waiting', source, id, detail: describeToolUse(toolName, input) }),
                    questionPending: true
                };
            }
            return createEvent({ state: 'working', source, id, detail: describeToolUse(toolName, input) });
        case 'PostToolUse':
            // 提问工具一返回就只是「已收到」——它在等用户回答，不是干完了，忽略
            if (isWaitingToolName(toolName)) return null;
            return createEvent({ state: 'working', source, id, detail: describeToolUse(toolName, input) });
        case 'PermissionRequest':
            // 工作牌上写出是哪个工具在等批准，比如 “Bash：npm test”
            return createEvent({ state: 'waiting', source, id, detail: describeToolUse(toolName, input) });
        case 'Notification': {
            // 只认“等你批准 / 等你回答”；空闲提醒、登录成功等通知不算
            if (!WAITING_NOTIFICATION_TYPES.includes(rawPayload.notification_type)) return null;
            return createEvent({ state: 'waiting', source, id, detail: firstText(rawPayload.message) });
        }
        case 'Stop': {
            const reason = cleanText(rawPayload.terminationReason, 40);
            if (reason === 'USER_CANCELED') {
                return createEvent({ state: CLEAR_STATE, source, id });
            }
            const errorText = typeof rawPayload.error === 'string'
                ? firstText(rawPayload.error)
                : firstText(rawPayload.error?.message);
            if (reason === 'ERROR' || errorText) {
                return createEvent({ state: 'error', source, id, detail: errorText || reason });
            }
            return createEvent({ state: 'done', source, id, detail: firstText(rawPayload.last_assistant_message) });
        }
        case 'StopFailure':
            return createEvent({ state: 'error', source, id, detail: firstText(rawPayload.error?.message, rawPayload.message) });
        case 'Interrupt':
        case 'SessionEnd':
            return createEvent({ state: CLEAR_STATE, source, id });
        default:
            return null;
    }
}

function toPublicJob(job, now = Date.now) {
    return {
        key: job.key,
        source: job.source.label,
        id: job.id,
        state: job.state,
        task: job.task,
        detail: job.detail,
        // 开始干活的时间。只收到“干完了”而没收到“开始”的活，不知道是什么时候开始的，记为 null
        startedAt: job.startedAt,
        updatedAt: job.updatedAt,
        finishedAt: job.finishedAt,
        durationMs: job.startedAt === null ? null : (job.finishedAt ?? now()) - job.startedAt
    };
}

/**
 * 记着所有来源报上来的活，并汇总成一个状态给界面用。时钟可注入，方便测试。
 *
 * apply(event) 收一个已经规范化的状态事件，返回这次事件引发的播报（0 到 1 条）。
 * 播报只在状态变化时产生：同一轮里反复报“还在干活”不会刷屏，重复的“干完了”也不会再播报一次。
 */
function createWorkTracker({ now = Date.now } = {}) {
    const jobs = new Map();
    // 留下少量已结束的轮次编号，防止中断后迟到的工具结果把任务重新点亮。
    const endedTurns = new Set();
    function rememberEnd(job) {
        if (!job?.turnId) return;
        endedTurns.add(JSON.stringify([job.key, job.turnId]));
        if (endedTurns.size > 128) endedTurns.delete(endedTurns.values().next().value);
    }

    // 过期清理：没了动静的活直接丢掉；干完 / 出错的结果过一阵也丢掉
    function prune(time) {
        let removed = false;

        jobs.forEach((job, key) => {
            const limit = isActiveState(job.state) ? STALE_AFTER_MS : RESULT_TTL_MS;
            if (time - job.updatedAt > limit) {
                jobs.delete(key);
                removed = true;
            }
        });

        return removed;
    }

    function trimActiveJobs(latestKey) {
        const active = [...jobs.values()].filter((job) => isActiveState(job.state) && job.key !== latestKey);
        const overflow = active.length + 1 - MAX_ACTIVE_JOBS;
        if (overflow <= 0) return;

        active
            .sort((a, b) => a.updatedAt - b.updatedAt)
            .slice(0, overflow)
            .forEach((job) => jobs.delete(job.key));
    }

    function apply(event) {
        if (!isPlainObject(event) || typeof event.key !== 'string' || !isPlainObject(event.source)) return [];

        const time = now();
        const previous = jobs.get(event.key);
        const turnKey = event.turnId && JSON.stringify([event.key, event.turnId]);
        if (turnKey && endedTurns.has(turnKey)) {
            // 同一轮确实开始下一次调用时允许继续。迟到的 PostToolUse 不能重新开工。
            if (!event.toolStarting || previous?.state !== 'done' || previous.turnId !== event.turnId) return [];
            endedTurns.delete(turnKey);
        }
        const differentTurn = previous?.turnId && event.turnId && previous.turnId !== event.turnId;
        // 新一轮的用户输入可以接替旧轮次。旧工具回调、Stop 和 Interrupt 不能结束新一轮。
        if (differentTurn && isActiveState(previous.state) && !event.questionResolved) return [];

        if (differentTurn && event.questionResolved) rememberEnd(previous);
        if (event.codexStop) {
            // 没见过对应的活动、已结束或还在等用户回答时，孤立的 Stop 不表示工作完成。
            if (!previous || !isActiveState(previous.state) || previous.awaitingAnswer) return [];
            if (previous.turnId && !event.turnId) return [];
            previous.pendingStop ??= { event, time };
            return [];
        }
        return record(event, time);
    }

    function record(event, time) {
        if (event.state === CLEAR_STATE) {
            rememberEnd(jobs.get(event.key) || event);
            jobs.delete(event.key);
            return [];
        }
        if (!isWorkState(event.state)) return [];

        const previous = jobs.get(event.key) || null;
        if (event.source.key === 'codex' && !isActiveState(event.state) && !previous?.awaitingAnswer) rememberEnd(previous || event);
        if (event.source.key === 'codex' && isActiveState(event.state) && !isActiveState(previous?.state)) {
            // 下次被中断或过期时，不能再把之前其他线程的完成结果翻出来。
            for (const [key, job] of jobs) {
                if (job.source.key === 'codex' && job.state === 'done') jobs.delete(key);
            }
        }
        // 同一来源的多个会话共用一句「Codex 干完了」。中间结果不参与之后的补报。
        if (event.state === 'done' && event.source.key === 'codex' && [...jobs.values()].some(
            job => job.key !== event.key && job.source.key === 'codex' && isActiveState(job.state)
        )) {
            jobs.delete(event.key);
            return [];
        }
        // Codex 的 request_user_input_async 是“异步提问”：工具立刻返回，但它还挂着等你回答。
        // 在用户回答（下一次 UserPromptSubmit）之前，这一轮一直算「等你确认」——
        // 不能被后来那些 working / done 的事件盖回去，不然“等你确认”一晃就没了。
        const awaitingAnswer = Boolean(previous?.awaitingAnswer) && event.questionResolved !== true;
        const state = awaitingAnswer ? 'waiting' : event.state;
        // 上一条还处在“干活 / 等确认”，说明这次事件属于同一轮；否则（没有记录，或上一轮已经结束）是新的一轮
        const newPrompt = event.questionResolved && event.task && event.turnId && previous?.turnId && previous.turnId !== event.turnId;
        const sameTurn = Boolean(previous) && isActiveState(previous.state) && !newPrompt;
        const wasWaiting = previous?.state === 'waiting';
        const wasFinishedAs = previous && !isActiveState(previous.state) ? previous.state : null;
        const isActive = isActiveState(state);
        const announcements = [];

        const job = {
            key: event.key,
            source: event.source,
            id: event.id,
            // 只保留当前轮次。新的活动替换整条记录，也会自动取消尚未确认的 Stop。
            turnId: event.turnId || (sameTurn ? previous.turnId : null),
            state,
            // 还挂着一个等用户回答的提问吗（Codex 的 request_user_input_async 是异步的，工具早返回了）
            awaitingAnswer: event.questionPending === true || awaitingAnswer,
            // “还在干活”的事件不带任务名时，沿用这一轮开始时的任务名
            task: event.task || (sameTurn ? previous.task : ''),
            // 结束后不再显示干活途中调用的工具；用户刚回了话（新 prompt / 回答了提问）也别留着上一条工具
            detail: event.detail || (sameTurn && isActive && !event.questionResolved ? previous.detail : ''),
            startedAt: sameTurn ? previous.startedAt : (isActive ? time : null),
            finishedAt: isActive ? null : time,
            updatedAt: time,
            // 最近一次提醒“等确认”的时间；null 表示这一轮还没提醒过
            waitingAnnouncedAt: sameTurn ? previous.waitingAnnouncedAt : null,
            // 连续运行超过 LONG_JOB_REMIND_MS 的关怀提醒时间；每轮最多提醒一次
            longRunAnnouncedAt: sameTurn ? previous.longRunAnnouncedAt : null
        };

        // 每件新活开工都说一声：多个 AI 同时在干活时，各自的开工都要有开工音效
        if (state === 'working' && !sameTurn) {
            announcements.push({ kind: 'start', job: toPublicJob(job, () => time), at: time });
        }

        // 进入“等确认”时提醒；同一轮里反复等确认，隔一阵才再提醒一次
        if (state === 'waiting' && !wasWaiting && (job.waitingAnnouncedAt === null || time - job.waitingAnnouncedAt >= WAITING_REMIND_INTERVAL_MS)) {
            job.waitingAnnouncedAt = time;
            announcements.push({ kind: 'waiting', job: toPublicJob(job, () => time), at: time });
        }

        // 干完 / 出错：只有状态真的变了才播报。几秒就结束的短活不庆祝，免得每问一句蓝宝都蹦一下
        if (!isActive && wasFinishedAs !== state) {
            const durationMs = job.startedAt === null ? null : time - job.startedAt;
            if (state === 'error' || durationMs === null || durationMs >= QUICK_JOB_MS) {
                announcements.push({ kind: state, job: toPublicJob(job, () => time), at: time });
            }
        }

        jobs.set(event.key, job);
        trimActiveJobs(event.key);
        return announcements;
    }

    function nextStopDelay() {
        let deadline = Infinity;
        for (const job of jobs.values()) {
            if (job.pendingStop) deadline = Math.min(deadline, job.pendingStop.time + CODEX_STOP_GRACE_MS);
        }
        return deadline === Infinity ? null : Math.max(0, deadline - now());
    }

    function flushStops() {
        const time = now();
        const announcements = [];
        for (const job of jobs.values()) {
            const stop = job.pendingStop;
            if (!stop || time - stop.time < CODEX_STOP_GRACE_MS) continue;
            // 耗时按实际收到 Stop 的时刻计算，不把确认窗口算进任务时间。
            announcements.push(...record(stop.event, stop.time));
        }
        return announcements;
    }

    function tick() {
        return prune(now());
    }

    // 巡检是否有连续运行超过 LONG_JOB_REMIND_MS 的任务需要关怀提醒
    function checkLongRunning() {
        const time = now();
        const announcements = [];

        jobs.forEach((job) => {
            if (job.state !== 'working' || job.pendingStop) return;
            if (!Number.isFinite(job.startedAt) || job.longRunAnnouncedAt !== null) return;
            if (time - job.startedAt < LONG_JOB_REMIND_MS) return;

            job.longRunAnnouncedAt = time;
            announcements.push({ kind: 'long', job: toPublicJob(job, () => time), at: time });
        });

        return announcements;
    }

    function snapshot() {
        const time = now();
        prune(time);

        const list = [...jobs.values()].map((job) => toPublicJob(job, () => time));
        const active = list.filter((job) => isActiveState(job.state));
        const latestFinished = list
            .filter((job) => !isActiveState(job.state))
            .sort((a, b) => b.finishedAt - a.finishedAt)[0];

        let state = IDLE_STATE;
        if (active.some((job) => job.state === 'waiting')) state = 'waiting';
        else if (active.length) state = 'working';
        else if (latestFinished) state = latestFinished.state;

        return { state, activeCount: active.length, jobs: list, updatedAt: time };
    }

    return { apply, checkLongRunning, snapshot, tick, nextStopDelay, flushStops };
}

// 没有任何活时的状态。updatedAt 是这份状态的时间戳
function idleWorkSnapshot(updatedAt = Date.now()) {
    return { state: IDLE_STATE, activeCount: 0, jobs: [], updatedAt };
}

// 活着的两种状态，给人看的说法
const ACTIVE_STATE_LABELS = Object.freeze({ working: '正在干活', waiting: '在等人确认' });

function describeMinutes(minutes) {
    if (minutes < 1) return '，刚开始';
    if (minutes < 60) return `，已经 ${minutes} 分钟`;

    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `，已经 ${hours} 小时 ${rest} 分钟` : `，已经 ${hours} 小时`;
}

// 做了多久，写成“，已经 N 分钟”这样的补充说明；不知道什么时候开始的就什么都不加
function describeElapsed(startedAt, now = Date.now()) {
    if (!Number.isFinite(startedAt)) return '';
    return describeMinutes(Math.floor((now - startedAt) / 60000));
}

// 干活状态给人看的一句话，比如 “Codex 正在干活，已经 3 分钟”
function describeWorkJob(job, now = Date.now()) {
    const label = ACTIVE_STATE_LABELS[job?.state];
    if (!label) return '';

    const source = cleanText(job.source, MAX_SOURCE_LENGTH) || 'AI';
    return `${source} ${label}${describeElapsed(job.startedAt, now)}`;
}

/**
 * 给对话用的简述：此刻有哪些工具在干活、在等人确认，各持续了多久。
 * 只说工具名、状态和时长，不带任务内容：任务内容属于别的工具，蓝宝只在屏幕上给人看，不转发给模型。
 */
function describeWorkSnapshot(snapshot, now = Date.now()) {
    const jobs = Array.isArray(snapshot?.jobs) ? snapshot.jobs : [];
    return jobs
        .filter((job) => job && isActiveState(job.state))
        .map((job) => `- ${describeWorkJob(job, now)}`)
        .filter(Boolean)
        .join('\n');
}

// 各工具默认订阅的事件：只订阅和“干活状态”有关的几个
//   configFile  这段 hooks 写到哪里
//   events      事件名；带 matcher 的只在匹配时触发（Notification 的 matcher 就是通知类型）
const HOOK_RECIPES = Object.freeze({
    'deepseek-harness': Object.freeze({
        configPath: '~/.dsh/hooks.json',
        wholeFile: false,
        events: Object.freeze(['UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'Stop', 'SessionEnd'])
    }),
    codex: Object.freeze({
        configPath: '~/.codex/hooks.json',
        wholeFile: true,
        events: Object.freeze(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Stop', 'Interrupt', 'SessionEnd'])
    }),
    'claude-code': Object.freeze({
        configPath: '~/.claude/settings.json',
        wholeFile: false,
        events: Object.freeze([
            'UserPromptSubmit',
            'PreToolUse',
            'Stop',
            'SessionEnd',
            Object.freeze({ name: 'Notification', matcher: WAITING_NOTIFICATION_TYPES.join('|') })
        ])
    }),
    workbuddy: Object.freeze({
        configPath: '~/.workbuddy/settings.json',
        wholeFile: false,
        events: Object.freeze(['UserPromptSubmit', 'PreToolUse', 'Stop', 'SessionEnd'])
    })
});

// 放进 shell 命令里也安全的路径写法：用单引号包起来，路径里的单引号单独处理
function shellQuote(text) {
    return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

function hookCommand(tool, hookPath) {
    return `/bin/sh ${shellQuote(hookPath)} ${tool}`;
}

// 某个工具的 hooks 配置（对象形状和各工具官方文档里的写法一致）
function buildHookConfig(tool, hookPath) {
    const recipe = HOOK_RECIPES[tool];
    if (!recipe || !hookPath) return null;

    const hooks = {};
    recipe.events.forEach((event) => {
        const name = typeof event === 'string' ? event : event.name;
        const group = { hooks: [{ type: 'command', command: hookCommand(tool, hookPath), timeout: 3 }] };
        if (typeof event !== 'string' && event.matcher) group.matcher = event.matcher;
        hooks[name] = [group];
    });
    return { hooks };
}

/**
 * 托盘菜单“复制接入命令”复制的内容：先给几条能立刻试的命令，再给各工具可以原样粘贴的 hook 配置。
 * hookPath 是转发脚本的绝对路径；没给时只输出手动试用的命令。
 */
function buildStatusSnippet({ port = DEFAULT_STATUS_PORT, hookPath = '', hasToken = false } = {}) {
    const base = `http://127.0.0.1:${port}`;
    const post = (json) => `curl -s -X POST ${base}/status -H 'Content-Type: application/json' -d '${json}'`;
    const lines = [
        '蓝宝 · AI 干活状态联动',
        '========================================',
        `蓝宝只在本机 ${base} 接收状态，不会反过来调用任何工具。`,
        '别的 AI 工具把“开始干活 / 等人确认 / 干完了 / 出错了”报给蓝宝，蓝宝据此表演。',
        '',
        '一、先手动试一下（在终端里逐条粘贴，蓝宝会有反应）',
        `  ${post('{"state":"working","source":"codex","task":"改登录页"}')}`,
        `  ${post('{"state":"waiting","source":"codex","detail":"需要你批准运行 npm test"}')}`,
        `  ${post('{"state":"done","source":"codex"}')}`,
        `  ${post('{"state":"error","source":"codex","detail":"测试没过"}')}`,
        `  ${post('{"state":"clear","source":"codex"}')}`
    ];

    if (hasToken) {
        lines.push('  （已配置访问令牌：手动请求要带请求头 Authorization: Bearer <令牌>，转发脚本会自动读取）');
    }

    if (hookPath) {
        lines.push(
            '',
            '二、让 Codex / Claude Code / WorkBuddy 自动上报',
            `  转发脚本：/bin/sh ${shellQuote(hookPath)} <来源：codex / claude-code / workbuddy>`,
            '  下面属于你那个工具的一段，按说明放进它的配置文件：',
            ''
        );

        Object.entries(HOOK_RECIPES).forEach(([tool, recipe]) => {
            const config = buildHookConfig(tool, hookPath);
            lines.push(
                `  # ${TOOL_LABELS[tool]} —— ${recipe.wholeFile ? `整个 ${recipe.configPath} 文件就是下面这段` : `把下面这段里的 hooks 合并进 ${recipe.configPath}（已有 hooks 时，把每个事件的条目追加到同名事件下）`}`,
                JSON.stringify(config, null, 2).split('\n').map((line) => `  ${line}`).join('\n'),
                ''
            );
        });
    }

    lines.push(
        '',
        '三、状态含义',
        '  working 开始干活 / waiting 等人确认 / done 干完了 / error 出错了 / clear 清掉',
        '  任何能发 HTTP 请求的脚本都能上报：POST ' + base + '/status，请求体形如',
        '  {"state":"working","source":"codex","task":"改登录页"}',
        "  source 是工具名（可选），task 是一句话说明在干什么（可选），detail 是补充说明（可选）。",
        '  详细说明见 README 的「AI 干活状态联动」。'
    );

    return lines.join('\n');
}

module.exports = {
    AGGREGATE_STATES,
    CLEAR_STATE,
    CODEX_STOP_GRACE_MS,
    DEFAULT_STATUS_PORT,
    HOOK_RECIPES,
    IDLE_STATE,
    LONG_JOB_REMIND_MS,
    MAX_ACTIVE_JOBS,
    MAX_BODY_BYTES,
    QUICK_JOB_MS,
    RESULT_TTL_MS,
    STALE_AFTER_MS,
    TOOL_LABELS,
    WAITING_NOTIFICATION_TYPES,
    WAITING_REMIND_INTERVAL_MS,
    WORK_STATES,
    buildHookConfig,
    buildStatusSnippet,
    cleanText,
    createWorkTracker,
    describeElapsed,
    describeWorkJob,
    describeWorkSnapshot,
    hookToStatusEvent,
    idleWorkSnapshot,
    isActiveState,
    normalizeStatusEvent,
    normalizeStatusPort,
    normalizeStatusToken
};
