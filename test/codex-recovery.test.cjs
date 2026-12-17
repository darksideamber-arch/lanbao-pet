'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readChanges } = require('../codex-activity');
const { STALE_AFTER_MS } = require('../work-status');

const id = '12345678-1234-5678-9abc-0123456789ab';
const current = '01234567-aaaa-bbbb-cccc-123456789012';
const previous = '01234567-aaaa-bbbb-cccc-123456789013';
const marker = (type, turn_id = current, time = Date.now()) =>
    JSON.stringify({ timestamp:new Date(time).toISOString(), type:'event_msg', payload:{type,turn_id} }) + '\n';

function sample(t, text, age = 0) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'blumi-recovery-'));
    t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
    const file = path.join(dir,'test.jsonl');
    fs.writeFileSync(file,text);
    const date = new Date(Date.now() - age);
    fs.utimesSync(file,date,date);
    const events = [];
    const read = cursor => readChanges(file,id,cursor,event => events.push(event));
    return {file, events, read};
}

test('重启能找回安静超过两分钟的任务，保留原有开始时间',async t=>{
    const start = Date.now()-10*60000;
    const {file, events, read} = sample(t,marker('task_started',current,start),3*60000);
    const cursor = await read();
    fs.appendFileSync(file,marker('token_count'));
    await read(cursor);
    assert.deepEqual(events.map(e=>[e.state,e.turnId,e.startedAt]),[['working',current,start]]);
});

test('失联任务不回放，重新追加普通事件后才恢复，历史结束不重播',async t=>{
    for (const ended of [true,false]) {
        const {file, events, read} = sample(t,marker('task_started')+(ended?marker('task_complete'):''),STALE_AFTER_MS+60000);
        const cursor = await read();
        assert.equal(cursor.header,'dormant');
        assert.deepEqual(events,[]);
        fs.appendFileSync(file,marker('token_count'));
        await read(cursor);
        assert.deepEqual(events.map(e=>e.state),ended ? [] : ['working']);
    }
});

test('启动扫描时上一轮迟到的完成或中断不会遮住新任务',async t=>{
    for (const type of ['task_complete','turn_aborted']) {
        const {events, read} = sample(t,marker('task_started',previous)+marker('task_started')+marker(type,previous));
        await read();
        assert.deepEqual(events.map(e=>[e.state,e.turnId]),[['working',current]]);
    }
});

test('长任务开始在最近 32 MiB 之外且标记跨块时可恢复，并保留待确认请求',async t=>{
    const ask = JSON.stringify({timestamp:new Date().toISOString(),type:'response_item',
        payload:{type:'function_call',name:'request_user_input_async',call_id:'call_demo',arguments:'{}'}})+'\n';
    const prefix = marker('task_complete',previous);
    const {file,events,read} = sample(t,prefix+marker('task_started'));
    // 用稀疏文件模拟很长的一行，让标记落在反向读取的块边界上。
    fs.truncateSync(file,Buffer.byteLength(prefix)+32*1024*1024+256*1024+16-Buffer.byteLength(ask)-1);
    fs.appendFileSync(file,'\n'+ask);
    const cursor = await read();
    assert.equal(cursor.turn,current);
    assert.deepEqual(events.map(e=>[e.state,e.waitId]),[['waiting','call_demo']]);
});

test('回看有上限，已关闭的轮次、派生任务不会恢复',async t=>{
    const meta = JSON.stringify({type:'session_meta',payload:{source:{subagent:{thread_spawn:{}}}}})+'\n';
    for (const [prefix,mb] of [[marker('task_started')+marker('task_complete'),33],
        [marker('task_started'),129],[meta+marker('task_started'),33]]) {
        const {file,events,read} = sample(t,prefix);
        fs.truncateSync(file,mb*1024*1024);
        fs.appendFileSync(file,'\n');
        const cursor = await read();
        assert.equal(Boolean(cursor.turn),false);
        assert.deepEqual(events,[]);
    }
});
