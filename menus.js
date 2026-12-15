// 托盘菜单和右键菜单的模板：纯数据，不含任何 Electron 对象或回调。
// 每一项的 action 是字符串，由 tray.js / main.js 绑定到真正的操作。

const { IDLE_SLEEP_OPTIONS, SCALE_OPTIONS } = require('./settings');
const { HOOK_RECIPES, TOOL_LABELS } = require('./work-status');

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
        { label: '自动勿扰', hint: '全屏 / 游戏 / 锁屏', type: 'checkbox', checked: settings.autoDoNotDisturb !== false, action: ACTIONS.toggleAutoDoNotDisturb },
        { label: '跟随所有桌面', type: 'checkbox', checked: settings.followSpaces !== false, action: ACTIONS.toggleFollowSpaces }
    ];
}

function directModelSubmenu(directModel) {
    if (!directModel) return null;

    const options = DIRECT_MODEL_OPTIONS.includes(directModel)
        ? DIRECT_MODEL_OPTIONS
        : [directModel, ...DIRECT_MODEL_OPTIONS];

    return {
        label: '切换模型',
        submenu: options.map((model) => ({
            label: model,
            type: 'radio',
            checked: directModel === model,
            action: ACTIONS.setDirectModel,
            value: model
        }))
    };
}

function chatAndConfigItems({ directModel = '' } = {}) {
    const modelItem = directModelSubmenu(directModel);
    return [
        { label: '设置…', action: ACTIONS.openSettings },
        { label: '清空对话上下文', action: ACTIONS.clearChat },
        { label: '查看 / 管理记忆', action: ACTIONS.openMemory },
        { label: '聊天记录', action: ACTIONS.openChatLog },
        ...(modelItem ? [modelItem] : []),
        { label: '打开配置文件', action: ACTIONS.openConfig },
        { label: '使用指南', action: ACTIONS.openGuide },
        { label: '重新配置 / 桌宠向导', action: ACTIONS.openSetup },
        { label: '检查更新', action: ACTIONS.checkUpdates }
    ];
}

function hookInstallSubmenu({ hookStatuses = {}, hookAvailable = false } = {}) {
    return {
        label: '一键接入工具',
        submenu: Object.keys(HOOK_RECIPES).map((tool) => ({
            label: TOOL_LABELS[tool] || tool,
            type: 'checkbox',
            checked: hookStatuses[tool] === true,
            enabled: hookAvailable,
            action: ACTIONS.toggleHookInstall,
            value: tool
        }))
    };
}

// AI 干活状态联动：开关、系统通知、一键写入 Hook、发送测试状态、复制接入配置。
// statusPort 是蓝宝此刻真正监听的端口；联动没开、或还没连上端口时传 null。
function workStatusItems(settings, { statusPort = null, hookStatuses = {}, hookAvailable = false } = {}) {
    const enabled = settings.workStatus === true;
    const running = enabled && statusPort !== null;
    return [
        { label: 'AI 干活状态联动', type: 'checkbox', checked: enabled, action: ACTIONS.toggleWorkStatus },
        {
            label: '等待/出错时系统通知',
            type: 'checkbox',
            checked: settings.workNotify !== false,
            enabled,
            action: ACTIONS.toggleWorkNotify
        },
        hookInstallSubmenu({ hookStatuses, hookAvailable }),
        {
            label: '发送测试状态',
            enabled: running,
            action: ACTIONS.runWorkDemo
        },
        {
            label: '复制接入配置',
            hint: running ? `127.0.0.1:${statusPort}` : '',
            enabled: running,
            action: ACTIONS.copyWorkStatusSetup
        }
    ];
}

// 菜单栏托盘：全部设置都在这里
function buildTrayTemplate(settings, {
    packaged = false,
    visible = true,
    statusPort = null,
    hookStatuses = {},
    hookAvailable = false,
    directModel = ''
} = {}) {
    return [
        visibilityItem({ visible }),
        scaleSubmenu(settings),
        { type: 'separator' },
        ...toggleItems(settings),
        idleSleepSubmenu(settings),
        { type: 'separator' },
        ...workStatusItems(settings, { statusPort, hookStatuses, hookAvailable }),
        { type: 'separator' },
        ...chatAndConfigItems({ directModel }),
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

// 右键菜单：常用设置 + 折叠的 AI 干活状态子菜单（避免刘海屏找不到顶部托盘图标）
function buildContextMenuTemplate(settings, {
    visible = true,
    statusPort = null,
    hookStatuses = {},
    hookAvailable = false,
    directModel = ''
} = {}) {
    return [
        { label: '变身一次', action: ACTIONS.cycleForm },
        { type: 'separator' },
        scaleSubmenu(settings),
        ...toggleItems(settings),
        idleSleepSubmenu(settings),
        { type: 'separator' },
        {
            label: 'AI 干活状态',
            submenu: workStatusItems(settings, { statusPort, hookStatuses, hookAvailable })
        },
        ...chatAndConfigItems({ directModel }),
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
