// 托盘菜单和右键菜单的模板：纯数据，不含任何 Electron 对象或回调。
// 每一项的 action 是字符串，由 tray.js / main.js 绑定到真正的操作。

const { IDLE_SLEEP_OPTIONS, SCALE_OPTIONS } = require('./settings');

const ACTIONS = Object.freeze({
    toggleVisibility: 'toggle-visibility',
    cycleForm: 'cycle-form',
    setScale: 'set-scale',
    toggleDoNotDisturb: 'toggle-do-not-disturb',
    toggleVoiceBlips: 'toggle-voice-blips',
    setIdleSleep: 'set-idle-sleep',
    toggleOpenAtLogin: 'toggle-open-at-login',
    toggleWorkStatus: 'toggle-work-status',
    copyWorkStatusSetup: 'copy-work-status-setup',
    quit: 'quit'
});

// 显示 / 隐藏的全局快捷键，菜单里只作为文字提示
const TOGGLE_VISIBILITY_ACCELERATOR = 'CommandOrControl+Shift+9';
const TOGGLE_VISIBILITY_LABEL = '⌘⇧9';

function visibilityItem({ visible }) {
    return {
        label: visible ? '隐藏蓝宝' : '显示蓝宝',
        hint: TOGGLE_VISIBILITY_LABEL,
        action: ACTIONS.toggleVisibility
    };
}

function scaleSubmenu(settings) {
    return {
        label: '大小',
        submenu: SCALE_OPTIONS.map((scale) => ({
            label: `${Math.round(scale * 100)}%`,
            type: 'radio',
            checked: settings.scale === scale,
            action: ACTIONS.setScale,
            value: scale
        }))
    };
}

function idleSleepSubmenu(settings) {
    return {
        label: '离开后睡着',
        submenu: IDLE_SLEEP_OPTIONS.map((minutes) => ({
            label: minutes === 0 ? '从不' : `${minutes} 分钟`,
            type: 'radio',
            checked: settings.idleSleepMinutes === minutes,
            action: ACTIONS.setIdleSleep,
            value: minutes
        }))
    };
}

function toggleItems(settings) {
    return [
        { label: '勿扰模式', type: 'checkbox', checked: settings.doNotDisturb, action: ACTIONS.toggleDoNotDisturb },
        { label: '念白音效', type: 'checkbox', checked: settings.voiceBlips, action: ACTIONS.toggleVoiceBlips }
    ];
}

// AI 干活状态联动：一个开关，外加“把接入配置复制出来”的入口。
// statusPort 是蓝宝此刻真正监听的端口；联动没开、或还没连上端口时传 null，此时没有可复制的内容。
function workStatusItems(settings, { statusPort = null } = {}) {
    const running = settings.workStatus === true && statusPort !== null;
    return [
        { label: 'AI 干活状态联动', type: 'checkbox', checked: settings.workStatus === true, action: ACTIONS.toggleWorkStatus },
        {
            label: '复制接入配置',
            hint: running ? `127.0.0.1:${statusPort}` : '',
            enabled: running,
            action: ACTIONS.copyWorkStatusSetup
        }
    ];
}

// 菜单栏托盘：全部设置都在这里
function buildTrayTemplate(settings, { packaged = false, visible = true, statusPort = null } = {}) {
    return [
        visibilityItem({ visible }),
        scaleSubmenu(settings),
        { type: 'separator' },
        ...toggleItems(settings),
        idleSleepSubmenu(settings),
        { type: 'separator' },
        ...workStatusItems(settings, { statusPort }),
        { type: 'separator' },
        {
            label: '开机自启',
            type: 'checkbox',
            checked: settings.openAtLogin,
            // 开发模式下登记的会是 Electron 自己，所以只有打包后的 app 才允许改
            enabled: packaged,
            action: ACTIONS.toggleOpenAtLogin
        },
        { type: 'separator' },
        { label: '退出蓝宝', action: ACTIONS.quit }
    ];
}

// 右键菜单：只放最常用的几项
function buildContextMenuTemplate(settings, { visible = true } = {}) {
    return [
        { label: '变身一次', action: ACTIONS.cycleForm },
        { type: 'separator' },
        scaleSubmenu(settings),
        ...toggleItems(settings),
        idleSleepSubmenu(settings),
        { type: 'separator' },
        visibilityItem({ visible }),
        { label: '退出蓝宝', action: ACTIONS.quit }
    ];
}

module.exports = {
    ACTIONS,
    TOGGLE_VISIBILITY_ACCELERATOR,
    TOGGLE_VISIBILITY_LABEL,
    buildContextMenuTemplate,
    buildTrayTemplate
};
