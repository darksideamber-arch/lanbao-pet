const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    DEFAULT_STATUS_PORT,
    QUICK_JOB_MS,
    RESULT_TTL_MS,
    STALE_AFTER_MS,
    WAITING_REMIND_INTERVAL_MS,
    buildHookConfig,
    buildStatusSnippet,
    createWorkTracker,
    describeElapsed,
    describeWorkJob,
    describeWorkSnapshot,
    hookToStatusEvent,
    idleWorkSnapshot,
    normalizeStatusEvent,
    normalizeStatusPort,
    normalizeStatusToken
} = require('../work-status');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const HOOK_SCRIPT = path.join(PROJECT_ROOT, 'hooks', 'lanbao-hook.sh');

// 可控的时钟：时间只在这里前进
function createClock(start = 0) {
    const clock = {
        value: start,
        advance(ms) {
            clock.value += ms;
        }
    };
    return clock;
}

function applyAll(tracker, events) {
    return events.flatMap((event) => tracker.apply(event));
}

const working = (overrides = {}) => normalizeStatusEvent({ state: 'working', source: 'codex', task: '改登录页', ...overrides });
const done = (overrides = {}) => normalizeStatusEvent({ state: 'done', source: 'codex', ...overrides });

test('a status event needs a known state and throws away anything that is not an object', () => {
    assert.equal(normalizeStatusEvent(null), null);
    assert.equal(normalizeStatusEvent('working'), null);
    assert.equal(normalizeStatusEvent(['working']), null);
    assert.equal(normalizeStatusEvent({}), null);
    assert.equal(normalizeStatusEvent({ state: 'sleeping' }), null);

    ['working', 'waiting', 'done', 'error', 'clear'].forEach((state) => {
        assert.equal(normalizeStatusEvent({ state }).state, state);
        assert.equal(normalizeStatusEvent({ state: state.toUpperCase() }).state, state, '大小写不敏感');
    });
});

test('source, id and texts are cleaned up and shortened so nothing odd reaches the screen', () => {
    const event = normalizeStatusEvent({
        state: 'waiting',
        source: ' Claude  Code ',
        id: ' session  \n 7 ',
        task: 'x'.repeat(500),
        detail: '需要批准  运行\nnpm test'
    });

    assert.equal(event.source.key, 'claude-code');
    assert.equal(event.source.label, 'Claude Code', '登记过的来源显示成正式名字');
    assert.equal(event.id, 'session 7', '压成一行');
    assert.equal(event.task.length, 80, '任务名最多 80 个字');
    assert.equal(event.detail, '需要批准 运行 npm test');

    assert.equal(normalizeStatusEvent({ state: 'done', source: '某个新工具' }).source.label, '某个新工具', '没登记过的来源按原文显示');
    const anonymous = normalizeStatusEvent({ state: 'done' });
    assert.equal(anonymous.source.key, 'other');
    assert.equal(anonymous.source.label, 'AI');
    assert.equal(anonymous.id, 'default');
});

test('only an active job keeps its task; the X-Lanbao-Tool header is used when the body has no source', () => {
    assert.equal(normalizeStatusEvent({ state: 'done', source: 'codex', task: '改登录页' }).task, '');
    assert.equal(normalizeStatusEvent({ state: 'clear', source: 'codex', detail: '多余' }).detail, '');

    assert.equal(normalizeStatusEvent({ state: 'working' }, { tool: 'workbuddy' }).source.label, 'WorkBuddy');
    assert.equal(normalizeStatusEvent({ state: 'working', source: 'codex' }, { tool: 'workbuddy' }).source.label, 'Codex', '请求体里的来源优先');
});

test('a long emoji is not cut in half by the length limit', () => {
    const event = normalizeStatusEvent({ state: 'working', source: 'codex', task: '🎉'.repeat(100) });
    const last = event.task.charCodeAt(event.task.length - 1);

    assert.equal(event.task.endsWith('…'), true);
    assert.equal(last >= 0xd800 && last <= 0xdbff, false, '结尾不能留着半个 emoji');
});

