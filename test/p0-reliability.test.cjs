const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const backup = require('../pet-backup');
const { saveSkin } = require('../skin-library');
const { normalizeSettings } = require('../settings');
const memory = require('../memory');
const { apiFailure, classifyChatError, API_HINTS } = require('../openclaw');
const { readChatResponse } = require('../chat-stream');
const { createWorkStatusService } = require('../work-status-service');
const { createWorkTracker, hookToStatusEvent, CODEX_STOP_GRACE_MS } = require('../work-status');
const { inspectHookStatus, installHook, hookHealth } = require('../hook-installer');

function isolate(t) {
    const old = process.env.LANBAO_DATA_DIR;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lanbao-p0-'));
    process.env.LANBAO_DATA_DIR = dir;
    memory.resetMemoryCache();
    t.after(() => {
        memory.resetMemoryCache();
        if (old === undefined) delete process.env.LANBAO_DATA_DIR;
        else process.env.LANBAO_DATA_DIR = old;
        fs.rmSync(dir,{recursive:true,force:true});
    });
    return dir;
}

test('接入诊断区分未配置、缺失脚本、首次等待、正常、安静和监听异常', t => {
    const homeDir = isolate(t);
    const status = () => inspectHookStatus('codex',{homeDir});
    const options = {enabled:true,running:true,lastAt:null};
    assert.equal(hookHealth(status(),options).text,'未接入');
    const hookPath = path.join(homeDir, "用户's 目录", 'lanbao-hook.sh');
    installHook('codex',{homeDir,hookPath});
    assert.equal(hookHealth(status(),options).level,'bad');
    fs.mkdirSync(path.dirname(hookPath));
    fs.writeFileSync(hookPath,'');
    assert.match(hookHealth(status(),options).text,/等待首次.*[/]hooks/);
    assert.doesNotMatch(hookHealth({...status(),tool:'claude-code'}, options).text,/[/]hooks/);
    assert.doesNotMatch(hookHealth(status(),{...options,lastAt:900},1000).text,/[/]hooks/);
    assert.equal(hookHealth(status(),{...options,lastAt:900},1000).level,'ok');
    assert.equal(hookHealth(status(),{...options,lastAt:900},201000).level,'idle');
    assert.equal(hookHealth(status(),{...options,running:false}).level,'bad');
    fs.writeFileSync(status().configPath,'{');
    assert.match(hookHealth(status(),options).text,/读取失败/);
});

test('只有识别出的 hook 计为通信，演示和手动测试不计入。大型回调可以正常结束', async t => {
    const service = createWorkStatusService({dataDir:isolate(t)});
    const {port} = await service.start({port:0});
    t.after(()=>service.stop());
    const send = (route,payload) => fetch('http://127.0.0.1:'+port+route,{
        method:'POST',headers:{'Content-Type':'application/json','X-Lanbao-Tool':'codex'},
        body:JSON.stringify(payload)
    });
    service.runDemo();
    await send('/status',{state:'working'});
    await send('/hook',{hook_event_name:'SessionStart'});
    assert.equal(service.lastHookAt('codex'),null);
    const body = {session_id:'thread',turn_id:'one',hook_event_name:'PreToolUse',tool_input:{description:'a'.repeat(40000)}};
    assert.equal((await send('/hook',body)).status,200);
    assert.ok(service.lastHookAt('codex')>0);
    assert.equal(service.lastHookAt('workbuddy'),null);
    assert.equal((await send('/hook',{...body,tool_input:'a'.repeat(1048576)})).status,413);
    await service.stop();
    assert.equal(service.lastHookAt('codex'),null);
});

test('旧的工具回调不能再开工，真实继续执行可恢复，打断后不复活', () => {
    let now=50000;
    const tracker=createWorkTracker({now:()=>now});
    const send=name=>tracker.apply(hookToStatusEvent('codex',{session_id:'main',turn_id:'a',hook_event_name:name}));
    send('UserPromptSubmit');
    now+=30000;
    send('Stop');
    now+=CODEX_STOP_GRACE_MS;
    assert.equal(tracker.flushStops()[0].kind,'done');
    send('PostToolUse');
    assert.equal(tracker.snapshot().state,'done');
    send('PreToolUse');
    assert.equal(tracker.snapshot().state,'working');
    send('Interrupt');
    send('PostToolUse');
    send('Stop');
    assert.equal(tracker.snapshot().state,'idle');
});

