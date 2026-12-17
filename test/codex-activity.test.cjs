const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {readChanges, readMarker, watchCodexActivity} = require('../codex-activity');
const {createWorkTracker, hookToStatusEvent} = require('../work-status');
const id = '01234567-aaaa-bbbb-cccc-123456789012';
const turn = '01234567-aaaa-bbbb-cccc-123456789013';
const row = (type, turnId = turn) => JSON.stringify({ timestamp:new Date().toISOString(), ordinal:21,
    type:'event_msg', payload:{type, turn_id:turnId, last_agent_message:'测试私密正文'} })+'\n';
function sample(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'lanbao-codex-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const dir = path.join(root,'2025','01','15');
    fs.mkdirSync(dir,{recursive:true});
    return {root,file:path.join(dir,'rollout-2025-01-15T11-10-40-'+id+'.jsonl')};
}
test('只识别真实行首任务标记，跳过历史完成任务、正文和半行', async t=>{
    const {file} = sample(t);
    const received = [];
    const read = cursor=>readChanges(file,id,cursor,e=>received.push(e));
    fs.writeFileSync(file,row('task_started')+row('task_complete')+JSON.stringify({text:row('task_started')})+'\n');
    let cursor = await read();
    assert.equal(received.length,0);
    const line = row('task_started');
    fs.appendFileSync(file,line.slice(0,90));
    cursor = await read(cursor);
    assert.equal(received.length,0);
    fs.appendFileSync(file,line.slice(90)+row('token_count')+row('turn_aborted'));
    await read(cursor);
    assert.deepEqual(received.map(e=>e.state), ['working','clear']);
    assert.equal(JSON.stringify(received).includes('私密正文'),false);
});
test('监测旧会话的新写入，停止后不再跟踪',async t=>{
    const {root,file} = sample(t);
    fs.writeFileSync(file,'');
    const events = [];
    const stop = watchCodexActivity({root,onEvent:e=>events.push(e.state)});
    t.after(stop);
    const wait = async count=>{
        for (let i=0;i<60 && events.length<count;i++) await new Promise(r=>setTimeout(r,100));
        assert.equal(events.length,count);
    };
    // macOS 的目录监听异步注册；模拟已运行中的应用收到旧会话新任务。
    await new Promise(r=>setTimeout(r,500));
    fs.appendFileSync(file,row('task_started'));
    await wait(1);
    fs.appendFileSync(file,row('task_complete'));
    await wait(2);
    stop();
    fs.appendFileSync(file,row('task_started'));
    await new Promise(r=>setTimeout(r,500));
    assert.deepEqual(events,['working','done']);
});
test('同一轮 Hook 和本地标记不重复、不覆盖等待授权、不误报完成',()=>{
    const tracker=createWorkTracker();
    const apply=type=>tracker.apply(readMarker(row(type),id));
    assert.equal(apply('task_started').length,1);
    const hook=name=>tracker.apply(hookToStatusEvent('codex',{hook_event_name:name,session_id:id,turn_id:turn}));
    assert.equal(hook('UserPromptSubmit').length,0);
    hook('PermissionRequest');
    apply('task_started');
    apply('task_complete');
    tracker.clearLocalActivity();
    assert.equal(tracker.snapshot().state,'waiting');
    hook('Interrupt');
    assert.equal(tracker.snapshot().state,'idle');
    apply('task_started');
    assert.equal(tracker.snapshot().state,'idle');
});
test('旧轮次结束不能清除新轮次，关闭本地检测只清备用工作牌',()=>{
    const tracker=createWorkTracker();
    tracker.apply(readMarker(row('task_started'),id));
    tracker.apply(readMarker(row('task_started',id),id));
    tracker.apply(readMarker(row('task_complete'),id));
    assert.equal(tracker.snapshot().state,'working');
    tracker.clearLocalActivity();
    assert.equal(tracker.snapshot().state,'idle');
});

test('主任务保留真实开始时间和独立结束标志，恢复时不从当前时间重新计时',async t=>{
    const {file} = sample(t);
    const startedAt = Date.now()-60000;
    const start = JSON.stringify({...JSON.parse(row('task_started')),timestamp:new Date(startedAt).toISOString()})+'\n';
    const meta = JSON.stringify({type:'session_meta',payload:{source:'desktop'}})+'\n';
    fs.writeFileSync(file,meta+start);
    const events = [];
    const cursor = await readChanges(file,id,null,e=>events.push(e));
    fs.appendFileSync(file,row('task_complete'));
    await readChanges(file,id,cursor,e=>events.push(e));
    assert.equal(events[0].startedAt,startedAt);
    assert.deepEqual(events.map(e=>[e.state,e.independent]),[['working',true],['done',true]]);
});

