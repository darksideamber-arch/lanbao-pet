// AI 干活状态联动的运行管理：把规则（work-status.js）和接收器（status-server.js）串起来。
//
// 另外负责“转发脚本怎么找到蓝宝”：蓝宝运行时把实际监听的端口（配了令牌的话还有令牌）
// 写到数据目录的 workStatus.json，hooks/lanbao-hook.sh 每次转发前读一下这个文件。
// 写文件而不是写死端口，是因为默认端口被占用时蓝宝会换一个空闲端口。
//
// 不依赖 Electron：数据目录由调用方传入，可以直接在 Node 测试里运行。

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./safe-write');
const {
    TOOL_LABELS,
    buildStatusSnippet,
    createWorkTracker,
    idleWorkSnapshot,
    normalizeStatusEvent
} = require('./work-status');
const { createStatusServer } = require('./status-server');
const { watchCodexActivity } = require('./codex-activity');

const STATUS_FILE = 'workStatus.json';
// 状态文件里可能有访问令牌，只允许本机当前用户读取
const STATUS_FILE_MODE = 0o600;

function statusFilePath(dataDir) {
    return path.join(dataDir, STATUS_FILE);
}

// 端口被别的程序占用（EADDRINUSE），或系统不允许用这个端口（EACCES）
function isPortUnavailableError(error) {
    return error?.code === 'EADDRINUSE' || error?.code === 'EACCES';
}

/**
 * onUpdate：干活状态变了（每次事件之后，以及停掉时回到“空闲”）。
 * onAnnouncement：有一件值得让蓝宝开口的事（开工、等人确认、干完、出错）。
 */
