const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJournal, dayKey, threadUrl, createRecap } = require('../work-desk');
const { createWorkTracker, normalizeStatusEvent } = require('../work-status');
const { encodePack, decodePack, normalizeRole } = require('../role-studio');
const { normalizeSettings, AIMIR_PROMPT } = require('../settings');
const { saveSkin } = require('../skin-library');

const role = {name:'艾米尔', skinId:'艾米尔', petForm:'lanbao', chatPersona:AIMIR_PROMPT,
    roleLines:{done:'{source} 出锅了',pet:'你好'},soundPicks:{done:''}};
test('角色包往返携带五态图、台词和音色，不含私有配置', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'blumi-studio-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const files = Object.fromEntries(['idle','serve','eat','sleep','coffee'].map(k=>[k,fs.readFileSync(path.join(__dirname,'../docs/aimir/'+k+'.webp'))]));
    await saveSkin(root,{name:role.skinId,files});
    const text = await encodePack({...role,apiKey:'never-export',memory:'never-export',petName:'never-export'},root);
    assert(!text.includes('never-export'));
    const result = decodePack(text);
    assert.deepEqual(result.files, files);
    assert.equal(result.role.skinId,'');
    assert.equal(result.role.soundPicks.done,'');
    assert.deepEqual(result.role.roleLines,role.roleLines);
    assert.equal(result.role.chatPersona,AIMIR_PROMPT);
});
test('导入拒绝本机引用、路径、非图片和未知状态', async () => {
    const p = JSON.parse(await encodePack({...role,skinId:'builtin:niuma'}));
    assert.equal(decodePack(JSON.stringify(p)).role.skinId,'builtin:niuma');
    assert.throws(()=>normalizeRole({...role,name:'../demo'}));
    assert.throws(()=>decodePack(JSON.stringify({...p,role})));
    for (const images of [{idle:'YQ=='},{script:'YQ=='},{'../idle':'YQ=='}]) {
        assert.throws(()=>decodePack(JSON.stringify({...p,images})));
    }
    assert.throws(()=>decodePack(JSON.stringify({...p,version:99})));
});
test('切换角色不改变提醒与音量偏好，自定义工作台词支持工具名', async () => {
    const s = normalizeSettings({...role,roles:[role],soundVolume:0.26,reminderEnabled:false});
    assert.equal(s.soundVolume,0.26);
    assert.equal(s.reminderEnabled,false);
    assert.deepEqual(normalizeSettings(s).roles,s.roles);
    const {buildWorkLine} = await import('../renderer/work-lines.mjs');
    assert.equal(buildWorkLine({},'done',{jobs:[{state:'done',source:'Codex',finishedAt:30}]},{roleLines:s.roleLines,now:30}),'Codex 出锅了');
});
test('日报记录短任务、去重确认和结束、排除演示，不保存标题和 ID', () => {
    let now = Date.now(), file;
    const journal = createJournal({now:()=>now,read:()=>({}),write:(_,d)=>{file=JSON.stringify(d);}});
    const tracker = createWorkTracker({now:()=>now,onMetric:journal.record});
    function send(state,id='secret-id') {
        tracker.apply(normalizeStatusEvent({id,source:'claude-code',state,task:'secret-title'}));
        now += 100;
    }
    for (const state of ['working','waiting','waiting','working','done','done']) send(state);
    send('working','lanbao-demo'); send('error','lanbao-demo');
    assert.deepEqual(journal.report().total,{done:1,error:0,waiting:1,elapsed:400,timed:1});
    assert(!file.includes('secret'));
    assert.equal(createJournal({read:()=>JSON.parse(file)}).report().total.done,1);
});
test('日报用本地结束日归档，并行分别计时，最多保留 30 天，可清空',()=>{
    let now = new Date(2026,1,1,0,2).getTime(), disk;
    const j = createJournal({now:()=>now,read:()=>({}),write:(_,rows)=>{disk=structuredClone(rows);}});
    const job = {source:{key:'custom-title'},state:'done',updatedAt:now,startedAt:now-200000,finishedAt:now};
    j.record(job); j.record(job);
    assert.equal(j.report().total.elapsed,400000);
    assert.equal(j.report(dayKey(now-200000)).total.done,0);
    assert(!JSON.stringify(disk).includes('custom-title'));
    now = new Date(2026,2,3,0,2).getTime();
    assert.equal(j.report().options.length,30);
    assert.deepEqual(disk,{});
    j.record({...job,updatedAt:now}); j.clear();
    assert.deepEqual(disk,{});
});
test('仅 Codex 和合规会话编号可构造本地跳转',()=>{
    const id = '12345678-1234-1234-1234-1234567890ab';
    assert.equal(threadUrl({source:'Codex',id}),'codex://threads/'+id);
    for (const value of ['https://example.com','file:///tmp/x',id+'?action=delete',id+'/new']) assert.equal(threadUrl({source:'Codex',id:value}),null);
    assert.equal(threadUrl({source:'WorkBuddy',id}),null);
});
test('回来时一次性补报已从工作牌过期的结果及仍待确认的任务',()=>{
    const recap=createRecap();
    recap.record({state:'done'});
    recap.presence('away');
    recap.record({state:'done'});recap.record({state:'error'});recap.record({state:'done',id:'lanbao-demo'});
    recap.presence('locked');
    assert.equal(recap.presence('active',[{state:'waiting'}]),'你不在的时候，完成了 1 项，有 1 项出错，还有 1 项等你确认。');
    assert.equal(recap.presence('active'),'');
});
test('自然陪伴优先照顾连续失败，临时聊天、离开、等待时保持安静',async()=>{
    const {createCompanion} = await import('../renderer/companion.mjs');
    const c=createCompanion(0);
    c.observe({kind:'error',job:{}},1000);
    c.observe({kind:'error',job:{}},2000);
    c.presence('away',2200);
    assert.equal(c.next({now:2400,hour:1}),'');
    c.presence('active',2500);
    c.status({jobs:[{state:'waiting'}]});
    assert.equal(c.next({now:2800,hour:1}),'');
    c.status({jobs:[]});
    assert.equal(c.next({now:3000,hour:1,quiet:true}),'');
    assert.match(c.next({now:3200,hour:1}),/接连/);
    assert.equal(c.next({now:3400,hour:1}),'');
});
test('长任务、饭点和久坐关心会冷却，离开会重置连续工作时间',async()=>{
    const {createCompanion} = await import('../renderer/companion.mjs');
    const c=createCompanion(0), minute=60000;
    c.observe({kind:'done',job:{durationMs:31*minute}},31*minute);
    assert.match(c.next({now:35*minute,hour:10}),/结束/);
    assert.match(c.next({now:80*minute,hour:12,chef:true}),/围裙/);
    assert.match(c.next({now:135*minute,hour:14}),/窗外/);
    c.presence('away',136*minute); c.presence('active',250*minute);
    assert.equal(c.next({now:255*minute,hour:15}),'');
});
test('日报趋势按本地日聚合多个工具并保留空白日，切换日期不改变历史',()=>{
    const now = new Date(2026,0,2,8).getTime();
    const store = {
        '2026-01-02':{codex:{done:4, elapsed:1263967,timed:4,waiting:1}, workbuddy:{done:2,error:1}},
        '2025-12-31':{codex:{waiting:3}},
    };
    const journal = createJournal({now:()=>now,read:()=>store,write:()=>{}});
    const today = journal.report();
    assert.equal(today.history.length,30);
    assert.deepEqual(today.history[0],{date:'2026-01-02',done:6,elapsed:1263967,timed:4,waiting:1,error:1});
    assert.equal(today.history[1].done,0);
    const earlier = journal.report('2025-12-31');
    assert.deepEqual(earlier.history,today.history);
    assert.equal(earlier.total.waiting,3);
    assert.equal(journal.report('2026-01-01').rows.length,0);
    journal.clear();
    assert(journal.report().history.every(d=>!d.done&&!d.waiting&&!d.error&&!d.elapsed));
});
test('日报 IPC 只传统计数据，任务操作由宠物工作牌发起',async()=>{
    const {createDesk}=require('../work-desk');
    let handle, panel, menu, copied;
    const job = {source:'Codex',id:'test',task:'仅桌宠可见',state:'working',key:'x',startedAt:50};
    const pet = {webContents:{}};
    class FakeWindow {
        constructor(){this.webContents={};panel=this;}
        on(){} setMenuBarVisibility(){} isDestroyed(){return false;}
    }
    const desk = createDesk({
        BrowserWindow:FakeWindow, ipcMain:{handle:(_,cb)=>{handle=cb;}}, owner:()=>pet,
        settingsOwner:()=>null, loadPage:()=>{}, journal:{report:()=>({total:{done:4}})},
        service:()=>({snapshot:()=>({jobs:[job]})}),Menu:{buildFromTemplate:items=>({popup:()=>{menu=items;}})},
        clipboard:{writeText:t=>{copied=t;}}
    });
    desk.open();
    assert.deepEqual(handle({sender:panel.webContents},'read'),{report:{total:{done:4}}});
    assert.throws(()=>handle({sender:panel.webContents},'menu',job));
    assert.throws(()=>handle({sender:pet.webContents},'clear'));
    handle({sender:pet.webContents},'menu',job);
    menu.find(m=>m.label==='复制任务信息').click();
    assert(copied.includes(job.task));
    menu.find(m=>m.label==='静音本轮').click();
    assert(desk.silent(job));
    assert(!desk.silent({...job,startedAt:51}));
});
test('打卡机只加载随包小票素材，并支持减少动态效果',()=>{
    const root=path.resolve(__dirname,'..');
    const html=fs.readFileSync(path.join(root,'work-ticket.html'),'utf8');
    const js=fs.readFileSync(path.join(root,'work-ticket.mjs'),'utf8');
    const files=require('../package.json').build.files;
    for (const asset of ['work-ticket.html','work-ticket.css','work-ticket.mjs','ticket-model.mjs','assets/report/timecard.png']) {
        assert(files.includes(asset) && fs.existsSync(path.join(root,asset)));
    }
    assert.match(html,/id="punch"/);
    assert.match(html,/id="info"/);
    assert.match(js,/prefers-reduced-motion: reduce/);
    assert.doesNotMatch(html,/当前任务|正在监听本机任务/);
    assert(!files.some(name=>/work-desk.*\.html$|work-desk-ui|work-report\.css/.test(name)));
});

test('日报的动态数字使用等宽数字，桌面端沿用系统字体',()=>{
    const css = fs.readFileSync(path.resolve(__dirname,'../work-ticket.css'),'utf8');
    assert.match(css,/font-variant-numeric:\s*tabular-nums/);
    assert.match(css,/PingFang SC[\s\S]*Microsoft YaHei/i);
    assert.doesNotMatch(css,/@font-face/);
});
