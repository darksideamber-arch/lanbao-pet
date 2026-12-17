const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { STATUS_FILE, createWorkStatusService, isPortUnavailableError, statusFilePath } = require('../work-status-service');

const run = promisify(execFile);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const HOOK_SCRIPT = path.join(PROJECT_ROOT, 'hooks', 'lanbao-hook.sh');

function createTempDataDir(t) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-work-status-'));
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    return dataDir;
}

function createHarness(t, options = {}) {
    const dataDir = createTempDataDir(t);
    const updates = [];
    const announcements = [];
    const logs = [];
    const service = createWorkStatusService({
        dataDir,
        hookPath: HOOK_SCRIPT,
        onUpdate: (snapshot) => updates.push(snapshot),
        onAnnouncement: (announcement) => announcements.push(announcement),
        log: (message) => logs.push(message),
        ...options
    });
    t.after(() => service.stop());
    return { service, dataDir, updates, announcements, logs };
}

function readStatusFile(dataDir) {
    return JSON.parse(fs.readFileSync(statusFilePath(dataDir), 'utf8'));
}

function post(port, pathName, payload, headers = {}) {
    return new Promise((resolve, reject) => {
        const body = JSON.stringify(payload);
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: pathName,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers }
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
        });
        req.on('error', reject);
        req.end(body);
    });
}

test('starting opens the receiver, records the real port in workStatus.json and reports it', async (t) => {
    const { service, dataDir, updates } = createHarness(t);
    assert.deepEqual(service.info(), { running: false, port: null, baseUrl: '', hasToken: false, fallback: false });
    assert.equal(fs.existsSync(statusFilePath(dataDir)), false);

    const started = await service.start({ port: 0, token: 's3cret-1' });
    assert.equal(started.fallback, false);
    assert.ok(started.port > 0);

    assert.deepEqual(service.info(), {
        running: true,
        port: started.port,
        baseUrl: `http://127.0.0.1:${started.port}`,
        hasToken: true,
        fallback: false
    });

    const recorded = readStatusFile(dataDir);
    assert.equal(recorded.port, started.port, '转发脚本按这里找蓝宝');
    assert.equal(recorded.token, 's3cret-1');
    assert.equal(fs.statSync(statusFilePath(dataDir)).mode & 0o777, 0o600, '令牌只允许本机当前用户读取');
    assert.equal(STATUS_FILE, 'workStatus.json');

    const idleSnapshot = service.snapshot();
    assert.deepEqual(idleSnapshot, { state: 'idle', activeCount: 0, jobs: [], updatedAt: idleSnapshot.updatedAt });
    assert.equal(updates.length, 0, '启动本身不算一次状态变化');
});

test('stopping releases the port, removes the status file and tells the interface to go back to idle', async (t) => {
    const { service, dataDir, updates } = createHarness(t);
    const { port } = await service.start({ port: 0 });
    assert.equal((await post(port, '/status', { state: 'working', source: 'codex' })).status, 200);
    assert.equal(service.snapshot().state, 'working');

    await service.stop();
    assert.equal(fs.existsSync(statusFilePath(dataDir)), false, '蓝宝不运行时不留下状态文件');
    assert.equal(updates.at(-1).state, 'idle');
    assert.equal(service.info().running, false);
    assert.deepEqual(service.snapshot().jobs, []);

    await assert.rejects(
        new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port, path: '/healthz' }, resolve).on('error', reject);
        }),
        (error) => ['ECONNREFUSED', 'ECONNRESET'].includes(error.code),
        '关闭监听后，连接应被拒绝或由系统重置'
    );

    await service.stop();
    assert.equal(updates.length, 2, '重复停止不会多通知一次');
});

