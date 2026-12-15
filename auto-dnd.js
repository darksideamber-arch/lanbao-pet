// 自动勿扰：全屏应用 / 玩游戏 / 锁屏时自动进入勿扰，退出就恢复。
// 锁屏来自 Electron 的 powerMonitor；全屏和游戏在 macOS 上用一段 JXA（osascript）读窗口列表和前台 App。
// 探不到（非 macOS、权限被拒、脚本超时）就维持上一次的判断，绝不主动把勿扰关掉。

const { execFile } = require('child_process');

const AUTO_DND_INTERVAL_MS = 2500;

// 前台 App 名字里的游戏 / 游戏平台特征（只有前台应用才算，后台挂着 Steam 不算）
const GAME_NAME_RE = /(steam|epic games|wegame|battle\.net|retroarch|openemu|ryujinx|cemu|ppsspp|pcsx2|dolphin|mumu|playcover|游戏|game|原神|崩坏|星穹铁道|王者荣耀|英雄联盟|和平精英|我的世界|minecraft|counter.strike|dota|valorant|league of legends|炉石|overwatch|魔兽)/i;

// macOS：读主屏尺寸 + 所有屏幕上的普通窗口（layer 0）；有窗口铺满屏幕就算“全屏应用”
const MAC_PROBE_SCRIPT = [
    "ObjC.import('AppKit');",
    "ObjC.import('CoreGraphics');",
    'var screenFrame = $.NSScreen.mainScreen.frame;',
    'var screenW = screenFrame.size.width;',
    'var screenH = screenFrame.size.height;',
    'var windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID)));',
    'var fullscreen = false;',
    'for (var i = 0; i < windows.length; i++) {',
    '    var win = windows[i];',
    '    if (win.kCGWindowLayer !== 0) continue;',
    '    var b = win.kCGWindowBounds;',
    '    if (b.Width >= screenW - 2 && b.Y + b.Height >= screenH - 2) { fullscreen = true; break; }',
    '}',
    'var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;',
    "var name = ObjC.unwrap(front.localizedName) || '';",
    "var appPath = ObjC.unwrap(front.bundleURL.path) || '';",
    'var bundle = $.NSBundle.bundleWithPath(appPath);',
    "var categoryObj = bundle.objectForInfoDictionaryKey('LSApplicationCategoryType');",
    "var category = categoryObj.isNil() ? '' : ObjC.unwrap(categoryObj);",
    "JSON.stringify({ fullscreen: fullscreen, app: { name: name, path: appPath, category: category } });"
].join('\n');

// 前台 App 是不是游戏：分类是 games、路径在 steamapps 里、或者名字像游戏/游戏平台
function classifyGame({ name = '', path: appPath = '', category = '' } = {}) {
    if (String(category).startsWith('public.app-category.games')) return true;
    if (/steamapps/i.test(String(appPath))) return true;
    return GAME_NAME_RE.test(String(name));
}

// 把三个来源压成一份结果；enabled 是设置里的「自动勿扰」开关
function summarizeAutoDnd({ locked = false, fullscreen = false, game = false } = {}, enabled = true) {
    const reasons = [];
    if (locked) reasons.push('locked');
    if (fullscreen) reasons.push('fullscreen');
    if (game) reasons.push('game');
    return { active: Boolean(enabled) && reasons.length > 0, reasons: enabled ? reasons : [] };
}

function createMacAutoDndProbe({ execFileImpl = execFile } = {}) {
    return () => new Promise((resolve, reject) => {
        execFileImpl('osascript', ['-l', 'JavaScript', '-e', MAC_PROBE_SCRIPT], { timeout: 4000 }, (error, stdout) => {
            if (error) return reject(error);
            try {
                const parsed = JSON.parse(String(stdout || '').trim());
                const app = parsed.app || {};
                resolve({ fullscreen: Boolean(parsed.fullscreen), game: classifyGame(app) });
            } catch (err) {
                reject(err);
            }
        });
    });
}

// 非 macOS 目前只认锁屏（全屏 / 游戏探测还没做）
function createAutoDndProbe() {
    if (process.platform === 'darwin') return createMacAutoDndProbe();
    return async () => ({ fullscreen: false, game: false });
}

function createAutoDndMonitor({
    probe,
    isEnabled = () => true,
    intervalMs = AUTO_DND_INTERVAL_MS,
    onChange = () => {},
    log = () => {}
}) {
    let locked = false;
    let fullscreen = false;
    let game = false;
    let timer = null;
    let busy = false;
    let lastSig = null;

    function snapshot() {
        return { locked, fullscreen, game };
    }

    function emit() {
        const summary = summarizeAutoDnd(snapshot(), Boolean(isEnabled()));
        const sig = `${summary.active}|${summary.reasons.join(',')}`;
        if (sig === lastSig) return;
        lastSig = sig;
        onChange(summary);
    }

    async function tick() {
        if (busy) return;
        busy = true;
        try {
            const result = await probe();
            if (result && typeof result === 'object') {
                fullscreen = Boolean(result.fullscreen);
                game = Boolean(result.game);
            }
        } catch (error) {
            // 探不到就维持上一次的判断，别把勿扰误关掉
            log(error);
        } finally {
            busy = false;
        }
        emit();
    }

    function setLocked(value) {
        locked = Boolean(value);
        emit();
    }

    // 设置里改了「自动勿扰」开关时，用最近一次探测结果重算一遍
    function refresh() {
        emit();
    }

    function start() {
        if (timer) return;
        tick();
        timer = setInterval(tick, intervalMs);
    }

    function stop() {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
    }

    return { start, stop, tick, refresh, setLocked, snapshot };
}

module.exports = {
    AUTO_DND_INTERVAL_MS,
    MAC_PROBE_SCRIPT,
    classifyGame,
    createAutoDndMonitor,
    createAutoDndProbe,
    createMacAutoDndProbe,
    summarizeAutoDnd
};