function createWorkStatusService({ dataDir, hookPath = '', onMetric, onUpdate = () => {}, onAnnouncement = () => {}, log = console.error } = {}) {
    if (!dataDir) {
        throw new Error('createWorkStatusService 需要 dataDir');
    }

    let tracker = null;
    // 只记真实 /hook 的时间。手动 /status、演示和上一次监听均不能证明工具已连通。
    const received = new Map();
    function lastHookAt(tool) { return received.get(tool) ?? null; }
    function resetHook(tool) { received.delete(tool); }
    let server = null;
    let stopActivity = null;
    let localAt = null;
    function setCodexLocalActivity(enabled) {
        if (!enabled) {
            if (!stopActivity) return;
            stopActivity();
            stopActivity = null;
            localAt = null;
            tracker?.clearLocalActivity();
            if (tracker) onUpdate(tracker.snapshot({ forBadge:true }));
        } else if (running && !stopActivity) {
            stopActivity = watchCodexActivity({
                log,
                onActivity: (id, turnId) => tracker?.touchLocalActivity(id, turnId),
                onVerifiedHook(event) {
                    received.set('codex', Date.now());
                    server?.receiveEvent(event);
                },
                onEvent(event) {
                    if (!tracker) return;
                    localAt = Date.now();
                    server?.receiveEvent(event);
                }
            });
        }
    }
    // 运行中的实际参数：port 是真正监听的端口；fallback 为 true 表示配置的端口被占用、换了别的
    let running = null;
    // 每次启动 / 停止都会让它加一。启动要等端口连上才完成，期间如果又被停掉，旧的那次启动就作废
    let session = 0;
    // “发送测试状态”排下的演示定时器，停服或重跑时统一清掉
    let demoTimers = [];

    function clearDemoTimers() {
        demoTimers.forEach((timerId) => clearTimeout(timerId));
        demoTimers = [];
    }

    function writeStatusFile() {
        const target = statusFilePath(dataDir);
        try {
            // 原子写；改名会把临时文件的权限一起带过去，不用再补一次 chmod
            writeFileAtomic(
                target,
                JSON.stringify({ port: running.port, token: running.token, updatedAt: Date.now() }, null, 2),
                { mode: STATUS_FILE_MODE }
            );
        } catch (error) {
            log(`[work-status] 状态文件写入失败，转发脚本会改用默认端口: ${error?.message || error}`);
        }
    }

    function removeStatusFile() {
        try {
            fs.rmSync(statusFilePath(dataDir), { force: true });
        } catch (error) {
            log(`[work-status] 状态文件删除失败: ${error?.message || error}`);
        }
    }

    /**
     * 启动接收器。port 为 0 时由系统挑一个空闲端口；固定端口被占用时也会自动换一个，
     * 实际端口以返回值（和状态文件）为准。
     * 返回 null 表示这次启动还没完成就被一次更新的启动或停止取代了。
     */
    async function start({ port, token = '', codexLocalActivity = false } = {}) {
        const ticket = ++session;
        await close();
        if (ticket !== session) return null;

        tracker = createWorkTracker({ onMetric });
        const created = createStatusServer({ tracker, port, token, onUpdate, onAnnouncement, log,
            acceptHook(event,payload) {
                return event.source.key !== 'codex' || !stopActivity || stopActivity.acceptHook(event,payload);
            },
            onHook(tool) {
                if (ticket === session && Object.hasOwn(TOOL_LABELS, tool)) received.set(tool, Date.now());
            }
        });

        let boundPort = port;
        let fallback = false;
        try {
            boundPort = await created.start();
        } catch (error) {
            if (!isPortUnavailableError(error)) throw error;

            fallback = true;
            log(`[work-status] 端口 ${port} 用不了（${error.code}），改用系统分配的空闲端口`);
            boundPort = await created.start(0);
        }

        // 等端口的时候被停掉或重启过了：这次启动作废，把刚连上的端口放掉
        if (ticket !== session) {
            await created.stop();
            return null;
        }

        server = created;
        running = { port: boundPort, token, fallback };
        writeStatusFile();
        setCodexLocalActivity(codexLocalActivity);
        return { port: boundPort, fallback };
    }

    // 停掉接收器；没在运行时什么都不做
    async function stop() {
        ++session;
        const wasRunning = running !== null;
        await close();
        if (wasRunning) onUpdate(idleWorkSnapshot());
    }

    async function close() {
        clearDemoTimers();
        setCodexLocalActivity(false);
        received.clear();
        const current = server;
        server = null;
        tracker = null;

        // 状态文件只在这次启动确实写过时才删，免得误删别的实例的文件
        const wasRunning = running !== null;
        running = null;
        if (wasRunning) removeStatusFile();

        if (current) await current.stop();
    }

    function snapshot(options) {
        return tracker ? tracker.snapshot(options) : idleWorkSnapshot();
    }

    // 托盘菜单要用的信息。令牌本身不往外给，只说明有没有
    function info() {
        if (!running) return { running: false, port: null, baseUrl: '', hasToken: false, fallback: false };
        return {
            running: true,
            port: running.port,
            baseUrl: `http://127.0.0.1:${running.port}`,
            hasToken: Boolean(running.token),
            fallback: running.fallback
        };
    }

    // 托盘菜单“复制接入配置”复制的内容
    function buildSetupText() {
        if (!running) return '';
        return buildStatusSnippet({ port: running.port, hookPath, hasToken: Boolean(running.token) });
    }

    // 托盘菜单“发送测试状态”：按顺序走一遍 干活中 → 等确认 → 干完了 → 清空，方便直观验证工作牌和播报
    function runDemo({ delaysMs = [0, 4000, 8500, 14000] } = {}) {
        if (!running || !tracker) return false;

        clearDemoTimers();
        const demoId = 'lanbao-demo';
        const push = (payload) => {
            if (!running || !tracker) return;
            const event = normalizeStatusEvent({ source: '演示', id: demoId, ...payload });
            if (!event) return;
            const announcements = tracker.apply(event);
            onUpdate(tracker.snapshot({ forBadge:true }));
            announcements.forEach((announcement) => onAnnouncement(announcement));
        };

        const steps = [
            { delay: delaysMs[0] ?? 0, run: () => push({ state: 'working', task: '测试演示：正在分析项目代码' }) },
            { delay: delaysMs[1] ?? 4000, run: () => push({ state: 'waiting', detail: '需要你批准运行 npm test' }) },
            {
                delay: delaysMs[2] ?? 8500,
                run: () => {
                    // 演示总时长短于 QUICK_JOB_MS，先清掉演示会话再报 done，让“干完了”播报也能立刻触发
                    push({ state: 'clear' });
                    push({ state: 'done', detail: '测试演示全部通过' });
                }
            },
            { delay: delaysMs[3] ?? 14000, run: () => push({ state: 'clear' }) }
        ];

        steps.forEach((step) => {
            if (step.delay <= 0) {
                step.run();
            } else {
                const timerId = setTimeout(step.run, step.delay);
                demoTimers.push(timerId);
            }
        });
        return true;
    }

    return { start, stop, snapshot, info, buildSetupText, runDemo, lastHookAt, resetHook, setCodexLocalActivity, lastLocalActivity: () => localAt };
}

module.exports = { STATUS_FILE, createWorkStatusService, isPortUnavailableError, statusFilePath };
