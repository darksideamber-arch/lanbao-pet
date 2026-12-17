'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkTracker, hookToStatusEvent } = require('../work-status');
const { readChanges } = require('../codex-activity');
const { installHook, inspectHookStatus } = require('../hook-installer');

const session = '12345678-1234-5678-9abc-0123456789ab';
const turn = 'abcdef12-1234-5678-9abc-0123456789ab';
const hook = (name, tool, id) => hookToStatusEvent('codex', {
    hook_event_name:name, session_id:session, turn_id:turn, tool_name:tool, tool_use_id:id
});
function temp(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-confirm-'));
    t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
    return dir;
}
function item(payload, type = 'response_item') {
    return JSON.stringify({ timestamp:new Date().toISOString(), ordinal:42, type, payload }) + '\n';
}
const start = () => item({type:'task_started', turn_id:turn}, 'event_msg');
const ask = (id, async = true) => item({
    type:'function_call', name:async ? 'request_user_input_async' : 'request_user_input',
    arguments:JSON.stringify({questions:['private'.repeat(40000)]}), call_id:id
});
const output = id => item({type:'function_call_output', call_id:id, output:'private'});
const reply = id => item({type:'message', role:'user', content:[{type:'input_text',
    text:'<send_user_message_question_reply>\n' + JSON.stringify([{
        questionItemId:JSON.stringify(['request_user_input_async',id,0]), answer:'private'
    }]) + '\n</send_user_message_question_reply>'}]});

test('相邻审批分别提醒，重复审批不重响，无关工具结束不撤牌', () => {
    const tracker = createWorkTracker({now:() => 1000});
    tracker.apply(hook('UserPromptSubmit'));
    for (const id of [undefined, 'call_a']) {
        const approval = hook('PermissionRequest','Bash',id);
        const [first] = tracker.apply(approval);
        assert.equal(first.kind, 'waiting');
        assert.ok(first.waitId);
        assert.deepEqual(tracker.apply(approval), []);
        tracker.apply(hook('PostToolUse','Read','call_b'));
        if (id) tracker.apply(hook('PostToolUse','Bash','call_other'));
        assert.equal(tracker.snapshot().state, 'waiting');
        tracker.apply(hook('PostToolUse','Bash',id));
        assert.equal(tracker.snapshot().state, 'working');
        const [second] = tracker.apply(hook('PermissionRequest','Bash',id && 'call_next'));
        assert.equal(second.kind, 'waiting');
        assert.notEqual(second.waitId, first.waitId);
        tracker.apply(hook('PostToolUse','Bash',id && 'call_next'));
    }
});

test('同步提问在对应的工具返回时恢复，异步提问收到工具回执后继续等待', () => {
    const tracker = createWorkTracker();
    const tool = 'request_user_input';
    tracker.apply(hook('PreToolUse',tool,'call_one'));
    tracker.apply(hook('PostToolUse',tool,'call_two'));
    assert.equal(tracker.snapshot().state,'waiting');
    tracker.apply(hook('PostToolUse',tool,'call_one'));
    assert.equal(tracker.snapshot().state,'working');
    const asyncTool = tool + '_async';
    assert.equal(tracker.apply(hook('PreToolUse',asyncTool,'call_three'))[0].kind,'waiting');
    tracker.apply(hook('PostToolUse',asyncTool,'call_three'));
    tracker.apply(hook('PreToolUse','Read','call_four'));
    assert.equal(tracker.snapshot().state,'waiting');
    tracker.apply(hook('UserPromptSubmit'));
    assert.equal(tracker.snapshot().state,'working');
});

test('会话标记支持分块的长提问，忽略工具回执、文字示例和错配的回答，不传递正文', async t => {
    const file = path.join(temp(t),'events.jsonl');
    let cursor;
    const tracker = createWorkTracker();
    const events = [], notices = [];
    async function append(data) {
        fs.appendFileSync(file, data);
        cursor = await readChanges(file,session,cursor,e => {
            events.push(e);
            notices.push(...tracker.apply(e));
        });
    }
    await append(start() + item({type:'message',role:'user',content:[{type:'input_text',text:'request_user_input_async'}]}));
    const question = ask('call_first');
    await append(question.slice(0,-9));
    assert.equal(tracker.snapshot().state,'working');
    await append(question.slice(-9));
    assert.equal(tracker.snapshot().state,'waiting');
    assert.equal(tracker.snapshot().jobs[0].waitId,'call_first');
    assert.deepEqual(tracker.apply(hook('PreToolUse','request_user_input_async','call_first')),[]);
    await append(output('call_first') + reply('call_wrong'));
    assert.equal(tracker.snapshot().state,'waiting');
    await append(ask('call_second') + reply('call_first'));
    assert.equal(tracker.snapshot().jobs[0].waitId,'call_second');
    await append(reply('call_second'));
    assert.equal(tracker.snapshot().state,'working');
    await append(ask('call_sync',false) + output('call_sync'));
    assert.equal(tracker.snapshot().state,'working');
    assert.deepEqual(notices.filter(e => e.kind === 'waiting').map(e => e.waitId),['call_first','call_second','call_sync']);
    assert.doesNotMatch(JSON.stringify({events,notices,cursor}), /private/);
});

