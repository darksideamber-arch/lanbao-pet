'use strict';

// 用户主动开启后才监听。只保留状态标记和当轮任务短标题，不保存完整消息或工具参数。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { normalizeStatusEvent, questionReplyId, codexTaskTitle, isInternalCodexSession, STALE_AFTER_MS } = require('./work-status');
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const sessionIdPattern = new RegExp('^' + uuid + '$','i');
const filePattern = new RegExp('^\\d{4}/\\d{2}/\\d{2}/rollout-[0-9T-]+-(' + uuid + ')\\.jsonl$', 'i');
const marker = /^\{"timestamp":"([^"]{1,40})",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted)"/;
const turnPattern = new RegExp('"turn_id":"(' + uuid + ')"','i');
const states = { task_started: 'working', task_complete: 'done', turn_aborted: 'clear' };
const MAX_TAIL = 32 * 1024 * 1024;
const RECENT_MS = 2 * 60 * 1000;
const HOOK_VERIFY_MS = 15000;

function readMarker(prefix, id) {
    const match = marker.exec(prefix);
    if (!match) return;
    const turn = turnPattern.exec(prefix);
    const timestamp = Date.parse(match[1]);
    if (!turn || !Number.isFinite(timestamp)) return;
    const state = states[match[2]];
    const event = normalizeStatusEvent({ source:'codex', id, state });
    return { ...event, turnId:turn[1], localActivity:true, independent:true, questionResolved:state === 'working',
        ...(state === 'working' ? { startedAt:timestamp } : {}) };
}