test('只按首行元数据排除派生任务，半行、追加、替换和主会话复用都不串线',async t=>{
    const {file} = sample(t);
    const events = [];
    const read = cursor=>readChanges(file,id,cursor,e=>events.push(e.state));
    const meta = JSON.stringify({type:'session_meta',payload:{reserved:'x'.repeat(1024),
        source:{subagent:{thread_spawn:{parent_thread_id:turn}}}}})+'\n';
    fs.writeFileSync(file,meta.slice(0,900));
    let cursor = await read();
    fs.appendFileSync(file,meta.slice(900)+row('task_started'));
    cursor = await read(cursor);
    fs.appendFileSync(file,row('task_complete')+row('task_started',id));
    cursor = await read(cursor);
    assert.deepEqual(events,[]);
    assert.doesNotMatch(JSON.stringify(cursor),/私密正文|parent_thread_id|xxxx/);
    fs.writeFileSync(file,JSON.stringify({type:'session_meta',payload:{source:'desktop'}})+'\n'+row('task_started'));
    cursor = await read(cursor);
    fs.appendFileSync(file,meta+row('task_complete'));
    await read(cursor);
    assert.deepEqual(events,['working','done']);
});

test('目录通知丢失时，休眠会话下一轮和新增文件都能恢复，停止后不再上报',async t=>{
    const {root,file} = sample(t);
    const d = new Date();
    const dir = path.join(root,String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
    fs.mkdirSync(dir,{recursive:true});
    const original = path.join(dir,path.basename(file));
    const next = original.replace(id,turn);
    fs.writeFileSync(original,row('task_started')+row('task_complete'));
    t.mock.method(fs,'watch',()=>({on(){},close(){}}));
    const events = [];
    let touches = 0;
    const stop = watchCodexActivity({root,onEvent:e=>events.push([e.id,e.state]),onActivity:()=>touches++});
    t.after(stop);
    const wait = async condition=>{
        for(let i=0;i<55 && !condition();i++) await new Promise(r=>setTimeout(r,100));
        assert.ok(condition(),JSON.stringify(events));
    };
    await wait(()=>touches===1);
    assert.deepEqual(events,[]);
    fs.appendFileSync(original,row('task_started',id));
    await wait(()=>events.length===1);
    fs.appendFileSync(original,row('task_complete',id));
    await wait(()=>events.length===2);
    fs.writeFileSync(next,row('task_started'));
    await wait(()=>events.length===3);
    assert.deepEqual(events,[[id,'working'],[id,'done'],[turn,'working']]);
    stop();
    fs.appendFileSync(next,row('task_complete'));
    await new Promise(r=>setTimeout(r,1200));
    assert.equal(events.length,3);
    assert.equal(touches,4);
});

test('启动时已休眠的聊天恢复写入时只上报新一轮，不回放旧任务',async t=>{
    const {file} = sample(t);
    fs.writeFileSync(file,row('task_started')+row('task_complete'));
    const old = new Date(Date.now()-10*60000);
    fs.utimesSync(file,old,old);
    const events=[];
    const cursor=await readChanges(file,id,null,e=>events.push(e.state));
    assert.deepEqual(events,[]);
    fs.appendFileSync(file,row('task_started',id)+row('task_complete',id));
    await readChanges(file,id,cursor,e=>events.push(e.state));
    assert.deepEqual(events,['working','done']);
});

const item = (payload,type='response_item') => JSON.stringify({
    timestamp:new Date().toISOString(),ordinal:4,type,payload
})+'\n';
const message = (text,role='user') => item({type:'message',id:'msg_test',role,content:[{type:'input_text',text}]});
const userMessage = message => item({type:'user_message',message},'event_msg');
const ask = item({type:'function_call',name:'request_user_input_async',arguments:'{}',call_id:'call_test'});
const answer = message('<send_user_message_question_reply>\n[{"answer":"私密答案"}]\n</send_user_message_question_reply>');

test('恢复只取当轮第一条真实请求的前十个字，不把标题写进状态接口或任务正文',async t=>{
    const {file} = sample(t);
    fs.writeFileSync(file,row('task_started',id)+message('上轮任务')+row('task_complete',id)+
        row('task_started')+message('<environment_context>附加信息</environment_context>')+
        message('助手的消息','assistant')+message('<external_codex_apps_open_page>{}</external_codex_apps_open_page>')+
        userMessage('sk-private')+message('# Files mentioned by the user:\n/Users/example/file\n## My request:\n请帮我修复蓝宝工作牌私密正文')+
        userMessage('下一条不应覆盖')+message('x'.repeat(300000)));
    const events = [];
    const cursor = await readChanges(file,id,null,event=>events.push(event));
    assert.equal(events.length,1);
    assert.equal(events[0].state,'working');
    assert.equal(events[0].titleOnly,undefined);
    assert.equal(events[0].badgeTitle,'请帮我修复蓝宝工作牌');
    assert.equal(events[0].task,'');
    assert.equal(events[0].detail,'');
    const tracker = createWorkTracker();
    const notices = tracker.apply(events[0]);
    assert.equal(tracker.snapshot({forBadge:true}).jobs[0].badgeTitle,events[0].badgeTitle);
    assert.doesNotMatch(JSON.stringify([tracker.snapshot(),notices]),/请帮我|badgeTitle/);
    assert.doesNotMatch(JSON.stringify([cursor,events]),/私密|上轮|助手|附加信息|sk-private|Users|下一条/);
});

test('增量标题支持分段 UTF-8 及 JSON 转义，答复不改名，下一轮重新取名',async t=>{
    const {file} = sample(t);
    const events = [];
    let cursor;
    async function append(data) {
        fs.appendFileSync(file,data);
        cursor=await readChanges(file,id,cursor,e=>events.push(e));
    }
    await append(row('task_started'));
    const line = Buffer.from(userMessage('查"文档"🧑‍💻项目状态私密正文'+'长'.repeat(3000)).replace('文','\\u6587'));
    const split = line.indexOf('🧑') + 1;
    await append(line.subarray(0,split));
    assert.equal(events.length,1);
    await append(line.subarray(split));
    assert.equal(events[1].badgeTitle,'查"文档"🧑‍💻项目状态');
    assert.equal(events[1].titleOnly,true);
    assert.equal(events[1].turnId,turn);
    assert.equal(events[1].startedAt,events[0].startedAt);
    await append(ask+answer+message('换一个名字'));
    assert.equal(events[2].badgeTitle,events[1].badgeTitle);
    assert.equal(events[3].answerOnly,true);
    assert.equal(events.length,4);
    await append(row('task_complete')+row('task_started',id)+message('制作演示视频'));
    assert.equal(events.at(-1).badgeTitle,'制作演示视频');
    assert.equal(events.at(-1).turnId,id);
    assert.doesNotMatch(JSON.stringify([events,cursor]),/私密|换一个名字|长长/);
});

test('恢复待确认及已答复的任务保留短名，缺少标题时也不会显示回答内容',async t=>{
    const {file} = sample(t);
    async function recover(data) {
        fs.writeFileSync(file,row('task_started')+data);
        const received = [];
        await readChanges(file,id,null,e=>received.push(e));
        assert.equal(received.length,1);
        assert.doesNotMatch(JSON.stringify(received),/私密答案/);
        return received[0];
    }
    const waiting = await recover(message('设计设置页')+ask);
    assert.equal(waiting.state,'waiting');
    assert.equal(waiting.badgeTitle,'设计设置页');
    const resumed = await recover(message('设计设置页')+ask+answer);
    assert.equal(resumed.state,'working');
    assert.equal(resumed.badgeTitle,'设计设置页');
    const anonymous = await recover(ask+answer);
    assert.equal(anonymous.state,'working');
    assert.equal(anonymous.badgeTitle,undefined);
});

test('跨日期重启找回两个并行主聊天，漏掉目录事件也能恢复旧聊天且不重播完成',async t=>{
    const {root,file}=sample(t);
    const d=new Date();
    const today=path.join(root,String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
    fs.mkdirSync(today,{recursive:true});
    const current=path.join(today,path.basename(file).replace(id,turn));
    const third='01234567-aaaa-bbbb-cccc-123456789014';
    const dormant=file.replace(id,third);
    fs.writeFileSync(file,row('task_started',id));
    fs.writeFileSync(current,row('task_started',turn));
    fs.writeFileSync(dormant,row('task_started',third)+row('task_complete',third));
    const old=new Date(Date.now()-60*60000);
    fs.utimesSync(dormant,old,old);
    t.mock.method(fs,'watch',()=>({on(){},close(){}}));
    const received=[];
    const stop=watchCodexActivity({root,onEvent:e=>received.push([e.id,e.state])});
    t.after(stop);
    async function wait(count) {
        for(let n=0;n<60 && received.length<count;n++) await new Promise(resolve=>setTimeout(resolve,100));
        assert.equal(received.length,count,JSON.stringify(received));
    }
    await wait(2);
    assert.deepEqual(received.slice().sort(),[[id,'working'],[turn,'working']]);
    fs.appendFileSync(file,row('task_complete',id));
    await wait(3);
    assert.deepEqual(received[2],[id,'done']);
    fs.appendFileSync(dormant,row('task_started',turn));
    await wait(4);
    assert.deepEqual(received[3],[third,'working']);
    stop();
    const recovered=[];
    const restart=watchCodexActivity({root,onEvent:e=>recovered.push([e.id,e.state])});
    t.after(restart);
    for(let n=0;n<40 && recovered.length<2;n++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.deepEqual(recovered.sort(),[[turn,'working'],[third,'working']]);
});