test('接口诊断区分余额、限流、模型、路径、鉴权和服务故障，不传递原始正文', () => {
    for (const [status,code,kind] of [
        [402,'','balance'],[429,'insufficient_quota','balance'],[429,'rate_limit_exceeded','rateLimit'],
        [404,'model_not_found','model'],[404,'','endpoint'],[401,'','authFailed'],[403,'forbidden','permission'],
        [400,'context_length_exceeded','tooLong'],[500,'','service'],[504,'','timeout'],[200,'余额不足','balance']
    ]) {
        const error=apiFailure(status,{error:{code,message:'private-service-body'}});
        assert.equal(classifyChatError(error),kind);
        assert.equal(error.message,API_HINTS[kind]);
        assert.doesNotMatch(error.message,/private-service-body/);
    }
});

test('HTTP 200 的 JSON 和流式错误也能正确识别，不能当作成功回复',async()=>{
    const raw=JSON.stringify({error:{code:'model_not_found',message:'private'}});
    for(const [mime,text] of [['application/json',raw],['text/event-stream','data: '+raw+'\n\n']]){
        const res=new Response(text,{headers:{'Content-Type':mime}});
        await assert.rejects(readChatResponse(res),e=>e.kind==='model' && !e.message.includes('private'));
    }
});

test('错过的年度提醒跨年补发，稍后提醒跨重启，已完成不影响下一年',t=>{
    isolate(t);
    const now=new Date(2028,0,1,0,3);
    memory.editMemory({content:'年度汇报',date:'2027-12-31',time:'18:00',annual:true});
    const first=memory.pendingCare(now);
    assert.match(first.message,/补提醒.*2027-12-31/);
    assert.ok(memory.markCareShown(first,now));
    assert.ok(memory.actOnCare(first,'snooze',now));
    assert.equal(memory.actOnCare(first,'complete',now),false);
    memory.resetMemoryCache();
    assert.equal(memory.pendingCare(new Date(+now+599999)),null);
    const next=new Date(+now+600000);
    const second=memory.pendingCare(next);
    assert.ok(memory.markCareShown(second,next));
    assert.ok(memory.actOnCare(second,'complete',next));
    memory.resetMemoryCache();
    assert.equal(memory.pendingCare(next),null);
    assert.ok(memory.pendingCare(new Date(2028,11,31,19)));
});

test('同日排在补提醒前面，超过七天不打扰，编辑后旧按钮失效',t=>{
    isolate(t);
    const now=new Date(2028,0,12,12);
    memory.editMemory({content:'旧事',date:'2028-01-04',time:'10:00'});
    assert.equal(memory.pendingCare(now),null);
    memory.editMemory({content:'七天前',date:'2028-01-05',time:'11:00'});
    const current=memory.editMemory({content:'今日开会',date:'2028-01-12',time:'11:30'});
    const first=memory.pendingCare(now);
    assert.equal(first.id,current.id);
    memory.markCareShown(first,now);
    memory.editMemory({...current,time:'13:00'});
    assert.equal(memory.actOnCare(first,'snooze',now),false);
    assert.match(memory.pendingCare(now).message,/七天前/);
});

function sample() {
    return {settings:normalizeSettings({petName:'小蓝',skinId:'小蓝',openAtLogin:true}),
        memory:memory.backupMemory(),chat:[{at:1000,user:'乌龙茶',assistant:'记住了'}]};
}

