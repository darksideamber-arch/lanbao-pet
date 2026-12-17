// AI 干活状态联动的本机接收器：一个只监听 127.0.0.1 的小 HTTP 服务，不依赖 Electron。
//
//   POST /status  直接报一个状态事件（请求体的写法见 work-status.js 的 normalizeStatusEvent）
//   POST /hook    把 Codex / Claude Code / WorkBuddy 的 hook 事件原样转过来，用 X-Lanbao-Tool 请求头说明来源
//   GET  /status  蓝宝现在的干活状态
//   GET  /healthz 服务在不在
//
// 它能往界面上放文字，所以只给本机的命令行工具用，不给网页用：
//   - 只绑定回环地址
//   - Host 必须是回环地址（挡住 DNS 重绑定：网页把自己的域名解析到 127.0.0.1）
//   - 带 Origin 的请求一律拒绝（浏览器发的跨域请求一定带 Origin，命令行工具不会带）
//   - 请求体必须是 application/json，而且不超过 MAX_BODY_BYTES
//   - 配了令牌（workStatusToken）时，还要带 Authorization: Bearer <令牌>
// 只收不发：处理完请求只会更新蓝宝的状态，不会发起任何对外请求。

const http = require('http');
const crypto = require('crypto');
const { MAX_BODY_BYTES, hookToStatusEvent, normalizeStatusEvent } = require('./work-status');

const STATUS_PATH = '/status';
const HOOK_PATH = '/hook';
const HEALTH_PATH = '/healthz';
const TOOL_HEADER = 'x-lanbao-tool';
// 每隔这么久清一次过期的活（没了动静的、结束很久的）
const PRUNE_INTERVAL_MS = 60 * 1000;
const MAX_URL_LENGTH = 200;
// 真正的工具回调会携带整段工具输出或最终回复，超出普通状态消息的 16 KiB 很常见。
const MAX_HOOK_BYTES = 1024 * 1024;

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

class RequestError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

// Host 请求头可能带端口（127.0.0.1:47931），比较前去掉
function hostnameOf(hostHeader) {
    return String(hostHeader || '').trim().toLowerCase().replace(/:\d+$/, '');
}

function isLoopbackHost(hostHeader) {
    return LOOPBACK_HOSTNAMES.has(hostnameOf(hostHeader));
}

function isAllowedOrigin(req) {
    return req.headers.origin === undefined;
}

// 令牌比较用恒定时间，避免按字符逐位比较泄露长度和前缀
function tokenMatches(authorizationHeader, expectedToken) {
    if (!expectedToken) return true;

    // 认证方式（Bearer）按规范不分大小写
    const match = /^Bearer\s+(.+)$/i.exec(String(authorizationHeader || ''));
    if (!match) return false;

    const given = Buffer.from(match[1].trim());
    const expected = Buffer.from(String(expectedToken));
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function hasJsonContentType(req) {
    return String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === 'application/json';
}

// 把请求体读成文本。超过上限后不再保存，但会把剩下的数据读完再报错，连接可以正常收尾
function readBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let tooLarge = false;

        req.on('data', (chunk) => {
            if (tooLarge) return;

            size += chunk.length;
            if (size > maxBytes) {
                tooLarge = true;
                chunks.length = 0;
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (tooLarge) {
                reject(new RequestError(413, 'payload_too_large', '请求体太大'));
                return;
            }
            resolve(Buffer.concat(chunks).toString('utf8'));
        });
        req.on('error', reject);
    });
}

/**
 * 创建接收器。Electron 相关的转发由调用方通过 onUpdate / onAnnouncement 接走，这里只负责 HTTP。
 * 定时器可注入，方便测试过期清理。
 */
