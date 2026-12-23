'use strict';
const { loadJson, saveJson } = require('./storage');
const { TOOL_LABELS } = require('./work-status');

const file = 'work-days.json';
function dayKey(time) {
    const d = new Date(time);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
function dates(now) {
    const d = new Date(now);
    return Array.from({length:30}, (_, i) => dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i)));
}
function empty() { return {done:0, error:0, waiting:0, elapsed:0, timed:0}; }
function createJournal({now = Date.now, read = loadJson, write = saveJson} = {}) {
    let days;
    try { days = read(file, {}); } catch { days = {}; console.warn('工作日报读取失败'); }
    let dirty = false;
    function flush() {
        if (!dirty) return;
        try { write(file, days); dirty = false; }
        catch { console.warn('工作日报暂未保存'); }
    }
    function prune() {
        const keep = new Set(dates(now()));
        for (const key of Object.keys(days)) if (!keep.has(key)) { delete days[key]; dirty = true; }
        flush();
    }
    prune();
    function record(job) {
        if (job.id === 'lanbao-demo' || !['waiting','done','error'].includes(job.state)) return;
        const day = dayKey(job.updatedAt);
        if (!days[day] || typeof days[day] !== 'object' || Array.isArray(days[day])) { prune(); days[day] = {}; }
        // 只保存已知工具类别和累计数字。外部上报的名字和会话标识均不落盘。
        const tool = Object.hasOwn(TOOL_LABELS, job.source.key) ? job.source.key : 'other';
        const row = empty();
        for (const key of Object.keys(row)) {
            const value = days[day][tool]?.[key];
            if (Number.isFinite(value) && value >= 0) row[key] = value;
        }
        days[day][tool] = row;
        row[job.state]++;
        if (job.state === 'done' && Number.isFinite(job.startedAt)) {
            row.timed++;
            row.elapsed += Math.max(0, job.finishedAt - job.startedAt);
        }
        dirty = true;
        flush();
    }
    function aggregate(date) {
        const total = empty();
        const rows = Object.entries(days[date] || {}).map(([key, row]) => {
            const values = empty();
            for (const field of Object.keys(values)) {
                if (Number.isFinite(row?.[field]) && row[field] >= 0) values[field] = row[field];
                total[field] += values[field];
            }
            return { name: Object.hasOwn(TOOL_LABELS,key) ? TOOL_LABELS[key] : '其他工具', ...values };
        });
        return {total,rows};
    }
    function report(date) {
        const options = dates(now());
        if (Object.keys(days).some(key => !options.includes(key))) prune();
        if (!options.includes(date)) date = options[0];
        const history = options.map(day => ({date:day, ...aggregate(day).total}));
        return {date, options, ...aggregate(date), history, unsaved:dirty};
    }
    return { record, report, flush, clear() { days = {}; dirty = true; flush(); } };
}