test('a port that is already taken makes the service fall back to a free port', async (t) => {
    const blocker = http.createServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const busyPort = blocker.address().port;
    t.after(() => new Promise((resolve) => blocker.close(resolve)));

    const { service, dataDir, logs } = createHarness(t);
    const started = await service.start({ port: busyPort });

    assert.equal(started.fallback, true);
    assert.notEqual(started.port, busyPort);
    assert.equal(service.info().fallback, true);
    assert.equal(readStatusFile(dataDir).port, started.port, '状态文件记的是换过之后的端口');
    assert.equal(logs.length, 1);
    assert.ok(logs[0].includes(String(busyPort)));
    assert.equal((await post(started.port, '/status', { state: 'done', source: 'codex' })).status, 200);
});

test('a start that is overtaken by a stop or a newer start releases its port and leaves nothing behind', async (t) => {
    const { service, dataDir, updates } = createHarness(t);

    // 开关刚打开就关掉：启动还没连上端口就被停掉了
    const overtaken = service.start({ port: 0 });
    await service.stop();
    assert.equal(await overtaken, null, '作废的启动不返回端口');
    assert.equal(service.info().running, false);
    assert.equal(fs.existsSync(statusFilePath(dataDir)), false, '作废的启动不留下状态文件');
    assert.equal(updates.length, 0, '从没真正运行过，不需要通知界面');

    // 连着开两次：只有后一次算数
    const first = service.start({ port: 0 });
    const second = await service.start({ port: 0 });
    assert.equal(await first, null);
    assert.equal(service.info().port, second.port);
    assert.equal(readStatusFile(dataDir).port, second.port);
    assert.equal((await post(second.port, '/status', { state: 'working', source: 'codex' })).status, 200);
});

test('other listen errors are reported instead of being swallowed', async (t) => {
    const { service } = createHarness(t);

    await assert.rejects(service.start({ port: 'not-a-number' }));
    assert.equal(service.info().running, false);
    assert.equal(isPortUnavailableError({ code: 'EADDRINUSE' }), true);
    assert.equal(isPortUnavailableError({ code: 'EACCES' }), true);
    assert.equal(isPortUnavailableError({ code: 'EADDRNOTAVAIL' }), false);
    assert.equal(isPortUnavailableError(null), false);
});

test('updates and announcements from the receiver reach the interface', async (t) => {
    const { service, updates, announcements } = createHarness(t);
    const { port } = await service.start({ port: 0 });

    await post(port, '/hook', { session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt: '改登录页' }, { 'X-Lanbao-Tool': 'workbuddy' });
    await post(port, '/hook', { session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } }, { 'X-Lanbao-Tool': 'workbuddy' });

    assert.deepEqual(updates.map((snapshot) => snapshot.state), ['working', 'working']);
    assert.deepEqual(announcements.map((entry) => [entry.kind, entry.job.source]), [['start', 'WorkBuddy']]);
    assert.equal(service.snapshot().jobs[0].detail, 'Bash：npm test');
});

test('restarting gives a clean tracker and refreshes the status file', async (t) => {
    const { service, dataDir } = createHarness(t);
    const first = await service.start({ port: 0 });
    await post(first.port, '/status', { state: 'error', source: 'codex' });
    assert.equal(service.snapshot().state, 'error');

    const second = await service.start({ port: 0 });
    assert.equal(service.snapshot().state, 'idle', '重启后不记得上一轮的活');
    assert.equal(readStatusFile(dataDir).port, second.port);
    assert.notEqual(second.port, first.port);
});

test('the copied setup text names the running port and the forwarding script', async (t) => {
    const { service } = createHarness(t);
    assert.equal(service.buildSetupText(), '', '没在运行时没有可复制的内容');

    const { port } = await service.start({ port: 0, token: 's3cret-1' });
    const text = service.buildSetupText();
    assert.ok(text.includes(`http://127.0.0.1:${port}`));
    assert.ok(text.includes(HOOK_SCRIPT));
    assert.ok(text.includes('Authorization: Bearer'));
});

test('createWorkStatusService needs a data directory', () => {
    assert.throws(() => createWorkStatusService(), /dataDir/);
    assert.throws(() => createWorkStatusService({ dataDir: '' }), /dataDir/);
});

