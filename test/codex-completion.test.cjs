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

function local(state, id='main', turnId='t1', extra={}) {
    const {normalizeStatusEvent} = require('../work-status');
    return { ...normalizeStatusEvent({state, source:'codex', id}), localActivity:true, independent:true,
        turnId, questionResolved:state === 'working', ...extra };
}

test('独立聊天可以分别提示完成，保持其他任务工作或待确认，不重复响',()=>{
    for (const wait of [true,false]) {
        const {tracker,advance,send} = scenario();
        tracker.apply(local('working'));
        tracker.apply(local('working','second'));
        if (wait) send('PermissionRequest','second');
        advance(20000);
        tracker.apply(local('done'));
        send('Stop');
        const [one] = advance(CODEX_STOP_GRACE_MS);
        assert.equal(one.kind,'done');
        assert.equal(one.job.partialDone,true);
        assert.equal(one.job.id,'main');
        assert.equal(tracker.snapshot().state,wait?'waiting':'working');
        assert.equal(tracker.snapshot().activeCount,1);
        tracker.apply(local('done'));
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS),[]);
        if (wait) send('PostToolUse','second');
        tracker.apply(local('done','second'));
        const [last] = advance(CODEX_STOP_GRACE_MS);
        assert.equal(last.kind,'done');
        assert.equal(last.job.id,'second');
        assert.equal(last.job.partialDone,undefined);
        assert.equal(tracker.snapshot().state,'done');
    }
});

test('混合来源可以用本地完成标记补齐缺少的 Stop，同轮重复结束只播一次',()=>{
    for (const source of ['localFirst','legacyHook','hookFirst']) {
        const {tracker,advance,send,start} = scenario();
        if (source !== 'localFirst') start('main',source === 'legacyHook' ? null : 't1');
        tracker.apply(local('working'));
        send('PreToolUse');
        advance(20000);
        if (source === 'hookFirst') send('Stop');
        assert.deepEqual(tracker.apply(local('done')),[]);
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS-1),[]);
        assert.deepEqual(advance(1).map(a=>a.kind),['done']);
        send('Stop');
        tracker.apply(local('done'));
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS),[]);
    }
});

test('审批未解决、继续工作或被打断时不能误报本地完成',()=>{
    for (const action of ['PermissionRequest','PreToolUse','Interrupt']) {
        const {tracker,advance,send} = scenario();
        tracker.apply(local('working'));
        advance(20000);
        tracker.apply(local('done'));
        advance(50);
        send(action);
        if (action==='PermissionRequest') {
            send('Stop');
            tracker.apply(local('done'));
        }
        assert.deepEqual(advance(CODEX_STOP_GRACE_MS),[]);
        assert.equal(tracker.snapshot().state,action==='PermissionRequest'?'waiting':action==='PreToolUse'?'working':'idle');
    }
});

test('同轮本地恢复保留原始计时，连续两轮各有一次开工与完成',()=>{
    const {tracker,advance} = scenario();
    advance(90000);
    for (const turnId of ['t1','t2']) {
        const [start]=tracker.apply(local('working','main',turnId,{startedAt:1000}));
        assert.equal(start.kind,'start');
        tracker.apply(local('done','main',turnId));
        const [notice]=advance(CODEX_STOP_GRACE_MS);
        assert.equal(notice.kind,'done');
        assert.ok(notice.job.durationMs>=90000);
    }
});

test('只有旧 Hook 时，长任务的完成提示不会被最后的短任务吞掉',()=>{
    const {start,send,advance}=scenario();
    start();
    advance(60000);
    start('second');
    advance(1000);
    send('Stop');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS),[]);
    send('Stop','second');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS).map(a=>a.kind),['done']);
});

test('本地结束不依赖下一次 HTTP 才能触发完成通知',async t=>{
    const {createStatusServer} = require('../status-server');
    const tracker = createWorkTracker();
    const notices = [];
    const server = createStatusServer({port:0,tracker,onAnnouncement:a=>notices.push(a.kind)});
    await server.start();
    t.after(()=>server.stop());
    server.receiveEvent(local('working'));
    server.receiveEvent(local('done'));
    assert.deepEqual(notices,['start']);
    for (let i=0;i<50 && notices.length<2;i++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.deepEqual(notices,['start','done']);
    assert.equal(tracker.snapshot().state,'done');
});

test('并行中的已完成任务不会因新聊天或结果超时而被提前删除，下一批不保留旧任务',()=>{
    const {tracker,advance}=scenario();
    const start = id => tracker.apply(local('working',id,'t1',{badgeTitle:'任务'+id}));
    const finish = id => {tracker.apply(local('done',id));advance(CODEX_STOP_GRACE_MS);};
    start('A');start('B');start('C');finish('A');
    start('D');
    advance(11*60*1000);
    const rows=()=>tracker.snapshot({forBadge:true}).jobs;
    assert.deepEqual(rows().map(j=>j.badgeTitle),['任务A','任务B','任务C','任务D']);
    assert.equal(rows()[0].state,'done');
    assert.equal(tracker.snapshot().activeCount,3);
    finish('B');finish('C');finish('D');
    assert.equal(rows().length,4);
    assert.ok(rows().every(j=>j.state==='done'));
    start('E');
    assert.deepEqual(rows().map(j=>j.badgeTitle),['任务E']);
});

test('Hook 合并完成音效时仍显示各行，任务短标题不会重置待审批状态',()=>{
    const {tracker,advance,start,send}=scenario();
    start('A');start('B');
    send('PermissionRequest','B');
    tracker.apply(local('working','B','t1',{titleOnly:true,badgeTitle:'更新官网'}));
    advance(20000);
    send('Stop','A');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS),[]);
    const snap=tracker.snapshot({forBadge:true});
    assert.equal(snap.activeCount,1);
    assert.deepEqual(snap.jobs.map(j=>j.state),['done','waiting']);
    assert.equal(snap.jobs[1].badgeTitle,'更新官网');
    assert.equal(tracker.snapshot().jobs[1].badgeTitle,undefined);
    send('PostToolUse','B');
    send('Stop','B');
    assert.deepEqual(advance(CODEX_STOP_GRACE_MS).map(a=>a.kind),['done']);
    assert.equal(tracker.snapshot().jobs.length,2);
});