function threadUrl(job) {
    if (job?.source !== 'Codex' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(job.id)) return null;
    return 'codex://threads/' + job.id;
}
function createDesk({ app, BrowserWindow, Menu, ipcMain, shell, clipboard, dialog, screen, loadPage, owner, settingsOwner, service, journal }) {
    let panel;
    const muted = new Map();
    const active = job => ['waiting','working'].includes(job.state);
    const snapshot = () => service()?.snapshot({forBadge:true})?.jobs || [];
    const silent = job => muted.has(job?.key) && muted.get(job.key) === job.startedAt;
    function update(snapshot) {
        for (const key of muted.keys()) {
            if (!snapshot.jobs.some(job => job.key === key && silent(job))) muted.delete(key);
        }
    }
    function open() {
        if (panel && !panel.isDestroyed()) {
            if (panel.isMinimized()) panel.restore();
            panel.show();
            panel.focus();
            return;
        }
        const area = screen?.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
        const height = Math.min(766, (area?.height || 800) - 12, Math.floor(((area?.width || 640) - 28) / 0.698) + 32);
        const width = Math.ceil((height - 32) * 0.698) + 16;
        panel = new BrowserWindow({
            title: 'Blumi · AI 工作小票', width, height, transparent: true, frame: false,
            backgroundColor: '#00000000', resizable: false, hasShadow: false, maximizable: false,
            fullscreenable: false, alwaysOnTop: true, show: false,
            ...(area ? { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2) } : {}),
            webPreferences: { preload: require('path').join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
        });
        const ticket = panel;
        ticket.setMenuBarVisibility(false);
        ticket.on('ready-to-show', () => { if (!ticket.isDestroyed()) ticket.show(); });
        ticket.on('closed', () => { if (panel === ticket) panel = null; });
        loadPage(ticket, 'work-ticket.html');
    }
    async function showReportInfo(ticket) {
        const info = await dialog.showMessageBox(ticket, {
            type: 'info', title: 'AI 工作小票', message: '近 30 天工作统计',
            detail: '只在本机保存统计数字。按任务结束日期累计耗时，包含等待时间，并行任务分别计时。演示任务不计入统计。点击小票柱状图或机身日期左右的箭头可以切换日期。',
            buttons: ['知道了', '清空统计…'], defaultId: 0, cancelId: 0
        });
        if (info.response !== 1 || ticket.isDestroyed()) return false;
        const confirm = await dialog.showMessageBox(ticket, {
            type: 'warning', title: '清空统计', message: '清空近 30 天的全部工作统计？',
            detail: '此操作无法撤销，已保存的图片会保留。',
            buttons: ['取消', '清空统计'], defaultId: 0, cancelId: 0
        });
        if (confirm.response !== 1 || ticket.isDestroyed()) return false;
        journal.clear();
        return true;
    }
    async function saveTicket(ticket, { png, date }) {
        if (typeof png !== 'string' || png.length > 9000000 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('无效小票');
        const image = Buffer.from(png, 'base64');
        if (image.length < 33 || image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
            || image.readUInt32BE(16) !== 970 || image.readUInt32BE(20) !== 1402) throw Error('无效图片');
        const result = await dialog.showSaveDialog(ticket, {
            title: '保存透明小票', defaultPath: '蓝宝工作小票-' + date + '.png',
            filters: [{name:'PNG 图片', extensions:['png']}]
        });
        if (result.canceled || !result.filePath) return false;
        if (!/\.png$/i.test(result.filePath)) throw Error('文件名需以 .png 结尾');
        await require('fs').promises.writeFile(result.filePath, image);
        return true;
    }
    // 任务操作只属于工作牌，日报窗口只收到每日汇总。
    function taskMenu(job, failed = false) {
        if (!job || !owner()) return false;
        const template = [{label:(job.badgeTitle || job.task || job.source).slice(0,42).replaceAll('&','&&'), enabled:false}];
        if (failed) template.push({label:'无法打开会话，可复制任务信息', enabled:false});
        else if (threadUrl(job)) template.push({label:'打开 Codex 会话',click:()=>jump(job)});
        template.push({label:'复制任务信息',click:()=>clipboard.writeText(
            [job.source,job.badgeTitle || job.task,job.id].filter(Boolean).join(' · ')
        )});
        if (active(job)) template.push({label:silent(job) ? '取消本轮静音' : '静音本轮',click:()=>{
            if (!snapshot().some(j => j.key === job.key && j.startedAt === job.startedAt && active(j))) return;
            if (silent(job)) muted.delete(job.key);
            else muted.set(job.key,job.startedAt);
        }});
        Menu.buildFromTemplate(template).popup({window:owner()});
        return true;
    }
    async function jump(job) {
        const url = threadUrl(job);
        if (!url) return taskMenu(job);
        try {
            if (!app.getApplicationNameForProtocol(url)) throw Error();
            await shell.openExternal(url);
            return true;
        } catch { return taskMenu(job, true); }
    }
    ipcMain.handle('work-desk', (event, action, data = {}) => {
        const isPanel = event.sender === panel?.webContents;
        const isPet = event.sender === owner()?.webContents;
        if (action === 'open' && (isPet || event.sender === settingsOwner()?.webContents)) return open();
        if (isPet && (action === 'jump' || action === 'menu')) {
            const job = snapshot().find(j => j.key === data.key && j.startedAt === data.startedAt);
            return action === 'jump' ? jump(job) : taskMenu(job);
        }
        if (isPanel) {
            if (action === 'close') return panel.close();
            if (action === 'info') return showReportInfo(panel);
            if (action === 'read') return {report: journal.report(data.date)};
            if (action === 'save') return saveTicket(panel, data);
            if (action === 'transparent') {
                panel.setIgnoreMouseEvents(data.ignore === true, { forward: true });
                return;
            }
        }
        throw Error('无权操作');
    });
    return { open, jump, silent, update };
}
// 离开后只留数字，即使工作牌已经过期，也能在回来时汇总一次。
function createRecap() {
    let away = false, done = 0, errors = 0;
    function record(job) {
        if (!away || job.id === 'lanbao-demo') return;
        if (job.state === 'done') done++;
        if (job.state === 'error') errors++;
    }
    function presence(state, jobs = []) {
        if (state !== 'active') { away = true; return ''; }
        if (!away) return '';
        away = false;
        const current = typeof jobs === 'function' ? jobs() : jobs;
        const waiting = current.filter(j => j.state === 'waiting' && j.id !== 'lanbao-demo').length;
        const items = [done && '完成了 ' + done + ' 项', errors && '有 ' + errors + ' 项出错', waiting && '还有 ' + waiting + ' 项等你确认'].filter(Boolean);
        done = errors = 0;
        return items.length ? '你不在的时候，' + items.join('，') + '。' : '';
    }
    return {record,presence};
}
module.exports = { createJournal, createDesk, dayKey, threadUrl, createRecap };
