const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createNavigationGuard, localPagePath } = require('../navigation-guard');

const ROOT = path.join(__dirname, '..');
function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const ENTRY = path.join(ROOT, 'index.html');

function fakeEvent() {
    return {
        prevented: false,
        preventDefault() {
            this.prevented = true;
        }
    };
}

function setup(entryPath = ENTRY) {
    const blocked = [];
    const guard = createNavigationGuard({ entryPath, onBlocked: (info) => blocked.push(info) });
    return { guard, blocked };
}

// 守卫挂的三个跳转入口：[名字, 处理函数, url 之后的其他参数]
function navigations(guard) {
    return [
        ['navigate', guard.handleWillNavigate, []],
        ['redirect', guard.handleWillRedirect, [false, true]],
        ['frame-navigate', guard.handleWillFrameNavigate, [false]]
    ];
}

test('自己的那一页放行（带 #锚点、?参数、中文和空格的路径都算）', () => {
    const entry = path.join(ROOT, 'my app', '蓝宝 index.html');
    const entryUrl = pathToFileURL(entry).href;
    const { guard, blocked } = setup(entry);

    for (const url of [entryUrl, `${entryUrl}#section`, `${entryUrl}?debug=1`]) {
        for (const [name, handler, rest] of navigations(guard)) {
            const event = fakeEvent();
            handler(event, url, ...rest);
            assert.equal(event.prevented, false, `${name} 不该拦 ${url}`);
        }
    }
    assert.deepEqual(blocked, []);
});

test('别的都不放行：外部网站、本机其他文件、javascript: / about:blank、指向别的机器的 file 地址', () => {
    const { guard, blocked } = setup();
    const urls = [
        'https://example.com/',
        'http://127.0.0.1:8080/admin',
        pathToFileURL(path.join(ROOT, 'config.local.json')).href,
        pathToFileURL(path.resolve('/', 'etc', 'passwd')).href,
        'file://server/share/index.html',
        'javascript:alert(1)',
        'about:blank',
        'mailto:a@b.c',
        '',
        'index.html'
    ];

    for (const url of urls) {
        for (const [name, handler, rest] of navigations(guard)) {
            const event = fakeEvent();
            handler(event, url, ...rest);
            assert.equal(event.prevented, true, `${name} 要拦下 ${url}`);
        }
    }

    // 记录顺序跟着遍历走：一个地址连报三次（跳转、重定向、子框架）
    assert.deepEqual(blocked.map((info) => info.url), urls.flatMap((url) => [url, url, url]), '拦下的地址要报给主进程记日志');
    assert.deepEqual(
        [...new Set(blocked.map((info) => info.kind))].sort(),
        ['frame-navigate', 'navigate', 'redirect']
    );
});

test('window.open、<a target="_blank"> 一律不开新窗口', () => {
    const { guard } = setup();

    assert.deepEqual(guard.handleWindowOpen({ url: 'https://example.com', disposition: 'foreground-tab' }), { action: 'deny' });
    assert.deepEqual(guard.handleWindowOpen(), { action: 'deny' });
});

test('新版 Electron 把参数包成详情对象时，也认得出里面的 url', () => {
    const { guard, blocked } = setup();

    const stopped = fakeEvent();
    guard.handleWillFrameNavigate(stopped, { url: 'https://example.com', isMainFrame: false });
    assert.equal(stopped.prevented, true);

    const allowed = fakeEvent();
    guard.handleWillFrameNavigate(allowed, { url: pathToFileURL(ENTRY).href, isMainFrame: false });
    assert.equal(allowed.prevented, false);

    assert.deepEqual(blocked.map((info) => info.url), ['https://example.com']);
});

test('Electron 28 实测：will-frame-navigate 对主框架也触发，第 4 个参数标明是不是主框架', () => {
    const { guard, blocked } = setup();
    const entryUrl = pathToFileURL(ENTRY).href;

    // 主框架要跳走：参数形态 (event, url, isInPlace=false, isMainFrame=true, frameProcessId, frameRoutingId)
    const mainFrame = fakeEvent();
    guard.handleWillFrameNavigate(mainFrame, 'https://example.com/', false, true, 4, 1);
    assert.equal(mainFrame.prevented, true);
    assert.deepEqual(blocked.at(-1), { kind: 'navigate', url: 'https://example.com/' }, '主框架的跳转报 navigate');

    // 子框架（iframe）要跳走
    const subFrame = fakeEvent();
    guard.handleWillFrameNavigate(subFrame, pathToFileURL(path.join(ROOT, 'config.local.json')).href, false, false, 4, 3);
    assert.equal(subFrame.prevented, true);
    assert.deepEqual(blocked.at(-1), { kind: 'frame-navigate', url: pathToFileURL(path.join(ROOT, 'config.local.json')).href });

    // 主框架回到自己那页：放行，不报
    const backHome = fakeEvent();
    guard.handleWillFrameNavigate(backHome, `${entryUrl}?again=1`, false, true, 4, 1);
    assert.equal(backHome.prevented, false);
    assert.equal(blocked.length, 2);
});

test('createNavigationGuard 必须知道自己的页面是哪一页', () => {
    assert.throws(() => createNavigationGuard(), /entryPath/);
    assert.throws(() => createNavigationGuard({}), /entryPath/);
});

test('localPagePath 只把 file:// 换成本地路径，别的都算不是自己的页面', () => {
    const entryUrl = pathToFileURL(ENTRY).href;

    assert.equal(localPagePath(entryUrl), ENTRY);
    for (const url of ['https://example.com/', 'javascript:alert(1)', 'about:blank', '', 'index.html', undefined, 42, null]) {
        assert.equal(localPagePath(url), null, `不该当成页面：${String(url)}`);
    }
});

test('main.js：各窗口都经过 loadPage 加载，守卫挂在四个跳转入口上', () => {
    const main = read('main.js');

    assert.equal((main.match(/\.loadFile\(/g) || []).length, 1, '只剩 loadPage 里的那一次 loadFile');
    for (const [target, file] of [
        ['created', 'index.html'],
        ['memoryWin', 'memory-manager.html'],
        ['guideWin', 'guide.html'],
        ['settingsWin', 'settings.html'],
        ['chatLogWin', 'chat-history.html'],
        ['setupWin', 'setup.html']
    ]) {
        assert.ok(main.includes(`loadPage(${target}, '${file}');`), `${file} 要走 loadPage`);
    }

    for (const channel of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
        assert.ok(main.includes(`webContents.on('${channel}', guard.handle`), `守卫要挂在 ${channel} 上`);
    }
    assert.ok(main.includes("loadPage(banner, 'renderer/reminder.html', { hash: kind })"));
    assert.ok(main.includes('setWindowOpenHandler(guard.handleWindowOpen)'), '要拒绝新开窗口');
});
