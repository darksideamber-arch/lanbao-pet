const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkTracker, hookToStatusEvent, normalizeStatusEvent } = require('../work-status');

const hook = (name, payload, source = 'workbuddy') =>
    hookToStatusEvent(source, { hook_event_name: name, ...payload });

test('Hook 与直接上报识别相同的稳定编号，不把单次调用或对象当会话', () => {
    for (const field of ['session_id', 'thread_id', 'thread-id', 'conversationId', 'sessionId', 'threadId',
        'conversation_id', 'session-id', 'conversation-id', 'task_id', 'taskId', 'task-id']) {
        const payload = { [field]: ' abc ', source:'workbuddy', state:'working' };
        assert.equal(hook('UserPromptSubmit', payload).key, 'workbuddy\0abc');
        assert.equal(normalizeStatusEvent(payload).key, 'workbuddy\0abc');
    }
    const fields = { id:'direct', session_id:'session', thread_id:'thread', sessionId:'short', taskId:'task' };
    assert.equal(normalizeStatusEvent({ state:'working', ...fields }).id, 'direct');
    assert.equal(hook('PreToolUse', fields).id, 'session');
    assert.equal(hook('PreToolUse', {session_id:' ', threadId:0}).id, '0');
    assert.equal(hook('PreToolUse', {session_id:{}, sessionId:false, id:'event', call_id:'call', tool_use_id:'tool'}).id, 'default');
});

test('同一工具的多个会话各自保留任务名、审批和完成状态', () => {
    const tracker = createWorkTracker();
    const send = (name, fields) => tracker.apply(hook(name, fields));
    send('UserPromptSubmit', { sessionId:'a', taskName:'检查下载页', prompt:'先看页面上的按钮' });
    send('UserPromptSubmit', { sessionId:'b', lastUserInput:'整理周报' });
    send('PreToolUse', { session_id:'a', tool_name:'AskUserQuestion', title:'提问' });
    send('Stop', { sessionId:'b' });
    send('SessionEnd', { sessionId:'b' });
    const get = id => tracker.snapshot().jobs.find(job => job.id === id);
    assert.equal(get('a').state, 'waiting');
    assert.equal(get('a').task, '检查下载页');
    assert.equal(get('b').state, 'done');
    assert.equal(get('b').task, '整理周报');
    send('UserPromptSubmit', { sessionId:'a', prompt:'选第一项' });
    assert.equal(get('a').state, 'working');
    assert.equal(get('a').task, '检查下载页');
    send('SessionEnd', { sessionId:'a' });
    assert.equal(get('a'), undefined);
});

test('新一轮开始后，旧轮次的结束、失败和中断不会影响新任务', () => {
    for (const source of ['workbuddy','claude-code','deepseek-harness']) {
        const tracker = createWorkTracker();
        const send = (name, fields) => tracker.apply(hook(name, { conversation_id:'shared', ...fields }, source));
        send('UserPromptSubmit', { turn_id:'1', task_title:'第一次' });
        send('UserPromptSubmit', { turnId:'2', title:'第二次' });
        for (const name of ['Stop','StopFailure','Interrupt','SessionEnd']) send(name, { 'turn-id':'1' });
        const [job] = tracker.snapshot().jobs;
        assert.equal(job.state,'working');
        assert.equal(job.task,'第二次');
        send('Stop', { turnId:'2' });
        assert.equal(tracker.snapshot().state,'done');
    }
});

test('直接状态上报兼容任务名与轮次别名，工具参数不成为标题', () => {
    const tracker = createWorkTracker();
    const send = (state, fields) => tracker.apply(normalizeStatusEvent({source:'workbuddy',taskId:'id',state,...fields}));
    send('working', { turnId:'one', task_name:'第一轮' });
    send('working', { turn_id:'two', taskTitle:'新任务' });
    send('done', { turnId:'one' });
    const [job] = tracker.snapshot().jobs;
    assert.equal(job.state,'working');
    assert.equal(job.task,'新任务');
    assert.equal(hook('PreToolUse', { taskId:'1', taskName:'下载检查', tool_name:'Read' }).task, '下载检查');
    assert.equal(hook('PreToolUse', { taskId:'2', title:'工具名', tool_input:{task:'参数内容'} }).task, '');
});

test('不同平台可以复用同一会话、轮次和工具编号，确认与结束只影响各自的任务', () => {
    const tracker = createWorkTracker();
    const send = (source,name,fields={}) => tracker.apply(hook(name,{
        sessionId:'shared', turnId:'same-turn', tool_use_id:'same-call', ...fields
    },source));
    const jobs = () => Object.fromEntries(tracker.snapshot({forBadge:true}).jobs.map(j=>[j.source,[j.task,j.state]]));
    send('codex','UserPromptSubmit',{prompt:'检查官网'});
    send('workbuddy','UserPromptSubmit',{prompt:'制作周报'});
    send('claude-code','UserPromptSubmit',{prompt:'整理附件'});
    send('codex','PermissionRequest',{tool_name:'Read'});
    send('workbuddy','PreToolUse',{tool_name:'AskUserQuestion'});
    send('claude-code','Stop');
    send('claude-code','SessionEnd');
    assert.deepEqual(jobs(),{
        Codex:['检查官网','waiting'], WorkBuddy:['制作周报','waiting'], 'Claude Code':['整理附件','done']
    });
    send('codex','PostToolUse',{tool_name:'Read'});
    send('workbuddy','UserPromptSubmit',{prompt:'选择第一项'});
    send('workbuddy','Stop');
    assert.deepEqual(jobs(),{
        Codex:['检查官网','working'], WorkBuddy:['制作周报','done'], 'Claude Code':['整理附件','done']
    });
    assert.equal(tracker.snapshot().activeCount,1);
    assert.ok(tracker.snapshot().jobs.every(j=>!('badgeResult' in j)));
});

test('一个平台先结束时保留同批结果，全部完成后新一批不再显示旧行', () => {
    let now = 1000;
    const tracker = createWorkTracker({now:()=>now});
    const send = (source,id,state) => tracker.apply(normalizeStatusEvent({source,id,state,task:source+id}));
    const visible = () => tracker.snapshot({forBadge:true}).jobs;
    send('workbuddy','a','working');
    send('workbuddy','b','working');
    send('claude-code','a','working');
    send('workbuddy','a','done');
    send('workbuddy','b','done');
    now += 12 * 60 * 1000;
    tracker.tick();
    assert.equal(visible().filter(j=>j.source==='WorkBuddy' && j.badgeResult).length,2);
    send('claude-code','a','done');
    assert.equal(visible().filter(j=>j.state==='done' && j.badgeResult).length,3);
    send('codex','a','working');
    assert.deepEqual(visible().map(j=>[j.source,j.id,j.state]),[['Codex','a','working']]);
});
