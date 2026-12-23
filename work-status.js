// AI 干活状态联动的规则：纯函数，不碰 Electron 和网络，可以直接在 Node 测试里 require。
//
// 方向是“外部事件 → 桌宠”，和之前删掉的“桌宠调工具”正好相反：
// 别的 AI 工具（Codex、Claude Code、WorkBuddy 的 hook，或任何能发 HTTP 请求的脚本）
// 把“开始干活 / 等人确认 / 干完了 / 出错了”报给蓝宝。工作牌仅允许用户主动打开会话，不能代替审批。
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
// 普通上报和旧 Hook 不为短活播报。能确认独立聊天已结束时，不受此限制。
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

const titleCharacters = new Intl.Segmenter('zh', { granularity: 'grapheme' });

// 只取本轮真实请求的开头。附件路径、自动插入的上下文和提问答复都不是任务名。
function codexTaskTitle(rawText) {
    if (typeof rawText !== 'string') return '';
    const input = rawText.slice(0, 4096).trim();
    const request = input.match(/(?:^|\n)## My request(?: for Codex)?:\s*([\s\S]*)/i);
    const text = (request ? request[1] : input).replace(/\s+/g, ' ').trim();
    if (!text || /^(?:<|# (?:Files mentioned|AGENTS\.md)|\[?https?:\/\/|\/(?:Users|home|var)\/|[A-Z]:[\\/]|\x60{3}|data:|sk-|gh[pousr]_|github_pat_|(?:api[_ -]?key|token|password|bearer|密码|密钥)\s*[:=： ]|[{\[]["{])/i.test(text)) return '';
    let title = '';
    let length = 0;
    for (const {segment} of titleCharacters.segment(text)) {
        if (++length > 10 || title.length + segment.length > 80) break;
        title += segment;
    }
    return title.trim();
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

function firstIdentifier(...values) {
    for (const value of values) {
        if (typeof value !== 'string' && !Number.isSafeInteger(value)) continue;
        const id = cleanText(value, MAX_ID_LENGTH);
        if (id) return id;
    }
    return '';
}

// /status 的显式 id 优先。Hook 中的 id 可能只属于一次工具调用，不能作为会话编号。
function taskIdentifier(payload, explicitId) {
    return firstIdentifier(explicitId, payload.session_id, payload.thread_id, payload['thread-id'], payload.conversationId,
        payload.sessionId, payload.threadId, payload.conversation_id, payload['session-id'], payload['conversation-id'],
        payload.task_id, payload.taskId, payload['task-id']) || 'default';
}

function taskName(payload, allowTitle = false) {
    const names = [payload.task, payload.taskName, payload.task_name, payload.taskTitle, payload.task_title];
    if (allowTitle) names.push(payload.title);
    return cleanText(names.find(value => typeof value === 'string' && value.trim()), MAX_TASK_LENGTH);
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
    const id = taskIdentifier(rawPayload, rawPayload.id);
    const isActive = isActiveState(state);
    const detail = cleanText(rawPayload.detail, MAX_DETAIL_LENGTH);

    const event = createEvent({
        state,
        source,
        id,
        task: isActive ? taskName(rawPayload, true) : '',
        detail: state === CLEAR_STATE ? '' : detail
    });
    const turnId = firstIdentifier(rawPayload.turn_id, rawPayload['turn-id'], rawPayload.turnId);
    if (turnId) {
        event.turnId = turnId;
        if (state === 'working') event.questionResolved = true;
    }
    return event;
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
function questionReplyId(text) {
    // Hook 和会话文件中同一编号的转义层数不同，只匹配提问标识里的调用编号。
    const marker = text.slice(0, 768).replace(/\\/g, '');
    return /"questionItemId"\s*:\s*"\["[\w.]*request_user_input(?:_async)?",\s*"([\w-]{1,128})"/.exec(marker)?.[1];
}

// 不根据任务正文猜测来源。只有明确的后台/子代理元数据才直接排除。
function isInternalCodexSession(payload) {
    const sources = [payload.thread_source, payload.threadSource, payload.session_source, payload.sessionSource, payload.source];
    return payload.ephemeral === true || payload.is_ephemeral === true || payload.is_subagent === true
        || sources.some(source => source?.subagent || ['subagent', 'internal', 'background', 'ephemeral'].includes(source));
}

function hookToStatusEvent(tool, rawPayload) {
    if (!isPlainObject(rawPayload)) return null;

    const source = normalizeSource(tool);
    if (source.key === 'codex' && isInternalCodexSession(rawPayload)) return null;
    const event = parseHookEvent(source, rawPayload);
    if (!event) return null;

    // session_id 标识线程，turn_id 才标识这一轮。旧版 notify 使用带连字符的字段。
    const turnId = firstIdentifier(rawPayload.turn_id, rawPayload['turn-id'], rawPayload.turnId);
    if (turnId) event.turnId = turnId;
    if (!event.task && isActiveState(event.state) && !event.answerOnly) {
        const title = taskName(rawPayload);
        event.task = source.key === 'codex' ? codexTaskTitle(title) : title;
    }
    if (source.key !== 'codex') return event;
    const name = rawPayload.hook_event_name || rawPayload.hookEventName;
    if (turnId && name === 'PreToolUse') event.toolStarting = true;
    if (name === 'PermissionRequest' || name === 'PostToolUse' || name === 'PreToolUse') {
        event.toolId = cleanText(rawPayload.tool_use_id || rawPayload.call_id || rawPayload.toolCall?.id, MAX_ID_LENGTH);
        event.toolName = cleanText(rawPayload.tool_name || rawPayload.toolCall?.name, 100);
        if (name === 'PostToolUse') event.toolFinished = true;
        if (name === 'PermissionRequest') event.approvalPending = true;
        if (event.state === 'waiting') event.waitId = event.toolId;
    }
    if (event.state === 'done') event.codexStop = true;
    return event;
}

function parseHookEvent(source, rawPayload) {
    const id = taskIdentifier(rawPayload);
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
            // 提问答复只解除对应请求，普通新消息则表示下一轮开始。
            if (prompt.trimStart().startsWith('<send_user_message_question_reply>')) {
                return { ...createEvent({ state: 'working', source, id }), questionResolved: true,
                    answerOnly: true, toolId: questionReplyId(prompt) };
            }
            const title = taskName(rawPayload, true);
            const task = source.key === 'codex'
                ? codexTaskTitle(title) || codexTaskTitle(rawPayload.prompt || rawPayload.lastUserInput)
                : title || prompt;
            return { ...createEvent({ state: 'working', source, id, task }), questionResolved: true };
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
            // 同步提问在工具返回时已获答复；异步工具的返回只表示问题已送达。
            if (source.key === 'codex' && /(?:^|[._])request_user_input$/i.test(toolName)) {
                return { ...createEvent({ state: 'working', source, id }), questionResolved: true, answerOnly: true };
            }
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
            return createEvent({ state: CLEAR_STATE, source, id });
        case 'SessionEnd':
            return { ...createEvent({ state: CLEAR_STATE, source, id }), sessionEnd: true };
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
        ...(job.waitId ? { waitId: job.waitId } : {}),
        ...(job.partialDone ? { partialDone: true } : {}),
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
function createWorkTracker({ now = Date.now, onMetric = () => {} } = {}) {
    const jobs = new Map();
    let nextWaitId = 0;
    // 同一个调用的 Hook 和会话标记可能晚到，已回答的请求不应再次弹出。
    const resolved = new Set();
    const requestKey = (key, id) => JSON.stringify([key, id]);
    function rememberResolved(key, request) {
        if (!request.id) return;
        resolved.add(requestKey(key, request.id));
        if (resolved.size > 128) resolved.delete(resolved.values().next().value);
    }

    // 提问可以和审批并行。只移除刚回答的那一项，其余请求仍在工作牌上等待。
    function matchesResponse(request, event) {
        if (request.question !== Boolean(event.answerOnly)) return false;
        if (request.id && event.toolId) return request.id === event.toolId;
        return request.question || !request.toolName || !event.toolName || request.toolName === event.toolName;
    }

    function pendingRequests(previous, event) {
        const requests = previous?.requests?.slice() || [];
        if (event.answerOnly || event.toolFinished) {
            const index = requests.findIndex(request => matchesResponse(request, event));
            if (index >= 0) rememberResolved(event.key, requests.splice(index, 1)[0]);
        } else if (event.questionResolved || (!isActiveState(event.state) && !previous?.awaitingAnswer)) {
            for (const request of requests) rememberResolved(event.key, request);
            requests.length = 0;
        }
        if (event.questionPending || event.approvalPending) {
            const question = Boolean(event.questionPending);
            const same = requests.find(request => request.question === question && (
                request.id && event.waitId ? request.id === event.waitId : question || request.detail === event.detail
            ));
            if (same) {
                // 旧版 Hook 可能没有编号，用本地记录补齐，保留播报时使用的标识。
                if (!same.id && event.waitId) same.id = event.waitId;
            } else {
                requests.push({ question, id:event.waitId, waitId:event.waitId || 'request-' + ++nextWaitId,
                    toolName:event.toolName, detail:event.detail });
                if (requests.length > 16) requests.shift();
            }
        }
        return requests;
    }

    // 留下少量已结束的轮次编号，防止中断后迟到的工具结果把任务重新点亮。
    const expiredCodex = new Map();
    const endedTurns = new Set();
    function rememberEnd(job) {
        if (!job?.turnId) return;
        endedTurns.add(JSON.stringify([job.key, job.turnId]));
        if (endedTurns.size > 128) endedTurns.delete(endedTurns.values().next().value);
    }

    // 过期清理：没了动静的活直接丢掉；干完 / 出错的结果过一阵也丢掉
    function prune(time) {
        let removed = false;

        // 同批任务可能耗时不同。等最后一项结束后，再一起清理完成行。
        const busy = [...jobs.values()].some(job => isActiveState(job.state) && time - job.updatedAt <= STALE_AFTER_MS);
        jobs.forEach((job, key) => {
            if (busy && !isActiveState(job.state) && job.startedAt != null) return;
            const limit = isActiveState(job.state) ? STALE_AFTER_MS : RESULT_TTL_MS;
            if (time - job.updatedAt > limit) {
                if (job.source.key === 'codex' && job.state === 'working' && job.turnId) {
                    expiredCodex.set(key, job.turnId);
                    if (expiredCodex.size > 64) expiredCodex.delete(expiredCodex.keys().next().value);
                }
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
        // 本地记录可以补上 Hook 漏掉的提问，但不能把旧问题的回答配到新问题上。
        if (event.sessionEnd && previous && !isActiveState(previous.state)) return [];
        if (event.titleOnly) {
            // 本地标题仅补到同一轮的工作牌，不改变待确认、完成计时或已有标题。
            if (previous && previous.turnId === event.turnId && isActiveState(previous.state)) {
                previous.badgeTitle ||= event.badgeTitle;
            }
            return [];
        }
        if (event.waitId && resolved.has(requestKey(event.key, event.waitId))) return [];
        if (event.answerOnly && !previous?.requests.some(request => matchesResponse(request, event))) return [];
        const turnKey = event.turnId && JSON.stringify([event.key, event.turnId]);
        if (turnKey && endedTurns.has(turnKey)) {
            // 同一轮确实开始下一次调用时允许继续。迟到的 PostToolUse 不能重新开工。
            if (!event.toolStarting || previous?.state !== 'done' || previous.turnId !== event.turnId) return [];
            endedTurns.delete(turnKey);
        }
        if (event.localActivity) {
            if (event.questionPending || event.answerOnly) {
                if (previous && ((previous.turnId && previous.turnId !== event.turnId) || !isActiveState(previous.state))) return [];
            } else if (event.state === 'working') {
                if (previous && isActiveState(previous.state) && (!previous.turnId || previous.turnId === event.turnId)) {
                    // Hook 可能先到且不含轮次编号。只补齐标记，保留审批、提问和原有计时。
                    previous.turnId = event.turnId;
                    if (event.independent) previous.independent = true;
                    previous.badgeTitle ||= event.badgeTitle;
                    if (Number.isFinite(event.startedAt)) previous.startedAt = Math.min(previous.startedAt, event.startedAt);
                    return [];
                }
            } else if (!previous || previous.turnId !== event.turnId || !isActiveState(previous.state)) {
                return [];
            }
        }
        const differentTurn = previous?.turnId && event.turnId && previous.turnId !== event.turnId;
        // 新一轮的用户输入可以接替旧轮次。旧工具回调、Stop 和 Interrupt 不能结束新一轮。
        if (differentTurn && isActiveState(previous.state) && !event.questionResolved) return [];

        if (differentTurn && event.questionResolved) rememberEnd(previous);
        if (event.codexStop || (event.localActivity && event.state === 'done')) {
            // 同轮结束标记可补上缺失的 Stop。两个来源共用一次宽限期，仍在等确认时不报完成。
            if (previous?.state !== 'working' || (previous.turnId && !event.turnId)) return [];
            previous.pendingStop ??= { event, time };
            if (event.localActivity) previous.pendingStop.event = event;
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
        // 所有工具共用一批并行任务。只有上一批全部结束后，才清空上次的结果。
        if (isActiveState(event.state) && !isActiveState(previous?.state)
            && ![...jobs.values()].some(job => isActiveState(job.state))) {
            jobs.clear();
        }
        let partialDone = false;
        let mergeNotice = false;
        if (event.state === 'done' && event.source.key === 'codex') {
            const others = [...jobs.values()].filter(job =>
                job.key !== event.key && job.source.key === 'codex' && isActiveState(job.state));
            // 独立聊天完成时单独提示，不能把其他窗口也说成已结束。
            partialDone = others.length > 0;
            // 旧 Hook 或同时结束时只合并提示音，工作牌仍保留每一项。
            mergeNotice = partialDone && (!(event.independent || previous?.independent) ||
                others.some(j => j.pendingStop && j.pendingStop.time + CODEX_STOP_GRACE_MS <= now()));
            if (mergeNotice) {
                if (previous?.deferredDone || (previous && time - previous.startedAt >= QUICK_JOB_MS)) {
                    for (const job of others) job.deferredDone = true;
                }
            }
        }
        const requests = pendingRequests(previous, event);
        const current = requests.at(-1);
        const state = current ? 'waiting' : event.state;
        const waitId = current?.waitId;
        // 上一条还处在“干活 / 等确认”，说明这次事件属于同一轮；否则（没有记录，或上一轮已经结束）是新的一轮
        const newPrompt = event.questionResolved && !event.answerOnly && event.turnId && previous?.turnId && previous.turnId !== event.turnId;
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
            localActivity: event.localActivity === true && (!sameTurn || previous.localActivity),
            independent: event.independent === true || (sameTurn && previous.independent),
            partialDone,
            deferredDone: sameTurn && previous.deferredDone,
            waitId,
            requests,
            state,
            awaitingAnswer: requests.some(request => request.question),
            // “还在干活”的事件不带任务名时，沿用这一轮开始时的任务名
            task: sameTurn && previous.awaitingAnswer && event.questionResolved && previous.task
                ? previous.task : event.task || (sameTurn ? previous.task : ''),
            badgeTitle: (sameTurn && previous.badgeTitle) || event.badgeTitle,
            // 结束后不再显示干活途中调用的工具；用户刚回了话（新 prompt / 回答了提问）也别留着上一条工具
            detail: current ? current.detail :
                event.detail || (sameTurn && isActive && !event.questionResolved ? previous.detail : ''),
            startedAt: sameTurn ? previous.startedAt : (isActive ?
                (event.localActivity && Number.isFinite(event.startedAt) ? Math.min(event.startedAt, time) : time) : null),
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

        // 明确的不同请求各提醒一次。普通状态上报没有请求标识，保留原来的限频。
        const shouldNotifyWait = waitId ? !previous?.requests.some(request => request.waitId === waitId) :
            !wasWaiting && (job.waitingAnnouncedAt === null || time - job.waitingAnnouncedAt >= WAITING_REMIND_INTERVAL_MS);
        if (state === 'waiting' && shouldNotifyWait) {
            job.waitingAnnouncedAt = time;
            announcements.push({ kind: 'waiting', job: toPublicJob(job, () => time), at: time, ...(waitId ? { waitId } : {}) });
        }

        // 只在状态真正改变时提醒。独立聊天的真实结束标记和较早合并的长任务均需播报。
        if (!isActive && !mergeNotice && wasFinishedAs !== state) {
            const durationMs = job.startedAt === null ? null : time - job.startedAt;
            if (state === 'error' || durationMs === null || durationMs >= QUICK_JOB_MS || job.deferredDone ||
                (event.localActivity && job.independent)) {
                announcements.push({ kind: state, job: toPublicJob(job, () => time), at: time });
            }
        }

        if ((!isActive && !wasFinishedAs) || (state === 'waiting' && shouldNotifyWait)) {
            onMetric(job);
        }
        expiredCodex.delete(event.key);
        jobs.set(event.key, job);
        if (isActive) {
            trimActiveJobs(event.key);
        } else {
            const completed = [...jobs.values()].filter(entry => !isActiveState(entry.state));
            if (completed.length === jobs.size) {
                for (const entry of completed) entry.updatedAt = time;
            }
            if (completed.length > MAX_ACTIVE_JOBS) {
                jobs.delete(completed.sort((a,b) => a.finishedAt - b.finishedAt)[0].key);
            }
        }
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

    function snapshot({ forBadge = false } = {}) {
        const time = now();
        prune(time);

        const list = [...jobs.values()].map(job => {
            const item = toPublicJob(job, () => time);
            // 本地会话短标题只交给桌宠工作牌，不进入 HTTP、系统通知或聊天上下文。
            if (forBadge && job.badgeTitle) item.badgeTitle = job.badgeTitle;
            if (forBadge && !isActiveState(job.state) && job.startedAt != null) item.badgeResult = true;
            return item;
        });
        const active = list.filter((job) => isActiveState(job.state));
        const latestFinished = list
            .filter((job) => !isActiveState(job.state) && !job.partialDone)
            .sort((a, b) => b.finishedAt - a.finishedAt)[0];

        let state = IDLE_STATE;
        if (active.some((job) => job.state === 'waiting')) state = 'waiting';
        else if (active.length) state = 'working';
        else if (latestFinished) state = latestFinished.state;

        return { state, activeCount: active.length, jobs: list, updatedAt: time };
    }

    function touchLocalActivity(id, turnId) {
        const job = jobs.get(jobKey({key:'codex'},id));
        if (!turnId) return false;
        if (job?.state === 'working' && job.turnId === turnId) job.updatedAt = now();
        const key = jobKey({key:'codex'},id);
        return !job && expiredCodex.get(key) === turnId && !endedTurns.has(JSON.stringify([key, turnId]));
    }

    function clearLocalActivity() {
        expiredCodex.clear();
        for (const [key, job] of jobs) {
            if (job.localActivity) jobs.delete(key);
            else delete job.badgeTitle;
        }
    }

    return { apply, checkLongRunning, snapshot, tick, nextStopDelay, flushStops, clearLocalActivity, touchLocalActivity };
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
    codexTaskTitle,
    isInternalCodexSession,
    questionReplyId,
    idleWorkSnapshot,
    isActiveState,
    normalizeStatusEvent,
    normalizeStatusPort,
    normalizeStatusToken
};