test('hook events from Codex, Claude Code and WorkBuddy are translated into work status', () => {
    const session = { session_id: 's1' };

    assert.deepEqual(hookToStatusEvent('codex', { ...session, hook_event_name: 'UserPromptSubmit', prompt: '把登录页改成蓝色' }), {
        state: 'working',
        key: 'codex\u0000s1',
        source: { key: 'codex', label: 'Codex' },
        id: 's1',
        task: '把登录页改成蓝色',
        detail: '',
        questionResolved: true
    });

    const toolUse = hookToStatusEvent('workbuddy', {
        ...session,
        hook_event_name: 'PreToolUse',
        tool_name: 'execute_command',
        tool_input: { command: 'npm test' }
    });
    assert.equal(toolUse.state, 'working');
    assert.equal(toolUse.task, '', '“还在干活”的事件不重新定任务名');
    assert.equal(toolUse.detail, 'execute_command：npm test');

    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/src/a.js' } }).detail, 'Read：/src/a.js');
    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PreToolUse', tool_name: 'Bash' }).detail, 'Bash');
    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: 'garbage' }).detail, 'Bash');

    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { description: '写登录页' } }).state, 'working');

    const permission = hookToStatusEvent('codex', { ...session, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { description: '运行测试', command: 'npm test' } });
    assert.equal(permission.state, 'waiting');
    assert.equal(permission.detail, 'Bash：运行测试', '写出是哪个工具在等批准');
    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }).detail, 'Bash：rm -rf build', '没有说明时用命令');
    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PermissionRequest', tool_name: 'WebFetch' }).detail, 'WebFetch', '只有工具名时就只有工具名');

    const stop = hookToStatusEvent('claude-code', { ...session, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: '改好了' });
    assert.equal(stop.state, 'done');
    assert.equal(stop.detail, '改好了');

    const failure = hookToStatusEvent('claude-code', { ...session, hook_event_name: 'StopFailure', error: { message: '测试没过' } });
    assert.equal(failure.state, 'error');
    assert.equal(failure.detail, '测试没过');
    assert.equal(hookToStatusEvent('claude-code', { ...session, hook_event_name: 'StopFailure', message: '超时' }).detail, '超时');

    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'SessionEnd', reason: 'other' }).state, 'clear');
    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'Interrupt' }).state, 'clear', '用户手动打断的一轮不再算在干活');
});

test('only the notifications that wait for the user count as "waiting"', () => {
    const base = { session_id: 's1', hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash' };

    assert.equal(hookToStatusEvent('claude-code', { ...base, notification_type: 'permission_prompt' }).state, 'waiting');
    assert.equal(hookToStatusEvent('claude-code', { ...base, notification_type: 'agent_needs_input' }).state, 'waiting');
    assert.equal(hookToStatusEvent('claude-code', { ...base, notification_type: 'idle_prompt' }), null, '空闲提醒不算');
    assert.equal(hookToStatusEvent('claude-code', { ...base, notification_type: 'auth_success' }), null);
    assert.equal(hookToStatusEvent('claude-code', { ...base }), null, '不知道是什么通知就不猜');
});

test('hook events that have nothing to do with working are ignored', () => {
    assert.equal(hookToStatusEvent('codex', { session_id: 's1', hook_event_name: 'SessionStart', source: 'startup' }), null);
    assert.equal(hookToStatusEvent('codex', { session_id: 's1', hook_event_name: 'PreCompact', trigger: 'auto' }), null);
    assert.equal(hookToStatusEvent('codex', { session_id: 's1', hook_event_name: 'SubagentStop' }), null);
    assert.equal(hookToStatusEvent('codex', { session_id: 's1', hook_event_name: 'SomethingNew' }), null);
    assert.equal(hookToStatusEvent('codex', null), null);
    assert.equal(hookToStatusEvent('codex', 'text'), null);
});

test('the old Codex notify format (JSON passed as an argument) is recognised too', () => {
    const event = hookToStatusEvent('codex', { type: 'agent-turn-complete', 'turn-id': 't1', 'last-assistant-message': 'done' });

    assert.equal(event.state, 'done');
    assert.equal(event.detail, 'done');
    assert.equal(hookToStatusEvent('codex', { type: 'approval-requested' }), null, '旧格式里没有会话编号，认不出是哪一件活，不处理');
});

test('jobs are told apart by source and session, and different sources never mix', () => {
    const tracker = createWorkTracker({ now: () => 0 });
    tracker.apply(working());
    tracker.apply(working({ source: 'workbuddy' }));
    tracker.apply(working({ id: 'other-session' }));

    const snapshot = tracker.snapshot();
    assert.equal(snapshot.activeCount, 3);
    assert.equal(snapshot.state, 'working');
    assert.deepEqual(snapshot.jobs.map((job) => job.source), ['Codex', 'WorkBuddy', 'Codex']);
});

test('every new job announces its start, even while another job is still running', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });

    assert.deepEqual(applyAll(tracker, [working()]).map((entry) => entry.kind), ['start']);
    assert.deepEqual(tracker.apply(working({ detail: 'Bash：npm test' })), [], '同一轮里继续干活不再播报');
    assert.deepEqual(
        tracker.apply(normalizeStatusEvent({ state: 'waiting', source: 'codex', detail: '等批准' })).map((entry) => entry.kind),
        ['waiting']
    );
    assert.deepEqual(tracker.apply(working()), [], '批准后继续干活不重新播报开工');
    assert.deepEqual(tracker.apply(working({ id: 's2' })).map((entry) => entry.kind), ['start'], '第二件活（另一个 AI / 会话）开工也要播报，不能因为已有活在干就不响');

    clock.advance(20000);
    assert.deepEqual(tracker.apply(done()), [], '另一个 Codex 会话还在运行，中间不报完成');
    assert.equal(tracker.snapshot().activeCount, 1);
    assert.deepEqual(tracker.apply(done({ id: 's2' })).map((entry) => entry.kind), ['done']);
});

