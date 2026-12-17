// 窗口导航守卫：蓝宝的每个窗口只许显示自己的那一页（index.html、settings.html……）。
//
// 现在应用里没有任何链接出口，但只要将来哪里冒出一个 <a>、location.href 或 window.open，
// 就等于让页面内容决定窗口去哪：跳到外部网站（窗口带着 preload，有完整的 IPC 权限），
// 或者用 file:// 打开本机任意文件。所以先把口子全堵上；以后要让聊天里的链接能点，
// 在这里显式放行「用系统浏览器打开」，不放开窗口本身。
//
// main.js 里每个窗口挂四个入口：will-navigate、will-frame-navigate、will-redirect、window.open。
// 在 Electron 28.3.3 上实测过这些事件的真实形态（见 test/navigation-guard.test.cjs）。
//
// 纯 Node 模块，不依赖 Electron；事件对象只要有 preventDefault()，可以直接在测试里造假事件。

const path = require('path');
const { fileURLToPath } = require('url');

// 把导航目标换成本地路径。不是 file://（http、mailto、javascript…），
// 或者 file 地址指向别的机器（file://server/share/…），都算「不是自己的页面」
function localPagePath(url) {
    if (typeof url !== 'string' || !url.startsWith('file:')) return null;

    try {
        return path.normalize(fileURLToPath(url));
    } catch (error) {
        return null;
    }
}

// Electron 28 实测的参数形态有两种，这里都认：
//   老式：(event, url, isInPlace, isMainFrame, …)
//   新式：url 和 isMainFrame 包在第二个参数的详情对象里
function navigationDetails(args) {
    const first = args[0];
    if (typeof first === 'string') {
        return { url: first, isMainFrame: args[2] === true };
    }
    return { url: String(first?.url || ''), isMainFrame: first?.isMainFrame === true };
}

function createNavigationGuard({ entryPath, onBlocked = () => {} } = {}) {
    if (!entryPath) {
        throw new Error('createNavigationGuard 需要 entryPath');
    }
    const entry = path.normalize(entryPath);

    function checkNavigation(event, kind, args) {
        const { url } = navigationDetails(args);
        // 回到自己的那一页才放行（带上 #锚点、?参数也算）
        if (localPagePath(url) === entry) return;

        event.preventDefault();
        onBlocked({ kind, url });
    }

    return {
        // 页面自己要跳走（点了链接、location.href = …）。
        // 实测它会排在 will-frame-navigate 之后：那边先拦下的，这里就不会再来；仍然挂着，两个入口都不留空
        handleWillNavigate: (event, ...args) => checkNavigation(event, 'navigate', args),
        // Electron 28 实测：任何框架（包括主框架）跳转都会先触发它，子框架（iframe）只有它。
        // 主框架的也按 navigate 报，日志里才分得清是整页跳走还是 iframe
        handleWillFrameNavigate: (event, ...args) => checkNavigation(
            event,
            navigationDetails(args).isMainFrame ? 'navigate' : 'frame-navigate',
            args
        ),
        // 跳转途中被重定向到别的地址
        handleWillRedirect: (event, ...args) => checkNavigation(event, 'redirect', args),
        // window.open、<a target="_blank">：一律不开新窗口
        handleWindowOpen: () => ({ action: 'deny' })
    };
}

module.exports = { createNavigationGuard, localPagePath };
