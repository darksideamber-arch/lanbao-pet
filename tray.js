// 菜单栏托盘：把 menus.js 的纯模板变成真正的菜单，点击后统一交给 onAction。
const { Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const { buildTrayTemplate } = require('./menus');

// 彩色托盘图标（蓝帽兜在明暗菜单栏上都认得出来）。同目录的 trayIcon@2x.png 会在 Retina 下被自动选用。
const TRAY_ICON_PATH = path.join(__dirname, 'assets', 'tray', 'trayIcon.png');
// 勿扰时换成带小月亮的图标（非 macOS 用；macOS 用 setTitle 在图标旁显示 🌙）
const TRAY_ICON_DND_PATH = path.join(__dirname, 'assets', 'tray', 'trayIcon-dnd.png');

// hint 只是文字提示（比如 ⌘⇧9），并进 label 显示
function labelWithHint(label, hint) {
    return hint ? `${label}    ${hint}` : label;
}

// 把纯数据模板转成 Electron 菜单项：action / value / hint 不进菜单，action 换成 click
function toMenuItems(template, onAction) {
    return (Array.isArray(template) ? template : []).map((item) => {
        const { action, value, hint, submenu, ...rest } = item;
        const menuItem = { ...rest, label: labelWithHint(rest.label, hint) };

        if (Array.isArray(submenu)) {
            menuItem.submenu = toMenuItems(submenu, onAction);
        }
        if (action) {
            menuItem.click = () => onAction(action, value);
        }

        return menuItem;
    });
}

function loadTrayIcon() {
    return nativeImage.createFromPath(TRAY_ICON_PATH);
}

function loadTrayIconDnd() {
    return nativeImage.createFromPath(TRAY_ICON_DND_PATH);
}

function createTray({ settings, packaged, visible, dnd = false, statusPort = null, hookStatuses = {}, hookAvailable = false, directModel = '', onAction }) {
    const normalIcon = loadTrayIcon();
    const dndIcon = loadTrayIconDnd();
    const tray = new Tray(dnd ? dndIcon : normalIcon);
    tray.setToolTip('蓝宝桌宠');

    // 勿扰中：macOS 在图标旁挂一个小月亮 🌙，其它平台换带月亮的图标
    const applyDndLook = () => {
        if (process.platform === 'darwin' && typeof tray.setTitle === 'function') {
            tray.setTitle(dnd ? '🌙' : '');
        }
        tray.setImage(process.platform === 'darwin' ? normalIcon : (dnd ? dndIcon : normalIcon));
        tray.setToolTip(dnd ? '蓝宝桌宠 · 勿扰中' : '蓝宝桌宠');
    };

    // statusPort 是 AI 干活状态接收器此刻真正监听的端口，没在监听时为 null
    const rebuild = (nextSettings, nextOptions = {}) => {
        if (nextOptions.statusPort !== undefined) statusPort = nextOptions.statusPort;
        if (nextOptions.hookStatuses !== undefined) hookStatuses = nextOptions.hookStatuses;
        if (nextOptions.hookAvailable !== undefined) hookAvailable = nextOptions.hookAvailable;
        if (nextOptions.directModel !== undefined) directModel = nextOptions.directModel;
        visible = nextOptions.visible ?? visible;
        if (nextOptions.dnd !== undefined) dnd = Boolean(nextOptions.dnd);
        applyDndLook();
        tray.setContextMenu(Menu.buildFromTemplate(toMenuItems(
            buildTrayTemplate(nextSettings, { packaged, visible, statusPort, hookStatuses, hookAvailable, directModel }),
            onAction
        )));
    };

    rebuild(settings);
    return {
        tray,
        update: rebuild,
        destroy: () => tray.destroy()
    };
}

module.exports = { createTray, toMenuItems };
