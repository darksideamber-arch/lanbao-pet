// 托盘菜单和右键菜单的模板：纯数据，不含任何 Electron 对象或回调。
// 每一项的 action 是字符串，由 tray.js / main.js 绑定到真正的操作。

const ACTIONS = Object.freeze({
    modeNormal: 'mode-normal',
    modeStandby: 'mode-standby',
    modeDnd: 'mode-dnd',
    toggleVisibility: 'toggle-visibility',
    toggleDoNotDisturb: 'toggle-do-not-disturb',
    toggleStandby: 'toggle-standby',
    toggleHookInstall: 'toggle-hook-install',
    runWorkDemo: 'run-work-demo',
    copyWorkStatusSetup: 'copy-work-status-setup',
    clearChat: 'clear-chat',
    openMemory: 'open-memory',
    openConfig: 'open-config',
    openSetup: 'open-setup',
    openGuide: 'open-guide',
    findPet: 'find-pet',
    openWorkDesk: 'open-work-desk',
    openSettings: 'open-settings',
    openChatLog: 'open-chat-log',
    checkUpdates: 'check-updates',
    setDirectModel: 'set-direct-model',
    quit: 'quit'
});

const DIRECT_MODEL_OPTIONS = Object.freeze(['deepseek-chat', 'deepseek-reasoner']);

// 显示 / 隐藏的全局快捷键（现在在「正常模式 ↔ 待命模式」之间切换）
const TOGGLE_VISIBILITY_ACCELERATOR = 'CommandOrControl+Shift+9';

// 三种互斥的模式：正常 / 待命 / 勿扰 —— 单选（radio），勾一个自动取消另外两个
function modeItems(settings, { standby = false } = {}) {
    const mode = settings.doNotDisturb ? 'dnd' : (standby ? 'standby' : 'normal');

    return [
        { label: '正常模式', type: 'radio', checked: mode === 'normal', action: ACTIONS.modeNormal },
        { label: '待命模式', type: 'radio', checked: mode === 'standby', action: ACTIONS.modeStandby },
        { label: '勿扰模式', type: 'radio', checked: mode === 'dnd', action: ACTIONS.modeDnd }
    ];
}

// 菜单栏托盘：模式单选、找回蓝宝、工作日报、设置、退出
// 其它设置都收进「设置…」窗口，托盘不再摊开一大串
function buildTrayTemplate(settings, { standby = false } = {}) {
    return [
        ...modeItems(settings, { standby }),
        { type: 'separator' },
        { label: '找回蓝宝', action: ACTIONS.findPet },
        { label: 'AI 工作日报', action: ACTIONS.openWorkDesk },
        { label: '设置…', action: ACTIONS.openSettings },
        { type: 'separator' },
        { label: '退出蓝宝', action: ACTIONS.quit }
    ];
}

// 右键菜单：模式单选、工作日报、设置、退出
function buildContextMenuTemplate(settings, { standby = false } = {}) {
    return [
        ...modeItems(settings, { standby }),
        { type: 'separator' },
        { label: 'AI 工作日报', action: ACTIONS.openWorkDesk },
        { label: '设置…', action: ACTIONS.openSettings },
        { type: 'separator' },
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
