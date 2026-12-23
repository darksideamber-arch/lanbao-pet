const { contextBridge, ipcRenderer } = require('electron');

// 渲染层 → 主进程（不等结果）
const sendChannels = new Set([
    'set-ignore-mouse-events',
    'set-window-height',
    'read-reply', 'cancel-chat',
    'drag-start',
    'drag-end',
    'focus-input',
    'blur-input',
    'open-context-menu',
    'copy-text',
    'standby-restore'
]);
// 渲染层 → 主进程（等结果）
const invokeChannels = new Set([
    'get-response',
    'get-settings',
    'get-work-status',
    'memory-options', 'memory-edit', 'memory-undo', 'memory-erase', 'care-poll', 'care-shown',
    'list-memories',
    'delete-memory-by-id',
    'toggle-memory-pin',
    // 桌宠向导
    'setup-get-state',
    'setup-get-sounds',
    'setup-save-config',
    'setup-save-profile',
    'setup-test-connection',
    'setup-detect-tools',
    'setup-install-tool',
    'setup-step',
    'setup-finish',
    'setup-open-guide',
    // 设置窗口 / 聊天记录
    'tool-connections', 'pet-backup', 'care-action',
    'settings-window-state',
    'settings-window-set',
    'settings-window-action',
    'chat-log-list',
    'chat-log-clear',
    'work-desk', 'role-studio',
    'skin-workshop',
    'open-skins-folder'
]);
// 主进程 → 渲染层
const onChannels = new Set([
    'role-preview', 'reader-text', 'memory-context-reset', 'memory-changed', 'memory-reveal', 'memory-notice',
    'chat-response-chunk',
    'presence-changed',
    'settings-changed',
    'context-action',
    'drag-motion',
    'work-status',
    'work-recap', 'work-announcement',
    'pet-reminder',
    'mouse-cursor',
    'standby-changed'
]);

function assertAllowedChannel(channel, allowedChannels, actionLabel) {
    if (!allowedChannels.has(channel)) {
        throw new Error(`不允许${actionLabel}的 IPC 通道: ${channel}`);
    }
}

contextBridge.exposeInMainWorld('electronAPI', {
    send(channel, ...args) {
        assertAllowedChannel(channel, sendChannels, '发送');
        ipcRenderer.send(channel, ...args);
    },
    invoke(channel, ...args) {
        assertAllowedChannel(channel, invokeChannels, '调用');
        return ipcRenderer.invoke(channel, ...args);
    },
    on(channel, listener) {
        assertAllowedChannel(channel, onChannels, '监听');
        const wrappedListener = (_event, ...args) => listener(...args);
        ipcRenderer.on(channel, wrappedListener);

        return () => ipcRenderer.removeListener(channel, wrappedListener);
    }
});