test('the start is announced again once everything has finished and a new job begins', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });
    tracker.apply(working());
    tracker.apply(done());
    clock.advance(1000);

    const [announcement] = tracker.apply(working());
    assert.equal(announcement.kind, 'start');
    assert.deepEqual(Object.keys(announcement).sort(), ['at', 'job', 'kind']);
    assert.equal(announcement.at, 1000);
    assert.equal(announcement.job.task, '改登录页');
    assert.equal(announcement.job.startedAt, 1000);
    assert.equal(announcement.job.durationMs, 0);
});

test('a job that finishes is announced only when it lasted long enough to be worth celebrating', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });

    tracker.apply(working());
    clock.advance(QUICK_JOB_MS - 1);
    assert.deepEqual(tracker.apply(done()), [], '几秒就干完的活不打扰人');

    tracker.apply(working());
    clock.advance(QUICK_JOB_MS);
    assert.deepEqual(tracker.apply(done()).map((entry) => entry.kind), ['done']);

    const durationMs = tracker.snapshot().jobs[0].durationMs;
    assert.equal(durationMs, QUICK_JOB_MS, '对外给出这件活干了多久');
});

test('a result is announced when it changes, never twice, and an error after "done" is still news', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });

    tracker.apply(working());
    clock.advance(60000);
    assert.deepEqual(tracker.apply(done()).map((entry) => entry.kind), ['done']);
    assert.deepEqual(tracker.apply(done()), [], '重复的“干完了”不再播报');
    assert.equal(tracker.snapshot().jobs.length, 1, '重复事件不会多出一件活');

    clock.advance(1000);
    const announcements = tracker.apply(normalizeStatusEvent({ state: 'error', source: 'codex', detail: '测试没过' }));
    assert.deepEqual(announcements.map((entry) => entry.kind), ['error']);
    assert.deepEqual(tracker.apply(normalizeStatusEvent({ state: 'error', source: 'codex' })), []);
});

test('a result that arrives without a start is still announced, with an unknown duration', () => {
    const tracker = createWorkTracker({ now: () => 5000 });
    const [announcement] = tracker.apply(done());

    assert.equal(announcement.kind, 'done');
    assert.equal(announcement.job.startedAt, null);
    assert.equal(announcement.job.durationMs, null);

    assert.deepEqual(tracker.apply(normalizeStatusEvent({ state: 'error', source: 'workbuddy' })).map((entry) => entry.kind), ['error'], '出错一定播报，不管干了多久');
});