function createStatusServer({
    tracker,
    port,
    token = '',
    host = '127.0.0.1',
    onHook = () => {},
    acceptHook = () => true,
    onUpdate = () => {},
    onAnnouncement = () => {},
    setTimer = setInterval,
    clearTimer = clearInterval,
    log = console.error
} = {}) {
    if (!tracker || typeof tracker.apply !== 'function') {
        throw new Error('createStatusServer 需要 tracker');
    }

    let server = null;
    let pruneTimer = null;
    let stopTimer = null;

    function sendJson(res, status, payload, extraHeaders = {}) {
        if (res.destroyed || res.writableEnded) return;
        // 响应头已经发出去时不能再写一次（会抛错），只把这次响应收尾
        if (res.headersSent) {
            res.end();
            return;
        }

        const body = JSON.stringify(payload);
        res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(body),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            ...extraHeaders
        });
        res.end(body);
    }

    function publish(announcements) {
        const snapshot = tracker.snapshot({ forBadge:true });
        onUpdate(snapshot);
        announcements.forEach((announcement) => onAnnouncement(announcement));
        return snapshot;
    }

    // 所有线程共用一个一次性定时器。直接回复 hook，不让 Codex 等待确认。
    function scheduleStops() {
        if (stopTimer !== null || !server) return;
        const delay = tracker.nextStopDelay?.();
        if (delay == null) return;
        stopTimer = setTimeout(() => {
            stopTimer = null;
            if (tracker.nextStopDelay() === 0) publish(tracker.flushStops());
            scheduleStops();
        }, delay);
        stopTimer.unref?.();
    }

    function receiveEvent(event) {
        const snapshot = publish(tracker.apply(event));
        scheduleStops();
        return snapshot;
    }

    function applyEvent(event, res) {
        const snapshot = receiveEvent(event);
        sendJson(res, 200, { ok: true, applied: true, state: snapshot.state, activeCount: snapshot.activeCount });
    }

    async function readEventBody(req, pathname) {
        const raw = await readBody(req, pathname === HOOK_PATH ? MAX_HOOK_BYTES : MAX_BODY_BYTES);
        try {
            return JSON.parse(raw);
        } catch (_error) {
            throw new RequestError(400, 'invalid_json', '请求体不是合法的 JSON');
        }
    }

    async function handle(req, res) {
        let pathname;
        try {
            if (String(req.url || '').length > MAX_URL_LENGTH) throw new Error('too long');
            pathname = new URL(String(req.url || '/'), `http://${host}`).pathname.replace(/\/+$/, '') || '/';
        } catch (_error) {
            sendJson(res, 400, { error: 'bad_request' }, { Connection: 'close' });
            return;
        }

        const isKnownPath = pathname === STATUS_PATH || pathname === HOOK_PATH || pathname === HEALTH_PATH;

        // 请求体还没读就拒绝的，一律关掉连接，不让剩下的数据占着；顺手把请求体读完，连接才能正常收尾
        const early = (status, payload) => {
            req.resume();
            return sendJson(res, status, payload, { Connection: 'close' });
        };

        if (!isLoopbackHost(req.headers.host)) {
            early(403, { error: 'forbidden_host' });
            return;
        }
        if (!isAllowedOrigin(req)) {
            early(403, { error: 'origin_not_allowed' });
            return;
        }
        if (!tokenMatches(req.headers.authorization, token)) {
            early(401, { error: 'unauthorized' });
            return;
        }

        if (req.method === 'GET' && pathname === STATUS_PATH) {
            sendJson(res, 200, tracker.snapshot());
            return;
        }
        if (req.method === 'GET' && pathname === HEALTH_PATH) {
            sendJson(res, 200, { ok: true });
            return;
        }

        if (req.method === 'POST' && (pathname === STATUS_PATH || pathname === HOOK_PATH)) {
            if (!hasJsonContentType(req)) {
                early(415, { error: 'unsupported_media_type', message: 'Content-Type 必须是 application/json' });
                return;
            }

            const payload = await readEventBody(req, pathname);
            const tool = String(req.headers[TOOL_HEADER] || '');
            if (pathname === HOOK_PATH) {
                const event = hookToStatusEvent(tool, payload);
                // 认不出的 hook 事件（会话启动、压缩、空闲提醒等）不是错误：收下，但什么都不做
                if (!event || !acceptHook(event, payload)) {
                    sendJson(res, 200, { ok: true, applied: false });
                    return;
                }
                onHook(event.source.key);
                applyEvent(event, res);
                return;
            }

            const event = normalizeStatusEvent(payload, { tool });
            if (!event) {
                sendJson(res, 400, {
                    error: 'invalid_event',
                    message: 'state 必须是 working / waiting / done / error / clear 之一'
                });
                return;
            }
            applyEvent(event, res);
            return;
        }

        if (isKnownPath) {
            sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: pathname === HOOK_PATH ? 'POST' : 'GET, POST' });
            return;
        }
        sendJson(res, 404, { error: 'not_found' }, { Connection: 'close' });
    }

    // 不传端口就用创建时的端口。固定端口被别的程序占了时，调用方可以改用 0（随机空闲端口）再启动一次
    function start(listenPort = port) {
        return new Promise((resolve, reject) => {
            // listen() 收到非数字会把它当成一个本地套接字的文件名，悄悄在磁盘上建文件，所以先挡住
            if (!Number.isInteger(listenPort) || listenPort < 0 || listenPort > 65535) {
                reject(new TypeError(`端口必须是 0 到 65535 的整数，收到: ${String(listenPort)}`));
                return;
            }

            server = http.createServer((req, res) => {
                handle(req, res).catch((error) => {
                    // 请求本身有问题（太大、不是 JSON）：按对应的状态码回绝，不算服务出错
                    if (error instanceof RequestError) {
                        sendJson(res, error.status, { error: error.code, message: error.message }, { Connection: 'close' });
                        return;
                    }
                    log(`[status-server] 处理请求出错: ${error?.message || error}`);
                    sendJson(res, 500, { error: 'internal_error' }, { Connection: 'close' });
                });
            });
            server.headersTimeout = 10 * 1000;
            server.requestTimeout = 15 * 1000;
            server.keepAliveTimeout = 5 * 1000;
            // 连接发来的不是合法 HTTP：直接断开，不让它占着连接
            server.on('clientError', (error, socket) => {
                if (socket.writable && !socket.destroyed) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
                else socket.destroy();
            });

            const onListenError = (error) => {
                server = null;
                reject(error);
            };
            server.once('error', onListenError);
            server.listen(listenPort, host, () => {
                server.removeListener('error', onListenError);
                server.on('error', (error) => log(`[status-server] ${error?.message || error}`));

                const bound = server.address();
                pruneTimer = setTimer(() => {
                    if (tracker.tick()) onUpdate(tracker.snapshot({ forBadge:true }));
                    if (typeof tracker.checkLongRunning === 'function') {
                        tracker.checkLongRunning().forEach((announcement) => onAnnouncement(announcement));
                    }
                }, PRUNE_INTERVAL_MS);
                if (pruneTimer && typeof pruneTimer.unref === 'function') pruneTimer.unref();
                resolve(bound && typeof bound === 'object' ? bound.port : listenPort);
            });
        });
    }

    function stop() {
        return new Promise((resolve) => {
            clearTimeout(stopTimer);
            stopTimer = null;
            if (pruneTimer !== null) {
                clearTimer(pruneTimer);
                pruneTimer = null;
            }

            const current = server;
            server = null;
            if (!current) {
                resolve();
                return;
            }

            if (typeof current.closeAllConnections === 'function') current.closeAllConnections();
            current.close(() => resolve());
        });
    }

    return { start, stop, receiveEvent };
}

module.exports = { RequestError, createStatusServer, hostnameOf, isLoopbackHost, readBody, tokenMatches };
