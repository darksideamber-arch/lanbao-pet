const test = require('node:test');
const assert = require('node:assert/strict');
const { CODEX_STOP_GRACE_MS, QUICK_JOB_MS, createWorkTracker, hookToStatusEvent } = require('../work-status');

function scenario() {
    let now = 1000;
    const tracker = createWorkTracker({ now: () => now });
    const send = (hook_event_name, session_id = 'main', turn_id = 't1', extra = {}) =>
        tracker.apply(hookToStatusEvent('codex', { session_id, turn_id, hook_event_name, ...extra }));
    const advance = ms => { now += ms; return tracker.flushStops(); };
    const start = (session = 'main', turn = 't1') => send('UserPromptSubmit', session, turn, { prompt: '检查项目' });
    return { tracker, send, advance, start };
}

test('Codex 孤立、重复、旧轮次的结束事件均不会误报', () => {
    const { tracker, send, advance, start } = scenario();
    send('Stop');
    assert.equal(tracker.snapshot().state, 'idle');
    start();
    advance(QUICK_JOB_MS);
    send('Stop', 'other');
    start('main', 't2');
    send('Stop');
    send('Stop', 'main', null);
    send('Interrupt');
    assert.equal(tracker.nextStopDelay(), null);
    assert.equal(tracker.snapshot().state, 'working');
    advance(QUICK_JOB_MS);
    send('Stop', 'main', 't2');
    advance(CODEX_STOP_GRACE_MS - 1);
    assert.equal(tracker.snapshot().state, 'working');
    send('Stop', 'main', 't2');
    const [done] = advance(1);
    assert.equal(done.kind, 'done');
    assert.equal(done.job.durationMs, QUICK_JOB_MS);
    send('Stop', 'main', 't2');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS), []);
    assert.equal(tracker.snapshot().jobs[0].durationMs, QUICK_JOB_MS);
});

test('Codex 在 Stop 之后继续执行、提问、中断或出错，都撤销待播完成', () => {
    for (const [name, expected] of [['PreToolUse','working'], ['PostToolUse','working'],
        ['PermissionRequest','waiting'], ['UserPromptSubmit','working'], ['Interrupt','idle'],
        ['SessionEnd','idle'], ['StopFailure','error']]) {
        const { tracker, start, advance, send } = scenario();
        start();
        advance(QUICK_JOB_MS);
        send('Stop');
        advance(50);
        send(name);
        assert.equal(tracker.nextStopDelay(), null);
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS), []);
        assert.equal(tracker.snapshot().state, expected, name);
    }
});

test('并行 Codex 只在最后一个会话结束时播报，等待确认也算活跃', () => {
    for (const wait of [true, false]) {
        const { tracker, send, start, advance } = scenario();
        start();
        start('second');
        if (wait) send('PermissionRequest', 'second');
        advance(20000);
        send('Stop');
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS), []);
        assert.equal(tracker.snapshot().state, wait ? 'waiting' : 'working');
        send('PostToolUse', 'second');
        send('Stop', 'second');
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS).map(a => a.job.id), ['second']);
        assert.equal(tracker.snapshot().state, 'done');
        start('third');
        send('Interrupt', 'third');
        assert.equal(tracker.snapshot().state, 'idle');
    }
});

test('Codex 同时结束只响一次，其他平台的活动不影响正常完成', () => {
    const { tracker, send, start, advance } = scenario();
    tracker.apply(hookToStatusEvent('workbuddy', { session_id:'w', hook_event_name:'UserPromptSubmit' }));
    start();
    start('second');
    advance(20000);
    send('Stop', 'second');
    send('Stop');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS).map(a => a.kind), ['done']);
    assert.equal(tracker.snapshot().activeCount, 1);
});

test('旧版通知对齐 thread-id 和 turn-id，短任务不因确认延迟而播放完成音', () => {
    const { tracker, start, advance } = scenario();
    start();
    advance(QUICK_JOB_MS - 1);
    const notify = id => tracker.apply(hookToStatusEvent('codex', {
        type: 'agent-turn-complete', 'thread-id': 'main', 'turn-id': id
    }));
    notify('different');
    assert.equal(tracker.nextStopDelay(), null);
    notify('t1');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS), []);
    assert.equal(tracker.snapshot().state, 'done');
});

test('气泡排队时再次检查同一条结果，避免在工作中或等待确认时补报旧完成', async () => {
    const { isCurrentCompletion, nextWorkAnnouncement, workBadgeModel } = await import('../renderer/work-lines.mjs');
    const old = { source:'Codex', key:'first', state:'done', finishedAt:100 };
    const queued = new Set(['done']);
    for (const state of ['working', 'waiting']) {
        const current = { source:'Codex', key:'second', state, startedAt:101, updatedAt:101 };
        const snapshot = {jobs:[old,current]};
        assert.equal(workBadgeModel(snapshot, 110).state, state);
        assert.equal(isCurrentCompletion(snapshot, old), false);
        assert.equal(nextWorkAnnouncement(queued, snapshot), null);
        assert.equal(nextWorkAnnouncement(queued, snapshot, { returned:true }), null);
    }
    assert.equal(isCurrentCompletion({jobs:[{...old, finishedAt:200}]}, old), false);
    assert.equal(isCurrentCompletion({jobs:[old]}, old), true);
});

test('没有轮次编号的旧版 Codex 仍可正常结束，同时保留异步提问保护', () => {
    const { tracker, send, start, advance } = scenario();
    start('main', null);
    advance(20000);
    send('PreToolUse', 'main', null, { tool_name:'request_user_input_async' });
    send('Stop', 'main', null);
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS), []);
    assert.equal(tracker.snapshot().state, 'waiting');
    send('UserPromptSubmit', 'main', null, { prompt:'<send_user_message_question_reply>[]' });
    send('Stop', 'main', null);
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS).map(a => a.kind), ['done']);
});