test('waiting is announced when the job starts waiting and at most every 30 seconds while it keeps waiting', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });
    const waiting = () => normalizeStatusEvent({ state: 'waiting', source: 'codex', detail: '等批准' });

    assert.deepEqual(tracker.apply(waiting()).map((entry) => entry.kind), ['waiting']);
    assert.deepEqual(tracker.apply(waiting()), [], '一直在等，不重复提醒');

    clock.advance(WAITING_REMIND_INTERVAL_MS - 1);
    tracker.apply(working());
    assert.deepEqual(tracker.apply(waiting()), [], '30 秒内又回来等确认，不再提醒');

    clock.advance(WAITING_REMIND_INTERVAL_MS);
    tracker.apply(working());
    assert.deepEqual(tracker.apply(waiting()).map((entry) => entry.kind), ['waiting'], '隔了 30 秒还在等，再提醒一次');
});

test('the task name given when a job starts is kept for the rest of that turn', () => {
    const tracker = createWorkTracker({ now: () => 0 });
    tracker.apply(working({ task: '把登录页改成蓝色' }));
    tracker.apply(normalizeStatusEvent({ state: 'working', source: 'codex', detail: 'Bash：npm test' }));

    assert.equal(tracker.snapshot().jobs[0].task, '把登录页改成蓝色');
    assert.equal(tracker.snapshot().jobs[0].detail, 'Bash：npm test');

    tracker.apply(done());
    assert.equal(tracker.snapshot().jobs[0].detail, '', '干完之后不再显示干活途中调用的工具');
});

test('clear removes the job without announcing anything, including when the user interrupts a turn', () => {
    const tracker = createWorkTracker({ now: () => 0 });
    tracker.apply(working());

    assert.deepEqual(tracker.apply(normalizeStatusEvent({ state: 'clear', source: 'codex' })), []);
    assert.deepEqual(tracker.snapshot(), idleWorkSnapshot(0));
    assert.deepEqual(tracker.apply(hookToStatusEvent('codex', { session_id: 'default', hook_event_name: 'Interrupt' })), []);
    assert.equal(tracker.snapshot().activeCount, 0);
});

test('the overall state ranks waiting above working, then the latest finished result', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });

    assert.equal(tracker.snapshot().state, 'idle');

    tracker.apply(working());
    assert.equal(tracker.snapshot().state, 'working');

    tracker.apply(working({ source: 'workbuddy', id: 's2' }));
    tracker.apply(normalizeStatusEvent({ state: 'waiting', source: 'workbuddy', id: 's2' }));
    assert.equal(tracker.snapshot().state, 'waiting');
    assert.equal(tracker.snapshot().activeCount, 2);

    tracker.apply(done({ source: 'workbuddy', id: 's2' }));
    assert.equal(tracker.snapshot().state, 'working', '还有一件活在干');

    clock.advance(1000);
    tracker.apply(done());
    assert.equal(tracker.snapshot().state, 'done');

    clock.advance(1000);
    tracker.apply(normalizeStatusEvent({ state: 'error', source: 'workbuddy', id: 's2' }));
    assert.equal(tracker.snapshot().state, 'error', '没有活在干时，显示最近结束的那一件的结果');

    tracker.apply(working({ source: 'workbuddy', id: 's2' }));
    assert.equal(tracker.snapshot().state, 'working', '又开工了，以正在干的活为准');
});

