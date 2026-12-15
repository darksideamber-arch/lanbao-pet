// 托盘菜单和右键菜单的模板：纯数据，不含任何 Electron 对象或回调。
// 每一项的 action 是字符串，由 tray.js / main.js 绑定到真正的操作。

const ACTIONS = Object.freeze({
    toggleVisibility: 'toggle-visibility',
    cycleForm: 'cycle-form',
    setScale: 'set-scale',
    toggleDoNotDisturb: 'toggle-do-not-disturb',
    toggleAutoDoNotDisturb: 'toggle-auto-do-not-disturb',
    toggleFollowSpaces: 'toggle-follow-spaces',
    setIdleSleep: 'set-idle-sleep',
    toggleOpenAtLogin: 'toggle-open-at-login',
    toggleWorkStatus: 'toggle-work-status',
    toggleWorkNotify: 'toggle-work-notify',
    toggleHookInstall: 'toggle-hook-install',
    runWorkDemo: 'run-work-demo',
    copyWorkStatusSetup: 'copy-work-status-setup',
    clearChat: 'clear-chat',
    openMemory: 'open-memory',
    openConfig: 'open-config',
    openSetup: 'open-setup',
    openGuide: 'open-guide',
    openSettings: 'open-settings',
    openChatLog: 'open-chat-log',
    checkUpdates: 'check-updates',
    setDirectModel: 'set-direct-model',
    quit: 'quit'
});

const DIRECT_MODEL_OPTIONS = Object.freeze(['deepseek-chat', 'deepseek-reasoner']);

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

// 菜单栏托盘：只留最常用的几项（显示/隐藏、勿扰、设置、退出）
// 其它设置都收进「设置…」窗口，托盘不再摊开一大串
function buildTrayTemplate(settings, { visible = true } = {}) {
    return [
        visibilityItem({ visible }),
        { label: '勿扰模式', type: 'checkbox', checked: settings.doNotDisturb, action: ACTIONS.toggleDoNotDisturb },
        { type: 'separator' },
        { label: '设置…', action: ACTIONS.openSettings },
        { type: 'separator' },
        { label: '退出蓝宝', action: ACTIONS.quit }
    ];
}

// 右键菜单：和托盘一样瘦身 —— 变身、勿扰、设置、显示/隐藏、退出
// 其它设置都收进「设置…」窗口
function buildContextMenuTemplate(settings, { visible = true } = {}) {
    return [
        { label: '变身一次', action: ACTIONS.cycleForm },
        { type: 'separator' },
        { label: '勿扰模式', type: 'checkbox', checked: settings.doNotDisturb, action: ACTIONS.toggleDoNotDisturb },
        { type: 'separator' },
        { label: '设置…', action: ACTIONS.openSettings },
        { type: 'separator' },
        visibilityItem({ visible }),
        { label: '退出蓝宝', action: ACTIONS.quit }
    ];
}

module.exports = {
    ACTIONS,
    DIRECT_MODEL_OPTIONS,
    TOGGLE_VISIBILITY_ACCELERATOR,
    buildContextMenuTemplate,
    buildTrayTemplate
};
