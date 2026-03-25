const { contextBridge, ipcRenderer } = require('electron');

const sendChannels = new Set(['set-ignore-mouse-events', 'drag-window', 'set-window-height']);
const invokeChannels = new Set(['get-response', 'get-daily-brief', 'check-openclaw-health']);
const onChannels = new Set(['schedule-alert', 'daily-brief-status', 'openclaw-status', 'chat-response-chunk']);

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