test('jobs that stop reporting are dropped, and finished results expire', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });

    tracker.apply(working());
    clock.advance(STALE_AFTER_MS);
    assert.equal(tracker.tick(), false, '刚好到点还没过期');
    clock.advance(1);
    assert.equal(tracker.tick(), true, '过了这么久没动静，活被清掉');
    assert.deepEqual(tracker.snapshot(), idleWorkSnapshot(clock.value));

    // 一直在等确认也算“有动静”的活：有人隔一会儿报一次，就不会被清掉
    tracker.apply(normalizeStatusEvent({ state: 'waiting', source: 'codex' }));
    clock.advance(STALE_AFTER_MS / 2);
    tracker.apply(normalizeStatusEvent({ state: 'waiting', source: 'codex' }));
    clock.advance(STALE_AFTER_MS / 2);
    assert.equal(tracker.tick(), false, '刚报过状态的活还在');

    tracker.apply(done());
    clock.advance(RESULT_TTL_MS);
    assert.equal(tracker.tick(), false, '刚好到点还没过期');
    clock.advance(1);
    assert.equal(tracker.tick(), true, '结束很久的结果被清掉');
    assert.equal(tracker.snapshot().state, 'idle');
});

test('at most 16 jobs are active at once and the quietest ones are dropped first', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });

    for (let index = 0; index < 16; index += 1) {
        tracker.apply(working({ id: `s${index}` }));
        clock.advance(1000);
    }
    assert.equal(tracker.snapshot().activeCount, 16);

    clock.advance(1000);
    tracker.apply(working({ id: 's16' }));
    const jobs = tracker.snapshot().jobs;
    assert.equal(jobs.length, 16);
    assert.equal(jobs.some((job) => job.id === 's0'), false, '最久没动静的那一件被丢掉');
    assert.equal(jobs.some((job) => job.id === 's16'), true);
});

test('a work status is described for the interface and for the conversation without any task text', () => {
    const startedAt = 1700000000000;

    assert.equal(describeWorkJob({ state: 'working', source: 'Codex', startedAt }, startedAt), 'Codex 正在干活，刚开始');
    assert.equal(describeWorkJob({ state: 'working', source: 'Codex', startedAt }, startedAt + 3 * 60000 + 59000), 'Codex 正在干活，已经 3 分钟');
    assert.equal(describeWorkJob({ state: 'working', source: 'Codex', startedAt }, startedAt + 63 * 60000), 'Codex 正在干活，已经 1 小时 3 分钟');

    // 小时的边界
    assert.equal(describeWorkJob({ state: 'working', source: 'Codex', startedAt }, startedAt + 59 * 60000 + 59000), 'Codex 正在干活，已经 59 分钟');
    assert.equal(describeWorkJob({ state: 'working', source: 'Codex', startedAt }, startedAt + 60 * 60000), 'Codex 正在干活，已经 1 小时');

    // 对话里只出现工具名、状态和时长，任务内容一个字都不带
    const snapshot = {
        state: 'waiting',
        activeCount: 2,
        jobs: [
            { source: 'Codex', state: 'working', task: '把登录密码改成 123456', detail: '', startedAt },
            { source: 'WorkBuddy', state: 'waiting', task: '发版', detail: '批准运行 rm -rf', startedAt: startedAt + 60000 },
            { source: 'Codex', state: 'done', task: '上一件已经干完的活', detail: '', startedAt: 1 }
        ],
        updatedAt: startedAt
    };
    const described = describeWorkSnapshot(snapshot, startedAt + 63 * 60000);
    assert.equal(described, '- Codex 正在干活，已经 1 小时 3 分钟\n- WorkBuddy 在等人确认，已经 1 小时 2 分钟');
    assert.equal(described.includes('123456'), false);
    assert.equal(described.includes('rm -rf'), false);
    assert.equal(described.includes('上一件'), false, '已经结束的活不在简述里');

    assert.equal(describeWorkSnapshot(idleWorkSnapshot()), '');
    assert.equal(describeWorkSnapshot(null), '');
    assert.equal(describeWorkSnapshot({ jobs: 'garbage' }), '');

    // 没开始的活不知道时长；结束的活不再提起
    assert.equal(describeWorkJob({ state: 'working', source: 'Codex', startedAt: null }, 5000), 'Codex 正在干活');
    assert.equal(describeWorkJob({ state: 'done', source: 'Codex', startedAt: 0 }, 5000), '');
    assert.equal(describeWorkJob(null, 5000), '');
    assert.equal(describeWorkJob({ state: 'working' }, 5000), 'AI 正在干活', '没有来源名时统称 AI');
    assert.equal(describeElapsed('昨天'), '');
    assert.equal(describeElapsed(1700000000000, 1700000000000 - 60000), '，刚开始', '开始时间比现在还晚时按刚开始算');
});