test('the forwarding script finds 蓝宝 through the status file and leaves the tool untouched', async (t) => {
    const { service, dataDir } = createHarness(t);
    const { port } = await service.start({ port: 0, token: 's3cret-1' });
    const env = { ...process.env, LANBAO_STATUS_FILE: statusFilePath(dataDir) };
    delete env.LANBAO_STATUS_PORT;

    // 工具把事件写在标准输入
    const viaStdin = await new Promise((resolve, reject) => {
        const child = execFile('/bin/sh', [HOOK_SCRIPT, 'codex'], { env }, (error, stdout, stderr) => {
            if (error) {
                reject(error);
                return;
            }
            resolve({ stdout, stderr });
        });
        child.stdin.end(JSON.stringify({ session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt: '改登录页' }));
    });
    assert.equal(viaStdin.stdout, '', '不能往工具的标准输出写东西');
    assert.equal(viaStdin.stderr, '', '不能往工具的标准错误写东西');
    assert.equal(service.snapshot().jobs[0].task, '改登录页');
    assert.equal(service.snapshot().jobs[0].source, 'Codex');

    // 事件也可以作为参数传进来
    await run('/bin/sh', [HOOK_SCRIPT, 'workbuddy', JSON.stringify({ session_id: 's2', hook_event_name: 'Stop', last_assistant_message: '好了' })], { env });
    assert.deepEqual(service.snapshot().jobs.map((job) => job.id), ['s1', 's2']);

    // 蓝宝没在运行：连不上也照样安静地结束
    const idleEnv = { ...process.env, LANBAO_STATUS_PORT: String(await freePort()) };
    delete idleEnv.LANBAO_STATUS_FILE;
    const quiet = await run('/bin/sh', [HOOK_SCRIPT, 'codex', '{"hook_event_name":"Stop"}'], { env: idleEnv });
    assert.equal(quiet.stdout, '');
    assert.equal(quiet.stderr, '');
});

test('runDemo plays working, waiting, done and clear in sequence', async (t) => {
    const dataDir = createTempDataDir(t);
    const states = [];
    const announced = [];
    const service = createWorkStatusService({
        dataDir,
        onUpdate: (snapshot) => states.push(snapshot.state),
        onAnnouncement: (announcement) => announced.push(announcement.kind),
        log: () => {}
    });
    t.after(() => service.stop());

    assert.equal(service.runDemo(), false, '服务没启动时不跑演示');
    await service.start({ port: 0 });
    assert.equal(service.runDemo({ delaysMs: [0, 15, 30, 50] }), true);

    await new Promise((resolve) => setTimeout(resolve, 90));
    assert.ok(states.includes('working'));
    assert.ok(states.includes('waiting'));
    assert.ok(states.includes('done'));
    assert.equal(states.at(-1), 'idle', '演示结束后自动清回空闲');
    assert.deepEqual(announced, ['start', 'waiting', 'done']);
});

// 找一个当前没人监听的端口：先占用再放开
async function freePort() {
    const probe = http.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    return port;
}

