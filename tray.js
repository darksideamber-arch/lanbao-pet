// 菜单栏托盘：把 menus.js 的纯模板变成真正的菜单，点击后统一交给 onAction。
const { Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const { buildTrayTemplate } = require('./menus');

// macOS 用非模板图标保持纯白，Retina 自动加载同名 @2x 资源。
const MAC_FACE_PATH = path.join(__dirname, 'assets', 'tray', 'blumiPeek.png');
const TRAY_FACE_PATH = path.join(__dirname, 'assets', 'tray', 'trayFace.png');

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

function loadTrayFace() {
    if (process.platform === 'darwin') {
        const icon = nativeImage.createFromPath(MAC_FACE_PATH);
        if (!icon.isEmpty()) return icon;
    }
    return nativeImage.createFromPath(TRAY_FACE_PATH);
}

function createTray({ settings, visible, dnd = false, standby = false, onAction }) {
    const faceIcon = loadTrayFace();
    const tray = new Tray(faceIcon);
    tray.setToolTip('Blumi');

    // 图标一直是蓝宝的脸；勿扰时只改 tooltip，不换成月亮
    const applyDndLook = () => {
        tray.setImage(faceIcon);
        tray.setToolTip(dnd ? 'Blumi · 勿扰中' : 'Blumi');
    };

    const rebuild = (nextSettings, nextOptions = {}) => {
        visible = nextOptions.visible ?? visible;
        if (nextOptions.dnd !== undefined) dnd = Boolean(nextOptions.dnd);
        if (nextOptions.standby !== undefined) standby = Boolean(nextOptions.standby);
        applyDndLook();
        tray.setContextMenu(Menu.buildFromTemplate(toMenuItems(
            buildTrayTemplate(nextSettings, { visible, standby }),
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
