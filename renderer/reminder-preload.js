const { ipcRenderer } = require('electron');

// 任务详情可能来自外部工具。只显示纯文本，不把内容放进 URL 或页面脚本。
ipcRenderer.once('banner-content', (_event, { title, body }) => {
    document.getElementById('title').textContent = title || '';
    document.getElementById('notice').textContent = body || '';
    ipcRenderer.send('banner-ready');
});