test('启动后只恢复尚未回答的问题，真实 Hook 与本地标记不会重复提醒', async t => {
    const file = path.join(temp(t),'events.jsonl');
    fs.writeFileSync(file,start() + ask('call_a') + reply('call_a') + ask('call_b'));
    const tracker = createWorkTracker();
    tracker.apply(hook('PreToolUse','request_user_input_async','call_b'));
    const events = [];
    const cursor = await readChanges(file,session,null,e => events.push(...tracker.apply(e)));
    assert.deepEqual(events,[]);
    assert.equal(tracker.snapshot().state,'waiting');
    fs.appendFileSync(file,reply('call_b'));
    await readChanges(file,session,cursor,e => tracker.apply(e));
    assert.equal(tracker.snapshot().state,'working');
});

test('Codex 已连接但缺少权限审批事件时提示更新', t => {
    const homeDir = temp(t);
    const hookPath = path.resolve(__dirname,'../hooks/lanbao-hook.sh');
    installHook('codex',{homeDir,hookPath});
    const status = inspectHookStatus('codex',{homeDir});
    assert.equal(status.needsUpdate,false);
    const data = JSON.parse(fs.readFileSync(status.configPath,'utf8'));
    delete data.hooks.PermissionRequest;
    fs.writeFileSync(status.configPath, JSON.stringify(data));
    assert.equal(inspectHookStatus('codex',{homeDir}).needsUpdate,true);
});

test('审批与提问同时挂起时，其他工具和局部答复不撤掉剩余请求，也不重响', () => {
    const tracker = createWorkTracker();
    const post = (event,tool,id) => tracker.apply(hook(event,tool,id));
    post('PreToolUse','request_user_input_async','call_q');
    post('PermissionRequest','Bash','call_p');
    post('PreToolUse','Read','call_other');
    post('PostToolUse','Read','call_other');
    assert.equal(tracker.snapshot().jobs[0].waitId,'call_p');
    assert.deepEqual(post('PostToolUse','Bash','call_p'),[]);
    assert.equal(tracker.snapshot().jobs[0].waitId,'call_q');
    const respond = call => hookToStatusEvent('codex',{
        hook_event_name:'UserPromptSubmit', session_id:session, turn_id:turn,
        prompt:JSON.parse(reply(call)).payload.content[0].text
    });
    tracker.apply(respond('call_other'));
    assert.equal(tracker.snapshot().state,'waiting');
    tracker.apply(respond('call_q'));
    assert.equal(tracker.snapshot().state,'working');
});

test('Hook 已处理的同步回复不被迟到的本地提问覆盖，同轮中断能清除混合来源的工作牌',async t => {
    const file = path.join(temp(t),'events.jsonl');
    const tracker = createWorkTracker();
    tracker.apply(hook('PreToolUse','request_user_input','call_q'));
    tracker.apply(hook('PostToolUse','request_user_input','call_q'));
    const notes = [];
    const receive = e => notes.push(...tracker.apply(e));
    fs.writeFileSync(file,start() + ask('call_q',false));
    let cursor = await readChanges(file, session, null, receive);
    assert.equal(tracker.snapshot().state,'working');
    assert.deepEqual(notes, []);
    fs.appendFileSync(file,output('call_q') + ask('call_next'));
    cursor = await readChanges(file,session,cursor,receive);
    tracker.apply(hook('PreToolUse','Bash','call_b'));
    assert.equal(tracker.snapshot().state,'waiting');
    fs.appendFileSync(file,item({type:'turn_aborted',turn_id:turn},'event_msg'));
    await readChanges(file,session,cursor,receive);
    assert.equal(tracker.snapshot().state,'idle');
});

test('工具名前有长加密字段时仍能识别提问，跨块跳过该字段，不传出内容', async t => {
    const file = path.join(temp(t),'events.jsonl');
    const events = [];
    fs.writeFileSync(file,start());
    let cursor = await readChanges(file,session,null,e => events.push(e));
    const line = item({type:'function_call', encrypted_content:'encrypted'.repeat(40000),
        status:'completed',id:'fc_test',name:'request_user_input_async',arguments:'{}',call_id:'call_test'});
    for (const chunk of [line.slice(0,120),line.slice(120,10000),line.slice(10000)]) {
        fs.appendFileSync(file,chunk);
        cursor = await readChanges(file,session,cursor,e => events.push(e));
        assert.doesNotMatch(JSON.stringify(cursor),/encryptedencrypted/);
    }
    assert.equal(events[1].waitId,'call_test');
    fs.appendFileSync(file,reply('call_test'));
    await readChanges(file,session,cursor,e => events.push(e));
    assert.equal(events[2].answerOnly,true);
    assert.doesNotMatch(JSON.stringify(events),/encrypted|private/);
});

test('系统漏发文件变化通知时仍能检测提问和回答，文件静止不刷新任务', async t => {
    const root = temp(t);
    const d = new Date();
    const day = [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('/');
    fs.mkdirSync(path.join(root,day),{recursive:true});
    const file = path.join(root,day,'rollout-2026-12-17T12-30-00-'+session+'.jsonl');
    fs.writeFileSync(file,start());
    t.mock.method(fs,'watch',()=>({on(){},close(){}}));
    const events = [];
    let touches = 0;
    const stop = require('../codex-activity').watchCodexActivity({
        root,onEvent:e=>events.push(e.state),onActivity:()=>touches++
    });
    t.after(stop);
    async function wait(count) {
        for(let i=0;i<35 && events.length<count;i++) await new Promise(resolve=>setTimeout(resolve,100));
        assert.equal(events.length,count);
    }
    await wait(1);
    fs.appendFileSync(file,ask('call_probe'));
    await wait(2);
    fs.appendFileSync(file,reply('call_probe'));
    await wait(3);
    await new Promise(resolve=>setTimeout(resolve,1100));
    assert.deepEqual(events,['working','waiting','working']);
    assert.equal(touches,3);
});