test('加密迁移保留记忆和皮肤，同名不同图另存，保留本机启动状态和凭据',async t=>{
    const root=isolate(t);
    memory.editMemory({content:'验收项目',date:'2028-01-12',time:'11:30'});
    const sprite=name=>fs.readFileSync(path.join(__dirname,'../assets/sprites',name));
    const dir=path.join(root,'skins');
    await saveSkin(dir,{name:'小蓝',files:{idle:sprite('pet_idle.webp')}});
    const copy=backup.snapshot(sample(),await backup.captureSkins(root));
    const seal=await backup.prepareSeal('secret-pass');
    const bytes=seal(copy);
    assert.ok(!bytes.includes(Buffer.from('乌龙茶')));
    assert.ok(!bytes.includes(Buffer.from('验收项目')));
    await assert.rejects(backup.decrypt(bytes,'wrong-pass'),/密码/);
    const corrupt=Buffer.from(bytes);
    corrupt[40]^=5;
    await assert.rejects(backup.decrypt(corrupt,'secret-pass'),/损坏/);
    const data=await backup.decrypt(bytes,'secret-pass');
    assert.ok(!('openAtLogin' in data.settings));
    await saveSkin(dir,{name:'小蓝',previous:'小蓝',files:{idle:sprite('pet_wait.webp')}});
    const config=path.join(root,'config.local.json');
    fs.writeFileSync(config,'keep-local-secret');
    const local=normalizeSettings({setupCompleted:true,openAtLogin:false});
    const tmp=await backup.stage(root,data,await backup.captureSkins(root),local);
    backup.commit(root,tmp);
    const restored=JSON.parse(fs.readFileSync(path.join(root,'settings.json')));
    assert.equal(restored.petName,'小蓝');
    assert.equal(restored.skinId,'小蓝 (2)');
    assert.equal(restored.setupCompleted,true);
    assert.equal(restored.openAtLogin,false);
    assert.equal(fs.readFileSync(config,'utf8'),'keep-local-secret');
    assert.equal((await backup.captureSkins(root)).length,2);
    memory.resetMemoryCache();
    assert.equal(memory.listMemories()[0].content,'验收项目');
    assert.equal(require('../chat-log').loadChatLog()[0].user,'乌龙茶');
    for(const name of ['settings','memory','chat-history']){
        const f=path.join(root,name+'.json');
        assert.deepEqual(fs.readFileSync(f),fs.readFileSync(f+'.bak'));
    }
});

test('恢复写入失败和上次断电均可完整回滚，重新启动也不覆盖原文件',async t=>{
    const root=isolate(t);
    const data=backup.snapshot(sample(),[]);
    const live=path.join(root,'settings.json');
    fs.writeFileSync(live,'original');
    const tmp=await backup.stage(root,data,[],{});
    const rename=fs.renameSync;
    try {
        fs.renameSync=(from,to)=>{
            if(to===path.join(root,'chat-history.json')) throw Error('模拟磁盘故障');
            return rename(from,to);
        };
        assert.throws(()=>backup.commit(root,tmp),/磁盘故障/);
    }finally{fs.renameSync=rename;}
    assert.equal(fs.readFileSync(live,'utf8'),'original');
    assert.equal(fs.existsSync(path.join(root,'memory.json')),false);
    const tx=path.join(root,'.lanbao-restoring');
    fs.renameSync(await backup.stage(root,data,[],{}),tx);
    fs.renameSync(live,path.join(tx,'old-settings.json'));
    fs.renameSync(path.join(tx,'settings.json'),live);
    backup.recover(root);
    backup.recover(root);
    assert.equal(fs.readFileSync(live,'utf8'),'original');
});

test('备份拒绝非法皮肤目录、错误的结构与不完整的设置',t=>{
    isolate(t);
    assert.throws(()=>backup.snapshot(sample(),[{id:'../bad',files:{idle:'x'}}]));
    assert.throws(()=>backup.snapshot({...sample(),chat:[{}]},[]));
    assert.throws(()=>backup.snapshot({...sample(),memory:[null]},[]));
});

test('旧版备份可恢复，固定内置外观与性格独立保留', async t=>{
    const root=isolate(t);
    const core=sample();
    core.settings.skinId='builtin:niuma';
    core.settings.petForm='caishen';
    const copy=backup.snapshot(core,[]);
    delete copy.settings.memoryCare;
    const seal=await backup.prepareSeal('secret-pass');
    const decoded=await backup.decrypt(seal(copy),'secret-pass');
    const tmp=await backup.stage(root,decoded,[],core.settings);
    const prefs=JSON.parse(fs.readFileSync(path.join(tmp,'settings.json')));
    assert.equal(prefs.skinId,'builtin:niuma');
    assert.equal(prefs.petForm,'caishen');
    assert.equal(prefs.memoryCare,true);
});