test('the snapshot only exposes what the interface needs', () => {
    const clock = createClock(1000);
    const tracker = createWorkTracker({ now: () => clock.value });
    tracker.apply(working());
    clock.advance(500);
    tracker.apply(done());

    assert.deepEqual(Object.keys(tracker.snapshot().jobs[0]).sort(), [
        'detail', 'durationMs', 'finishedAt', 'id', 'key', 'source', 'startedAt', 'state', 'task', 'updatedAt'
    ]);
    assert.deepEqual(Object.keys(tracker.snapshot()).sort(), ['activeCount', 'jobs', 'state', 'updatedAt']);
    assert.deepEqual(tracker.apply(null), []);
    assert.deepEqual(tracker.apply({ state: 'working' }), []);
});

test('the port and token settings are normalised, and a token the hook script could not read is ignored', () => {
    assert.equal(normalizeStatusPort(undefined), DEFAULT_STATUS_PORT);
    assert.equal(normalizeStatusPort(''), DEFAULT_STATUS_PORT);
    assert.equal(normalizeStatusPort('47931'), 47931);
    assert.equal(normalizeStatusPort(0), 0, '0 表示随机端口');
    assert.equal(normalizeStatusPort('abc'), DEFAULT_STATUS_PORT);
    assert.equal(normalizeStatusPort(70000), DEFAULT_STATUS_PORT);
    assert.equal(normalizeStatusPort(1.5), DEFAULT_STATUS_PORT);

    assert.equal(normalizeStatusToken(undefined), '');
    assert.equal(normalizeStatusToken(''), '');
    assert.equal(normalizeStatusToken(' s3cret-1_ok '), 's3cret-1_ok');
    assert.equal(normalizeStatusToken('有中文'), '');
    assert.equal(normalizeStatusToken('a"b'), '');
    assert.equal(normalizeStatusToken('a b'), '');
});

test('the hook configs are valid JSON in each tool\'s documented shape and point at the real script', () => {
    assert.equal(fs.existsSync(HOOK_SCRIPT), true, '转发脚本要和配置里写的路径对得上');

    Object.entries(buildHookConfigsForTest()).forEach(([tool, config]) => {
        const events = Object.keys(config.hooks);
        assert.ok(events.includes('UserPromptSubmit') && events.includes('Stop'), `${tool} 至少要有开始和结束两个事件`);

        events.forEach((event) => {
            const [group] = config.hooks[event];
            assert.deepEqual(Object.keys(group.hooks[0]).sort(), ['command', 'timeout', 'type']);
            assert.equal(group.hooks[0].type, 'command');
            assert.equal(group.hooks[0].timeout, 3);
            assert.equal(group.hooks[0].command.includes(HOOK_SCRIPT), true, `${tool} 的 ${event} 要指向转发脚本`);
            assert.equal(group.hooks[0].command.startsWith('/bin/sh '), true, '不依赖脚本的可执行权限');
            assert.equal(group.hooks[0].command.endsWith(` ${tool}`), true, '最后一个参数是来源');
        });
    });

    const claudeCode = buildHookConfigsForTest()['claude-code'].hooks.Notification[0];
    assert.equal(claudeCode.matcher, 'permission_prompt|agent_needs_input', '只订阅“等人确认”的通知');

    assert.equal(buildHookConfig('unknown-tool', HOOK_SCRIPT), null);
    assert.equal(buildHookConfig('codex', ''), null);
    assert.equal(buildHookConfig('codex', "/path/with 'quote'/lanbao-hook.sh").hooks.Stop[0].hooks[0].command.includes(`'\\''`), true, '路径里的单引号要转义');
});

function buildHookConfigsForTest() {
    return {
        codex: buildHookConfig('codex', HOOK_SCRIPT),
        'claude-code': buildHookConfig('claude-code', HOOK_SCRIPT),
        workbuddy: buildHookConfig('workbuddy', HOOK_SCRIPT)
    };
}