// 桌面端部分会话不发提问 Hook。只识别真实工具调用和用户答复信封，
// 不能把对话里提到的工具名、代码示例或异步工具的收件回执当成状态变化。
const response = /^\{"timestamp":"[^"]{1,40}",(?:"ordinal":\d+,)?"type":"response_item","payload":\{"type":"(function_call|function_call_output|message)"/;
const questionCall = /,"name":"(?:[a-zA-Z0-9_.]+[._])?request_user_input(_async)?"/;
const callId = /,"call_id":"([a-zA-Z0-9_-]{1,128})"/;
const userMessage = /^\{"timestamp":"[^"]{1,40}",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"user_message","message":"/;
const userInput = /,"role":"user","content":\[\{"type":"(?:input_text|text)","text":"/;

// 仅还原行首中第一个用户文本字段的完整转义序列，字段很长时无需等待整段 JSON。
function readTitle(prefix, kind) {
    const field = (kind === 'message' ? userInput : userMessage).exec(prefix);
    if (!field) return '';
    const text = prefix.slice(field.index + field[0].length);
    const raw = /^(?:[^"\\]|\\["\\/bfnrt]|\\u[\da-fA-F]{4})*/.exec(text)[0];
    let decoded;
    try { decoded = JSON.parse('"' + raw + '"'); } catch { return ''; }
    return decoded.trimStart().startsWith('<') ? '' : codexTaskTitle(decoded);
}

function questionEvent(id, cursor, waitId) {
    return { ...normalizeStatusEvent({ source:'codex', id, state:'waiting', detail:'有一个问题等你回答' }),
        ...(cursor.badgeTitle ? { badgeTitle:cursor.badgeTitle } : {}),
        turnId:cursor.turn, startedAt:cursor.startedAt, localActivity:true, independent:true, waitId, questionPending:true };
}

function readActivity(prefix, tail, id, cursor) {
    const event = readMarker(prefix, id);
    if (event) {
        if (event.state === 'working') {
            if (cursor.turn !== event.turnId) cursor.badgeTitle = '';
            cursor.turn = event.turnId;
            cursor.startedAt = event.startedAt;
            cursor.pending = [];
        } else if (cursor.turn === event.turnId) {
            cursor.badgeTitle = '';
            cursor.turn = null;
            cursor.startedAt = null;
            cursor.pending = [];
        }
        return event;
    }
    if (!cursor.turn) return;
    const kind = response.exec(prefix)?.[1];
    if (!cursor.badgeTitle && (!kind || kind === 'message')) {
        const badgeTitle = readTitle(prefix,kind);
        if (badgeTitle) {
            cursor.badgeTitle = badgeTitle;
            return { ...normalizeStatusEvent({source:'codex',id,state:'working'}), localActivity:true,
                turnId:cursor.turn, independent:true, startedAt:cursor.startedAt, badgeTitle, titleOnly:true };
        }
    }
    if (!kind) return;
    if (kind === 'function_call') {
        const tool = questionCall.exec(prefix);
        if (!tool) return;
        const waitId = callId.exec(tail)?.[1] || callId.exec(prefix)?.[1];
        cursor.pending ??= [];
        if (!waitId || cursor.pending.some(request => request.id === waitId)) return;
        cursor.pending.push({ id:waitId, async:Boolean(tool[1]) });
        if (cursor.pending.length > 16) cursor.pending.shift();
        return questionEvent(id,cursor,waitId);
    }
    if (!cursor.pending?.length) return;
    let index;
    if (kind === 'function_call_output') {
        const id = callId.exec(prefix)?.[1];
        index = cursor.pending.findIndex(request => !request.async && request.id === id);
    } else {
        if (!/,"role":"user","content":\[\{"type":"(?:input_text|text)","text":"(?:\\n|\s)*<send_user_message_question_reply>/.test(prefix)) return;
        const replyId = questionReplyId(prefix);
        index = replyId ? cursor.pending.findIndex(request => request.id === replyId) :
            cursor.pending.length === 1 ? 0 : -1;
    }
    if (index < 0) return;
    const toolId = cursor.pending.splice(index, 1)[0].id;
    return { ...normalizeStatusEvent({source:'codex',id,state:'working'}), turnId:cursor.turn,
        startedAt:cursor.startedAt, localActivity:true, independent:true,
        answerOnly:true, toolId, questionResolved:true };
}

// 有些桌面端记录把长的 encrypted_content 放在工具名之前。跳过此字段，
// 只保留固定长度的事件头，不因为加密块的长度漏掉提问，也不尝试解密。
const encryptedField = ',"encrypted_content":"';
function appendHeader(cursor, chunk, start, end) {
    if (cursor.start.length >= 768) return;
    if (!cursor.skipping) {
        const before = cursor.start.length;
        cursor.start += chunk.toString('latin1',start,Math.min(end,start+768-before));
        if (cursor.skipped || !response.test(cursor.start)) return;
        const field = cursor.start.indexOf(encryptedField);
        if (field < 0) return;
        const value = field + encryptedField.length;
        cursor.start = cursor.start.slice(0,value);
        start += value - before;
        cursor.skipping = true;
    }
    const quote = chunk.subarray(start,end).indexOf(34);
    if (quote < 0) return;
    cursor.skipping = false;
    cursor.skipped = true;
    start += quote;
    cursor.start += chunk.toString('latin1',start,Math.min(end,start+768-cursor.start.length));
}

// 即使只恢复文件末尾，也先核对首行的来源。子任务不另挂工作牌，不扫描后续内容。
async function sessionHeader(handle, size) {
    const buf = Buffer.allocUnsafe(Math.min(4096,size));
    const { bytesRead } = await handle.read(buf,0,buf.length,0);
    const data = buf.subarray(0,bytesRead);
    const end = data.indexOf(10);
    const head = data.toString('latin1',0,end < 0 ? bytesRead : end);
    if (/"type"\s*:\s*"session_meta"/.test(head)) {
        if (end >= 0) {
            try {
                const meta = JSON.parse(head);
                if (meta.type === 'session_meta' && meta.payload && isInternalCodexSession(meta.payload)) return 'subagent';
            } catch { /* 首行无法解析时仍可识别已写入的来源字段。 */ }
        }
        if (/"source"\s*:\s*\{\s*"subagent"\s*:|"(?:thread_source|session_source)"\s*:\s*"(?:subagent|internal|background|ephemeral)"|"(?:ephemeral|is_ephemeral|is_subagent)"\s*:\s*true/.test(head)) return 'subagent';
    }
    if (end < 0 && bytesRead < 4096) return 'partial';
    return 'main';
}

// 只检查追加字节。工具调用编号在参数之后，按需保留该行末尾，不缓存整行。
async function readRange(handle, id, cursor, endPos, emit) {
    let sawBoundary = false;
    const buf = Buffer.allocUnsafe(Math.min(256 * 1024,endPos - cursor.pos));
    while (cursor.pos < endPos) {
        const {bytesRead} = await handle.read(buf,0,Math.min(buf.length,endPos - cursor.pos),cursor.pos);
        if (!bytesRead) break;
        cursor.pos += bytesRead;
        const chunk = buf.subarray(0,bytesRead);
        for (let i=0; i<bytesRead;) {
            const end = chunk.indexOf(10,i);
            const limit = end < 0 ? bytesRead : end;
            appendHeader(cursor,chunk,i,limit);
            if (cursor.start.includes('"type":"function_call"') && questionCall.test(cursor.start)) {
                const fragment = chunk.toString('latin1',Math.max(i,limit-512),limit);
                cursor.tail = ((cursor.tail || '') + fragment).slice(-512);
            }
            if (end < 0) break;
            // 行首按字节拼接，等完整行到达后再对候选标题做 UTF-8 解码。
            const header = cursor.turn && !cursor.badgeTitle &&
                (cursor.start.includes('"role":"user"') || cursor.start.includes('"type":"user_message"'))
                ? Buffer.from(cursor.start,'latin1').toString('utf8') : cursor.start;
            const event = readActivity(header,cursor.tail || '',id,cursor);
            cursor.tail = '';
            if (event) {
                if (!event.titleOnly && !event.questionPending && !event.answerOnly) sawBoundary = true;
                if (emit) emit(event);
            }
            cursor.start = '';
            cursor.skipping = cursor.skipped = false;
            i = end+1;
        }
    }
    return sawBoundary;
}

// 仅在最近 32 MiB 没有生命周期标记时向前查找，每块前后各留一小段以识别跨块的行首。
// 只回看最多 128 MiB，遇到明确结束即停止；不靠普通写入猜测任务状态。
async function earlierStart(handle, id, size, tailStart) {
    const floor = Math.max(0, size - 4 * MAX_TAIL);
    const block = 256 * 1024;
    const buf = Buffer.allocUnsafe(block + 768);
    for (let end = tailStart + 1; end > floor;) {
        const begin = Math.max(floor, end - block);
        const offset = Math.max(0, begin - 1);
        const { bytesRead } = await handle.read(buf, 0, Math.min(buf.length, size - offset), offset);
        const data = buf.subarray(0, bytesRead);
        for (let i = end - offset - 1; i >= begin - offset;) {
            const pos = data.lastIndexOf('{"timestamp":"', i);
            if (pos < begin - offset) break;
            i = pos - 1;
            if (pos && data[pos - 1] !== 10) continue;
            const header = data.subarray(pos, pos + 768);
            const newline = header.indexOf(10);
            const event = readMarker(header.toString('latin1', 0, newline < 0 ? header.length : newline), id);
            if (event) return event.state === 'working' ? offset + pos : null;
        }
        end = begin;
    }
    return null;
}

async function restoreCursor(handle, id, stat) {
    const pos = Math.max(0, stat.size - MAX_TAIL);
    let cursor = { ino:stat.ino, pos, start:pos ? '-' : '' };
    const sawBoundary = await readRange(handle,id,cursor,stat.size);
    if (!sawBoundary && pos) {
        const previous = await earlierStart(handle,id,stat.size,pos);
        if (previous !== null) {
            cursor = { ino:stat.ino, pos:previous, start:'' };
            await readRange(handle,id,cursor,stat.size);
        }
    }
    return cursor;
}

async function readChanges(file, id, cursor, emit) {
    const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
        const stat = await handle.stat();
        if (!stat.isFile()) return;
        const replaced = !cursor || cursor.ino !== stat.ino || cursor.pos > stat.size;
        if (!replaced && cursor.header === 'subagent') return { ...cursor, pos:stat.size };
        if (!replaced && cursor.pos === stat.size) return cursor;
        const fresh = replaced || cursor.header === 'partial' || stat.size - cursor.pos > MAX_TAIL;
        const dormant = cursor?.header === 'dormant';
        if (fresh || dormant) {
            // 与工作牌的失联期限一致，安静几分钟的长任务在重启后仍可恢复。
            if (Date.now() - stat.mtimeMs > STALE_AFTER_MS) return { ino:stat.ino, pos:stat.size, header:'dormant' };
            const header = await sessionHeader(handle,stat.size);
            if (header !== 'main') return { ino:stat.ino, pos:stat.size, header };
        }
        if (!fresh) {
            if (dormant) cursor = { ino:stat.ino, pos:cursor.pos, start:'' };
            const sawBoundary = await readRange(handle,id,cursor,stat.size,emit);
            if (!dormant || sawBoundary) return cursor;
        }
        cursor = await restoreCursor(handle,id,stat);
        // 以尚未关闭的轮次为准。旧轮次迟到的结束标记不会清掉新任务。
        if (cursor.turn) {
            if (cursor.pending.length) {
                for (const request of cursor.pending) emit(questionEvent(id,cursor,request.id));
            } else {
                emit({ ...normalizeStatusEvent({source:'codex',id,state:'working'}),
                    localActivity:true, independent:true, questionResolved:true, turnId:cursor.turn,
                    startedAt:cursor.startedAt, ...(cursor.badgeTitle ? {badgeTitle:cursor.badgeTitle} : {}) });
            }
        }
        return cursor;
    } finally { await handle.close(); }
}

function watchCodexActivity({ root = path.join(process.env.CODEX_HOME || path.join(os.homedir(),'.codex'),'sessions'), onEvent, onActivity = () => {}, onVerifiedHook = () => {}, log = console.error }) {
    const cursors = new Map();
    const pending = new Map();
    let stopped = false, watcher, timer, poll, busy = false;
    // 桌面端的临时后台回合也会发 Hook，却没有可以打开的主聊天。
    // Hook 可能先于会话文件到达，仅短暂保留已标准化的事件，不保留原始请求。
    const sessions = new Map();
    const unverified = new Map();
    function identify(id, kind, turnId) {
        sessions.set(id, kind);
        if (sessions.size > 512) sessions.delete(sessions.keys().next().value);
        const queued = unverified.get(id);
        if (!queued) return;
        unverified.delete(id);
        if (kind !== 'main' || Date.now() - queued.at > HOOK_VERIFY_MS) return;
        for (const event of queued.events) {
            if (!turnId || !event.turnId || turnId === event.turnId) onVerifiedHook(event);
        }
    }
    function acceptHook(event, payload) {
        if (stopped || !sessionIdPattern.test(event.id)) return true;
        const known = sessions.get(event.id);
        if (known) return known === 'main';
        if ([payload.thread_source,payload.threadSource,payload.session_source,payload.sessionSource].includes('user')) {
            identify(event.id, 'main', event.turnId);
            return true;
        }
        // 只在已授权的目录内核实相同编号的会话。路径本身无法证明这是主聊天。
        if (typeof payload.transcript_path === 'string' && path.isAbsolute(payload.transcript_path)) {
            const rel = path.relative(root,payload.transcript_path).split(path.sep).join('/');
            if (filePattern.exec(rel)?.[1] === event.id) queue(rel);
        }
        const entry = unverified.get(event.id) || { at: Date.now(), events: [] };
        if (event.state === 'clear' || event.state === 'done' || event.state === 'error') {
            // 上轮结束可能晚于新一轮的确认请求，不能清掉整个聊天。
            entry.events = entry.events.filter(item => item.turnId && item.turnId !== event.turnId);
            if (!entry.events.length) unverified.delete(event.id);
            return false;
        }
        // 优先丢弃重复的工具开始信号，保留提问、确认和解除确认的结果。
        entry.events.push(event);
        if (entry.events.length > 16) {
            const index = entry.events.findIndex(item => item.state === 'working' && item.toolStarting);
            entry.events.splice(Math.max(0, index), 1);
        }
        unverified.set(event.id, entry);
        if (unverified.size > 32) unverified.delete(unverified.keys().next().value);
        return false;
    }
    stop.acceptHook = acceptHook;
    function queue(name) {
        if (stopped || !name) return;
        const rel = (path.isAbsolute(name) ? path.relative(root,name) : name).split(path.sep).join('/');
        const match = filePattern.exec(rel);
        if (!match) return;
        pending.set(rel,match[1]);
        if (!timer && !busy) timer = setTimeout(drain,350);
    }
    async function drain() {
        timer = null;
        busy = true;
        while (!stopped && pending.size) {
            const [rel,id] = pending.entries().next().value;
            pending.delete(rel);
            const file = path.join(root,rel);
            try {
                if (await fs.promises.realpath(file) !== file) continue;
                const previous = cursors.get(rel);
                const offset = previous?.pos;
                const cursor = await readChanges(file,id,previous,event => {
                    if (stopped) return;
                    identify(id, 'main', event.turnId);
                    onEvent(event);
                });
                if (stopped) return;
                if (cursor && cursor.pos !== offset) {
                    cursor.changedAt = Date.now();
                    if (!cursor.header) {
                        identify(id, 'main', cursor.turn);
                        if (onActivity(id, cursor.turn) === true && cursor.turn && !cursor.pending.length) {
                            onEvent({ ...normalizeStatusEvent({source:'codex',id,state:'working'}),
                                localActivity:true, independent:true, turnId:cursor.turn,
                                startedAt:cursor.startedAt, badgeTitle:cursor.badgeTitle });
                        }
                    } else if (cursor.header === 'subagent') identify(id, 'subagent');
                }
                cursors.delete(rel);
                if (cursor) cursors.set(rel,cursor);
                if (cursors.size > 64) {
                    // 不能让大量历史记录挤掉正在运行的会话，否则会丢失下一次结束事件。
                    const idle = [...cursors].find(([,entry]) => !entry.turn);
                    cursors.delete(idle?.[0] ?? cursors.keys().next().value);
                }
            } catch (error) {
                cursors.delete(rel);
                if (error.code !== 'ENOENT') log('[codex] 无法读取任务标记', error.code);
            }
        }
        busy = false;
    }
    // 文件存放在创建聊天当天的目录。重启、跨天或旧聊天重新开始时，
    // 不能用目录日期推断它是否活跃。只在首次发现或元数据改变时读取近期文件。
    const files = new Map();
    const directoryVersions = new Map();
    const batchSize = 32;
    let sweep, indexing = false, checking = false;
    async function checkFile(rel) {
        if (stopped || pending.has(rel) || cursors.has(rel)) return;
        try {
            const stat = await fs.promises.lstat(path.join(root, rel));
            if (stopped || !stat.isFile() || cursors.has(rel)) return;
            const version = stat.ino + ':' + stat.size + ':' + stat.mtimeMs;
            if (files.get(rel) === version) return;
            files.set(rel, version);
            if (Date.now() - stat.mtimeMs <= STALE_AFTER_MS) queue(rel);
        } catch (error) {
            if (error.code === 'ENOENT') files.delete(rel);
        }
    }
    async function indexDay(day) {
        const dir = path.join(root, day);
        try {
            const stat = await fs.promises.lstat(dir);
            if (stopped || !stat.isDirectory() || stat.mtimeMs === directoryVersions.get(day)) return;
            const names = await fs.promises.readdir(dir);
            directoryVersions.set(day, stat.mtimeMs);
            const added = [];
            for (const name of names) {
                const rel = day + '/' + name;
                if (!filePattern.test(rel) || files.has(rel)) continue;
                files.set(rel, null);
                added.push(rel);
            }
            for (let i = 0; !stopped && i < added.length; i += batchSize) {
                await Promise.all(added.slice(i, i+batchSize).map(checkFile));
            }
        } catch { directoryVersions.delete(day); }
    }
    // 首次只枚举年/月/日目录，按新到旧检查。忽略符号链接及其他文件。
    async function indexDates(parent = '', depth = 0) {
        if (stopped) return;
        if (depth === 3) return indexDay(parent);
        const entries = await fs.promises.readdir(path.join(root,parent), {withFileTypes:true}).catch(()=>[]);
        const pattern = depth === 0 ? /^\d{4}$/ : /^\d{2}$/;
        const names = entries.filter(item=>item.isDirectory() && pattern.test(item.name)).map(item=>item.name);
        for (const name of names.sort().reverse()) {
            if (stopped) return;
            await indexDates(parent ? parent + '/' + name : name, depth + 1);
        }
    }
    // 系统通知可能漏掉旧聊天的追加。每次仅轮查一小批未跟踪文件的元数据。
    async function discover() {
        if (checking || stopped) return;
        checking = true;
        try {
            for (const stamp of [Date.now(),Date.now()-86400000]) {
                const d = new Date(stamp);
                await indexDay([d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('/'));
            }
            if (indexing || stopped) return;
            sweep ??= files.keys();
            const checks = [];
            for (let i=0; i<batchSize; i++) {
                const next = sweep.next();
                if (next.done) { sweep = null; break; }
                checks.push(checkFile(next.value));
            }
            await Promise.all(checks);
        } finally { checking = false; }
    }
    // 休眠文件也可能追加下一轮。只查大小和文件编号，静止时不读内容、不刷新任务。
    let ticks = 0;
    function checkActiveFiles() {
        if (stopped || busy) return;
        for (const [id,entry] of unverified) {
            if (Date.now() - entry.at > HOOK_VERIFY_MS) unverified.delete(id);
        }
        const scan = ++ticks % 3 === 0;
        if (scan) discover();
        for (const [rel, cursor] of cursors) {
            if (pending.has(rel) || cursor.header === 'subagent') continue;
            if (!scan && !cursor.turn && Date.now()-cursor.changedAt > RECENT_MS) continue;
            if (!scan && Date.now()-cursor.changedAt > STALE_AFTER_MS) continue;
            fs.promises.lstat(path.join(root,rel)).then(stat => {
                if (stat.isFile() && (stat.size !== cursor.pos || stat.ino !== cursor.ino)) queue(rel);
            }).catch(() => {});
        }
    }
    function stop() {
        stopped = true;
        clearTimeout(timer);
        clearInterval(poll);
        watcher?.close();
        pending.clear();
        cursors.clear();
        files.clear();
        directoryVersions.clear();
        sessions.clear();
        unverified.clear();
    }
    try {
        root = fs.realpathSync(root);
        poll = setInterval(checkActiveFiles,1000);
        poll.unref?.();
        try {
            watcher = fs.watch(root,{recursive:true,persistent:false},(_type,file)=>queue(file));
            watcher.on('error',error=>log('[codex] 目录监听中断，继续核对活跃会话',error.code));
        } catch (error) { log('[codex] 目录监听不可用，继续核对活跃会话',error.code); }
        indexing = true;
        indexDates().finally(()=>{ indexing = false; });
    } catch (error) { log('[codex] 本地状态监听不可用',error.code); stop(); }
    return stop;
}
module.exports = { watchCodexActivity, readChanges, readMarker, readActivity };