test('本地检测按来源核对临时任务，同样以 This is an 开头的正常聊天能显示、等待和完成', async t => {
    const {service,dataDir,announcements,updates}=createHarness(t);
    const oldHome=process.env.CODEX_HOME;
    process.env.CODEX_HOME=dataDir;
    t.after(()=>{ if (oldHome==null) delete process.env.CODEX_HOME; else process.env.CODEX_HOME=oldHome; });
    const d=new Date();
    const dir=path.join(dataDir,'sessions',String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
    fs.mkdirSync(dir,{recursive:true});
    const {port}=await service.start({port:0,codexLocalActivity:true});
    const primary='01234567-abcd-1234-5678-000000000001';
    const internal='01234567-abcd-1234-5678-000000000002';
    const ephemeral='01234567-abcd-1234-5678-000000000003';
    const send=(session_id,hook_event_name,extra={})=>post(port,'/hook',{
        hook_event_name,session_id,turn_id:session_id, ...extra
    },{'X-Lanbao-Tool':'codex'});
    for (const id of [internal,ephemeral,primary]) {
        await send(id,'UserPromptSubmit',{prompt:'This is an example of a task',
            transcript_path:id===internal ? path.join(dir,'rollout-2026-12-17T13-20-01-'+id+'.jsonl') : '/dev/null'});
    }
    await send(ephemeral,'PreToolUse',{tool_name:'Read'});
    await send(ephemeral,'Stop');
    assert.equal(service.snapshot().jobs.length,0);
    assert.equal(announcements.length,0);
    const write=(id,source)=>{
        const row=(type,payload)=>JSON.stringify({timestamp:new Date().toISOString(),type,payload})+'\n';
        const file=path.join(dir,'rollout-2026-12-17T13-20-01-'+id+'.jsonl');
        fs.writeFileSync(file,row('session_meta',{source:'vscode',thread_source:source})+row('event_msg',{type:'task_started',turn_id:id})+row('event_msg',{type:'user_message',message:'This is an example of a task'}));
    };
    for(let i=0;i<18;i++) await send(primary,'PreToolUse',{tool_name:'Read',tool_use_id:'tool'+i});
    await send(primary,'PermissionRequest',{tool_name:'Read',tool_use_id:'approve'});
    await send(primary,'Stop',{turn_id:'previous-turn'});
    write(internal,'internal');
    write(primary,'user');
    for (let i=0;i<50 && !service.snapshot().activeCount;i++) await new Promise(r=>setTimeout(r,100));
    const view=service.snapshot({forBadge:true});
    assert.deepEqual(view.jobs.map(j=>[j.id,j.state,j.badgeTitle||j.task]),[[primary,'waiting','This is an']]);
    await send(internal,'PostToolUse',{tool_name:'Write'});
    await send(primary,'PostToolUse',{tool_name:'Read',tool_use_id:'approve'});
    assert.deepEqual(service.snapshot().jobs.map(j=>[j.id,j.state]),[[primary,'working']]);
    assert.ok(updates.every(s=>s.jobs.every(j=>j.id===primary)));
    await send(primary,'Stop');
    fs.appendFileSync(path.join(dir,'rollout-2026-12-17T13-20-01-'+primary+'.jsonl'),
        JSON.stringify({timestamp:new Date().toISOString(),type:'event_msg',payload:{type:'task_complete',turn_id:primary}})+'\n');
    for (let i=0;i<45 && service.snapshot().activeCount;i++) await new Promise(r=>setTimeout(r,100));
    assert.equal(service.snapshot().state,'done');
    assert.equal(announcements.filter(a=>a.kind==='done').length,1);
    const legacy='01234567-abcd-1234-5678-000000000004';
    await send(legacy,'UserPromptSubmit',{session_source:'user'});
    await send(legacy,'PermissionRequest',{tool_name:'Read'});
    assert.equal(service.snapshot().state,'waiting','后续 Hook 不再带来源也能处理');
    await send(legacy,'Interrupt');
    assert.equal(service.snapshot().activeCount,0);
    service.setCodexLocalActivity(false);
    await send(ephemeral,'UserPromptSubmit',{prompt:'This is an ordinary user task'});
    assert.equal(service.snapshot().activeCount,1,'关闭备用检测后仅靠 Hook 也正常');
    await service.stop();
});

test('Codex 明确标注的子代理与后台 Hook 不显示，其他工具与普通英文标题保持正常', async t=>{
    const {service,announcements}=createHarness(t);
    const {port}=await service.start({port:0});
    const send=(fields,tool='codex')=>post(port,'/hook',{
        hook_event_name:'UserPromptSubmit',session_id:'s1',prompt:'This is an example',...fields
    },{'X-Lanbao-Tool':tool});
    for(const fields of [{thread_source:'user',source:'internal'},{thread_source:'subagent'},{source:{subagent:{review:{}}}},{ephemeral:true},{is_subagent:true},{thread_source:'internal'}]) {
        assert.equal((await send(fields)).body.applied,false);
    }
    assert.equal(announcements.length,0);
    assert.equal((await send({thread_source:'user'})).body.applied,true);
    assert.equal((await send({ephemeral:true},'workbuddy')).body.applied,true);
    assert.equal(service.snapshot().activeCount,2);
});