test('the copied snippet contains runnable test commands and configs that parse back as JSON', () => {
    const snippet = buildStatusSnippet({ port: 47931, hookPath: HOOK_SCRIPT });

    assert.ok(snippet.includes("curl -s -X POST http://127.0.0.1:47931/status -H 'Content-Type: application/json' -d '{\"state\":\"working\",\"source\":\"codex\",\"task\":\"改登录页\"}'"));
    assert.ok(snippet.includes('~/.codex/hooks.json'));
    assert.ok(snippet.includes('~/.claude/settings.json'));
    assert.ok(snippet.includes('~/.workbuddy/settings.json'));
    assert.equal(snippet.includes('Authorization'), false, '没配令牌时不提令牌');
    assert.ok(buildStatusSnippet({ port: 47931, hookPath: HOOK_SCRIPT, hasToken: true }).includes('Authorization: Bearer'), '配了令牌要提醒');

    // 说明里嵌着的四段配置抽出来必须能原样解析
    const blocks = [...snippet.matchAll(/^  (\{\n[\s\S]*?\n  \})$/gm)].map((match) => JSON.parse(match[1]));
    assert.equal(blocks.length, 4);
    blocks.forEach((block) => assert.ok(block.hooks && typeof block.hooks === 'object'));

    const withoutScript = buildStatusSnippet({ port: 40000 });
    assert.ok(withoutScript.includes('127.0.0.1:40000'));
    assert.equal(withoutScript.includes('自动上报'), false, '不知道脚本在哪时，不给接入配置');
});

test('checkLongRunning announces once after 5 minutes of continuous working', () => {
    const { LONG_JOB_REMIND_MS } = require('../work-status');
    const clock = createClock(1000);
    const tracker = createWorkTracker({ now: () => clock.value });

    tracker.apply(working());
    clock.advance(LONG_JOB_REMIND_MS - 1);
    assert.deepEqual(tracker.checkLongRunning(), []);

    clock.advance(1);
    const reminders = tracker.checkLongRunning();
    assert.equal(reminders.length, 1);
    assert.equal(reminders[0].kind, 'long');

    clock.advance(60 * 1000);
    assert.deepEqual(tracker.checkLongRunning(), [], '同一件活只关怀提醒一次，不刷屏');
});

test('DeepSeek Harness hook events are translated properly', () => {
    const dsh = hookToStatusEvent('deepseek-harness', {
        session_id: 'dsh-1',
        hook_event_name: 'UserPromptSubmit',
        prompt: '排查内存泄漏'
    });
    assert.equal(dsh.source.label, 'DeepSeek Harness');
    assert.equal(dsh.state, 'working');
    assert.equal(dsh.task, '排查内存泄漏');
});

test('Codex 的提问工具 / Claude 的 AskUserQuestion 在 PreToolUse 时就算「等你确认」', () => {
    const session = { session_id: 's1' };
    const question = hookToStatusEvent('codex', {
        ...session,
        hook_event_name: 'PreToolUse',
        tool_name: 'request_user_input_async',
        tool_input: { questions: [{ title: 'LV6 的鲨鱼基础伤害用多少？', options: ['40 点', '30 点'] }] }
    });
    assert.equal(question.state, 'waiting', '提问弹出来时是「等你确认」，不能还当正在干活');
    assert.equal(question.detail, '提问：LV6 的鲨鱼基础伤害用多少？');

    const ask = hookToStatusEvent('claude-code', {
        ...session,
        hook_event_name: 'PreToolUse',
        tool_name: 'AskUserQuestion',
        tool_input: { questions: [{ question: '用哪个方案？' }] }
    });
    assert.equal(ask.state, 'waiting');
    assert.equal(ask.detail, '提问：用哪个方案？');

    // 提问工具的 PostToolUse 只是“已收到”，忽略（还等着用户回答）
    assert.equal(hookToStatusEvent('codex', { ...session, hook_event_name: 'PostToolUse', tool_name: 'request_user_input_async' }), null);

    // 提问回答被 Codex 重新当“用户消息”塞回来时，不能当新任务
    const reply = hookToStatusEvent('codex', {
        ...session,
        hook_event_name: 'UserPromptSubmit',
        prompt: '<send_user_message_question_reply>\n[{"question":"用哪个方案？","answer":"30 点"}]\n</send_user_message_question_reply>\n'
    });
    assert.equal(reply.state, 'working');
    assert.equal(reply.task, '', '提问的回答不当新任务名（沿用原来的任务）');
});

