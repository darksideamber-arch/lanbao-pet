'use strict';
(() => {
    const api = window.electronAPI;
    const root = document.getElementById('memories');
    const labels = {identity:'关于我',preference:'偏好',habit:'习惯',context:'近况'};
    root.innerHTML = `
        <div class="tools"><strong id="count">记忆</strong>
        <input type="search" placeholder="搜索记忆" aria-label="搜索记忆">
        <select aria-label="筛选记忆"><option value="">全部</option><option value="pending">待处理</option><option value="follow">主动关心</option><option value="date">重要日期</option><option value="pin">长期记忆</option>
        <option value="identity">关于我</option><option value="preference">偏好</option><option value="habit">习惯</option><option value="context">近况</option></select>
        <button class="btn primary" id="add">＋ 添加</button></div>
        <button class="btn" id="pending" hidden></button>
        <div class="group" id="entries"></div><div class="status" hidden role="status"></div>
        <dialog><form><h2>添加记忆</h2>
        <textarea aria-label="记忆内容" rows="4" required maxlength="4000" placeholder="例如，下周有一场重要的面试"></textarea>
        <label class="row">长期记住<input type="checkbox" name="pin"></label>
        <label class="row">允许蓝宝主动关心这件事<input type="checkbox" name="allowCare"></label>
        <label class="row">重要日期（可选）<input type="date" name="day"></label>
        <div id="schedule"><label class="row">关怀时间<input type="time" name="clock"></label>
        <label class="row">每年重复<input type="checkbox" name="annual"></label></div>
        <p class="note">设置日期后会长期保留并按时提醒。勾选主动关心后，蓝宝会在前一天傍晚或次日问候。未设日期的同一件事，最多每周问候一次。</p>
        <p role="alert" class="error"></p>
        <div class="links"><button class="btn" type="button" id="cancel">取消</button><button class="btn primary">保存</button></div>
        </form></dialog>`;
    const $ = selector => root.querySelector(selector);
    const dialog = $('dialog'), form = $('form'), fields = form.elements;
    const day = fields.day, pin = fields.pin;
    let items = [], editing, timer;
    function node(tag, text, cls) {
        const el = document.createElement(tag);
        el.textContent = text;
        el.className = cls;
        return el;
    }
    function action(label, run, cls = '') {
        const button = node('button', label, 'btn ' + cls);
        button.onclick = async () => {
            try { await run(); } catch { status('操作失败，请刷新后重试。'); }
        };
        return button;
    }
    function status(text, id) {
        const bar = $('.status');
        bar.hidden = false;
        bar.textContent = text + '  ';
        if (id) bar.append(action('撤销', async () => status(await api.invoke('memory-undo', id) ? '已撤销删除' : '记忆已更新，无法撤销')));
        clearTimeout(timer);
        timer = setTimeout(() => { bar.hidden = true; }, id ? 30000 : 3500);
    }
    function updateSchedule() {
        $('#schedule').hidden = !day.value;
        pin.disabled = Boolean(day.value);
        if (day.value) pin.checked = true;
    }
    function edit(item = {}) {
        editing = item.id ? item : null;
        $('h2').textContent = editing ? '编辑记忆' : '添加记忆';
        $('textarea').value = item.content || '';
        day.value = item.date || '';
        fields.clock.value = item.time || '09:00';
        fields.annual.checked = Boolean(item.annual);
        fields.allowCare.checked = Boolean(item.allowCare);
        pin.checked = item.pinned ?? true;
        $('.error').textContent = '';
        updateSchedule();
        dialog.showModal();
    }
    day.onchange = updateSchedule;
    $('#add').onclick = () => edit();
    $('#cancel').onclick = () => dialog.close();
    form.onsubmit = async e => {
        e.preventDefault();
        const input = { id: editing?.id, updatedAt: editing?.updatedAt, content: $('textarea').value, pinned: pin.checked, allowCare: fields.allowCare.checked,
            date: day.value, time: fields.clock.value, annual: fields.annual.checked };
        try {
            await api.invoke('memory-edit', input);
            dialog.close();
            $('select').value = '';
            $('input').value = '';
            await refresh();
            status('已保存');
        } catch (err) { $('.error').textContent = err.message.split('Error: ').pop(); }
    };
    function draw() {
        const q = $('input').value.trim().toLowerCase();
        const filter = $('select').value;
        const pending = items.filter(m => m.pendingDay).length;
        $('#pending').hidden = !pending && filter !== 'pending';
        $('#pending').textContent = filter === 'pending' ? '返回全部记忆' : '待处理提醒 · ' + pending;
        const results = items.filter(m => m.content.toLowerCase().includes(q) &&
            (!filter || filter === m.category || (filter === 'pending' && m.pendingDay) || (filter === 'follow' && m.allowCare) || (filter === 'pin' && m.pinned) || (filter === 'date' && m.date)));
        if (filter === 'pending') results.sort((a,b) => (a.pendingDay+a.time).localeCompare(b.pendingDay+b.time));
        $('#count').textContent = '记忆 · ' + results.length;
        const list = $('#entries');
        list.replaceChildren();
        if (!results.length) {
            const empty = node('div', items.length ? '没有匹配的记忆' : '有什么想让我记住的事吗？', 'empty');
            const img = document.createElement('img');
            img.src = 'assets/sprites/pet_wait.webp';
            img.alt = '';
            empty.prepend(img);
            list.append(empty);
            return;
        }
        for (const item of results) {
            const row = node('div', '', 'row');
            const detail = node('div', '', 'row-text');
            detail.append(node('div', item.content, 'entry'));
            if (item.date) detail.append(node('div', (item.annual ? '每年 ' + item.date.slice(5) : item.date) + ' · ' + item.time, 'date'));
            if (item.pendingDay) {
                const snoozed = item.snoozeUntil > Date.now() && item.lastShown === item.pendingDay;
                const label = snoozed ? '稍后提醒 · ' + new Date(item.snoozeUntil).toLocaleString('zh-CN')
                    : (item.lastShown === item.pendingDay ? '已提醒，待处理 · ' : '到期未处理 · ') + item.pendingDay;
                detail.append(node('div', label, 'meta'));
                const handle = async command => {
                    for (const button of controls.children) button.disabled = true;
                    const ref = { id:item.id, updatedAt:item.updatedAt, day:item.pendingDay, revision:item.careRevision };
                    const ok = await api.invoke('care-action', ref, command).finally(() => {
                        for (const button of controls.children) button.disabled = false;
                    });
                    status(!ok ? '提醒已更新，请重新查看。' : command === 'complete' ? '已完成这次提醒' : '已安排 10 分钟后提醒');
                    await refresh();
                };
                const controls = node('div', '', 'links');
                if (!snoozed && document.getElementById('dateCare').checked)
                    controls.append(action('10 分钟后提醒', () => handle('snooze')));
                controls.append(action('已完成', () => handle('complete'), 'primary'));
                detail.append(controls);
            } else if (item.date && item.completedOn) {
                const label = '已完成 · ' + item.completedOn;
                detail.append(node('div', label, 'meta'));
            }
            const info = [item.allowCare ? '主动关心' : '', item.pinned ? '长期' : '', labels[item.category], item.origin, new Date(item.createdAt).toLocaleDateString('zh-CN')];
            detail.append(node('div',info.filter(Boolean).join(' · '),'meta'));
            row.append(detail, action('编辑', () => edit(item)), action('删除', async () => {
                if (await api.invoke('delete-memory-by-id', item.id)) status('已删除一条记忆', item.id);
                else status('记忆已变化，请刷新后重试。');
            }, 'danger'));
            list.append(row);
        }
    }
    async function refresh() {
        try { items = await api.invoke('list-memories'); draw(); }
        catch { status('暂时无法读取记忆。'); }
    }
    $('#pending').onclick = () => {
        $('input').value = '';
        $('select').value = $('select').value === 'pending' ? '' : 'pending';
        draw();
    };
    api.on('memory-reveal', async id => {
        await refresh();
        const item = items.find(m => m.id === id);
        if (!item) return status('这条记忆已删除');
        if (dialog.open) { $('.error').textContent = '请先保存正在编辑的记忆。'; return; }
        edit(item);
    });
    $('input').oninput = draw;
    $('select').onchange = draw;
    api.on('memory-changed', async () => {
        await refresh();
        if (editing && !items.some(m => m.id === editing.id)) dialog.close();

    });
    refresh();
    window.addEventListener('focus', refresh);
    setInterval(() => { if (!document.hidden && !dialog.open) refresh(); }, 30000);
    const switches = ['autoMemory', 'temporaryChat', 'dateCare', 'memoryCare'];
    function sync(options) {
        for (const key of switches) document.getElementById(key).checked = !!options[key];
        draw();
    }
    async function loadOptions() {
        try { sync(await api.invoke('memory-options')); }
        catch { status('未能读取记忆偏好'); }
    }
    for (const key of switches) {
        const control = document.getElementById(key);
        control.onchange = async () => {
            try { sync(await api.invoke('memory-options', key, control.checked)); status('设置已保存'); }
            catch { await loadOptions(); status('未能保存设置，请稍后重试。'); }
        };
    }
    loadOptions();
    document.getElementById('logs').onclick = () => api.invoke('settings-window-action', 'open-chat-log');
    document.getElementById('erase').onclick = async () => {
        if (!confirm('永久清除本机的记忆、重要日期、聊天记录和当前对话？同步备份也会清除。单独的加密备份会保留。不会删除模型服务商保存的数据。此操作不可撤销。')) return;
        try {
            if (!await api.invoke('memory-erase')) throw Error();
            alert('本机的记忆与聊天数据已清除。');
        } catch { alert('未能全部清除，请检查文件权限后重试。'); }
    };
})();
