// 蓝宝聊天记录窗口：读主进程落盘的最近对话，能刷新也能清空。
'use strict';

const api = window.electronAPI;

const els = {
    list: document.getElementById('list'),
    empty: document.getElementById('empty'),
    count: document.getElementById('count'),
    refresh: document.getElementById('btn-refresh'),
    clear: document.getElementById('btn-clear')
};

function formatTime(at) {
    if (!at) return '';
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });
}

function render(entries) {
    const list = Array.isArray(entries) ? entries : [];
    els.list.textContent = '';
    els.empty.hidden = list.length > 0;
    els.count.textContent = list.length ? `共 ${list.length} 条对话` : '';

    for (const entry of list) {
        const card = document.createElement('article');
        card.className = 'entry';

        const time = document.createElement('div');
        time.className = 'time';
        time.textContent = formatTime(entry.at);
        card.appendChild(time);

        if (entry.user) {
            const line = document.createElement('div');
            line.className = 'line user';
            const who = document.createElement('span');
            who.className = 'who';
            who.textContent = '你';
            const text = document.createElement('span');
            text.className = 'text';
            text.textContent = entry.user;
            line.append(who, text);
            card.appendChild(line);
        }

        if (entry.assistant) {
            const line = document.createElement('div');
            line.className = 'line assistant';
            const who = document.createElement('span');
            who.className = 'who';
            who.textContent = '蓝宝';
            const text = document.createElement('span');
            text.className = 'text';
            text.textContent = entry.assistant;
            line.append(who, text);
            card.appendChild(line);
        }

        els.list.appendChild(card);
    }
}

const statusBar = document.getElementById('history-status');
let statusTimer;
function feedback(text) {
    clearTimeout(statusTimer);
    statusBar.hidden = false;
    statusBar.textContent = text;
    statusTimer = setTimeout(() => { statusBar.hidden = true; }, 3500);
}

async function load() {
    try {
        render(await api.invoke('chat-log-list'));
    } catch (error) {
        feedback('读取聊天记录失败，请稍后刷新。');
    }
}

els.refresh.addEventListener('click', load);

els.clear.addEventListener('click', async () => {
    const ok = window.confirm('清空全部聊天记录？这不会清空当前的对话上下文。');
    if (!ok) return;
    try {
        render(await api.invoke('chat-log-clear'));
        feedback('已清空聊天记录，当前对话已保留。');
    } catch (error) {
        feedback('清空失败，请检查文件权限。');
    }
});

load();
// 窗口开着时，有新聊天也能自动跟上
setInterval(load, 5000);