test('提问事件在 tracker 里从 working 变 waiting 并产生播报，回答后任务名不被 JSON 顶掉', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });
    tracker.apply(hookToStatusEvent('codex', { session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt: '做游戏' }));
    clock.advance(1000);

    const announcements = tracker.apply(hookToStatusEvent('codex', {
        session_id: 's1',
        hook_event_name: 'PreToolUse',
        tool_name: 'request_user_input_async',
        tool_input: { questions: [{ title: '用哪个方案？' }] }
    }));
    assert.deepEqual(announcements.map((entry) => entry.kind), ['waiting']);
    assert.equal(tracker.snapshot().state, 'waiting');

    tracker.apply(hookToStatusEvent('codex', {
        session_id: 's1',
        hook_event_name: 'UserPromptSubmit',
        prompt: '<send_user_message_question_reply>\n[]\n</send_user_message_question_reply>'
    }));
    assert.equal(tracker.snapshot().jobs[0].task, '做游戏', '回答后还是原来的任务名');
});

test('异步提问：一旦弹出就一直是「等你确认」，直到用户回答（期间 working / Stop 都盖不掉）', () => {
    const clock = createClock();
    const tracker = createWorkTracker({ now: () => clock.value });
    const say = (payload) => hookToStatusEvent('codex', { session_id: 's1', ...payload });

    tracker.apply(say({ hook_event_name: 'UserPromptSubmit', prompt: '做游戏' }));
    clock.advance(1000);

    const asked = say({
        hook_event_name: 'PreToolUse',
        tool_name: 'request_user_input_async',
        tool_input: { questions: [{ title: '用哪个方案？' }] }
    });
    assert.equal(asked.questionPending, true);
    assert.deepEqual(tracker.apply(asked).map((entry) => entry.kind), ['waiting']);

    // 异步工具立刻返回、模型还继续干了点活：状态必须一直是 waiting，也不能重复播报
    clock.advance(1000);
    assert.deepEqual(tracker.apply(say({ hook_event_name: 'PostToolUse', tool_name: 'request_user_input_async' })), []);
    assert.equal(tracker.snapshot().state, 'waiting');
    assert.deepEqual(tracker.apply(say({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } })), []);
    assert.equal(tracker.snapshot().state, 'waiting');
    assert.deepEqual(tracker.apply(say({ hook_event_name: 'Stop' })), [], '提问还挂着的时候 Stop 不该播“干完了”');
    assert.equal(tracker.snapshot().state, 'waiting');

    // 用户回答 → 下一轮接着干活，不再 waiting
    clock.advance(1000);
    tracker.apply(say({
        hook_event_name: 'UserPromptSubmit',
        prompt: '<send_user_message_question_reply>\n[]\n</send_user_message_question_reply>'
    }));
    assert.equal(tracker.snapshot().state, 'working');
    assert.equal(tracker.snapshot().jobs[0].task, '做游戏');
});

test('Hook 接管后同轮本地进度续期，超时只允许原轮次恢复', () => {
    let time = 1000;
    const tracker = createWorkTracker({now: () => time});
    const event = {...working({id:'long'}), turnId:'turn'};
    tracker.apply({...event, localActivity:true});
    tracker.apply(event);
    time += STALE_AFTER_MS - 1;
    tracker.touchLocalActivity('long','turn');
    time += 2;
    tracker.tick();
    assert.equal(tracker.snapshot().activeCount,1);
    time += STALE_AFTER_MS + 1;
    tracker.tick();
    assert.equal(tracker.snapshot().activeCount,0);
    assert.equal(tracker.touchLocalActivity('long','other'),false);
    assert.equal(tracker.touchLocalActivity('long','turn'),true);
    tracker.apply({...event,localActivity:true,startedAt:1000});
    assert.equal(tracker.snapshot().jobs[0].startedAt,1000);
});
