// 蓝宝设置窗口：把原来藏在右键菜单里的设置收集到一页。
'use strict';

const api = window.electronAPI;

const els = {
    version: document.getElementById('version'),
    petForm: document.getElementById('sel-petForm'),
    skin: document.getElementById('sel-skin'),
    skinsFolder: document.getElementById('btn-skins-folder'),
    skinsRefresh: document.getElementById('btn-skins-refresh'),
    scaleOptions: document.getElementById('scale-options'),
    followSpaces: document.getElementById('chk-followSpaces'),
    openAtLogin: document.getElementById('chk-openAtLogin'),
    doNotDisturb: document.getElementById('chk-doNotDisturb'),
    autoDoNotDisturb: document.getElementById('chk-autoDoNotDisturb'),
    autoDndNote: document.getElementById('auto-dnd-note'),
    talkFrequency: document.getElementById('sel-talkFrequency'),
    idleSleep: document.getElementById('sel-idleSleep'),
    workStatus: document.getElementById('chk-workStatus'),
    codexLocalActivity: document.getElementById('chk-codexLocalActivity'),
    workNotify: document.getElementById('chk-workNotify'),
    demoButton: document.getElementById('btn-demo'),
    directModel: document.getElementById('sel-directModel'),
    clearChat: document.getElementById('btn-clear-chat'),
    hookList: document.getElementById('hook-list'),
    copySetup: document.getElementById('btn-copy-setup'),
    setupPort: document.getElementById('setup-port'),
    soundEnabled: document.getElementById('chk-soundEnabled'),
    soundVolume: document.getElementById('rng-soundVolume'),
    soundVolumeValue: document.getElementById('sound-volume-value'),
    soundList: document.getElementById('sound-list'),
    reminderEnabled: document.getElementById('chk-reminderEnabled'),
    waterInterval: document.getElementById('sel-waterInterval'),
    sitInterval: document.getElementById('sel-sitInterval')
};

// 性格选项（和向导里的四张卡一一对应）
const PERSONA_OPTIONS = [
    { id: 'lanbao', name: '🐱 蓝宝猫喵' },
    { id: 'caishen', name: '🧧 财神爷' },
    { id: 'niuma', name: '🐴 牛马' },
    { id: 'zhenhuan', name: '👑 甄嬛传' }
];

const SCALE_OPTIONS = [0.75, 1, 1.25, 1.5];
const IDLE_OPTIONS = [3, 5, 10, 0];
const WATER_INTERVAL_OPTIONS = [0, 30, 60, 90, 120];
const SIT_INTERVAL_OPTIONS = [0, 30, 45, 60, 90];
const REASON_LABELS = { locked: '锁屏', fullscreen: '全屏应用', game: '游戏' };

function buildScaleOptions() {
    els.scaleOptions.textContent = '';
    SCALE_OPTIONS.forEach((scale) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.scale = String(scale);
        button.textContent = `${Math.round(scale * 100)}%`;
        els.scaleOptions.appendChild(button);
    });
}

function buildSkinOptions(skins) {
    els.skin.textContent = '';

    const none = document.createElement('option');
    none.value = '';
    none.textContent = '跟随性格（默认）';
    els.skin.appendChild(none);
    for (const persona of PERSONA_OPTIONS) els.skin.add(new Option(persona.name, 'builtin:' + persona.id));

    (Array.isArray(skins) ? skins : []).forEach((skin) => {
        const option = document.createElement('option');
        option.value = skin.id;
        option.textContent = skin.name || skin.id;
        els.skin.appendChild(option);
    });
}

function buildPersonaOptions(settings, aimir) {
    const select = els.petForm;
    select.replaceChildren();
    for (const { name, id } of PERSONA_OPTIONS) select.add(new Option(name, id));
    const addPrompt = (label, value, prompt) => {
        const option = new Option(label, value);
        option.dataset.prompt = prompt;
        select.add(option);
        if (prompt === settings.chatPersona) option.selected = true;
    };
    select.value = settings.petForm;
    addPrompt('🍳 艾米尔 · 北境的小馋猫', 'aimir', aimir);
    const counts = new Map();
    settings.savedPersonas.forEach((text, index) => {
        const name = text.split('\n')[0].slice(0, 40);
        const count = (counts.get(name) || 0) + 1;
        counts.set(name, count);
        addPrompt('自定义 · ' + name + (count > 1 ? ' (' + count + ')' : ''), 'saved-' + index, text);
    });
}

function buildIdleOptions() {
    els.idleSleep.textContent = '';
    IDLE_OPTIONS.forEach((minutes) => {
        const option = document.createElement('option');
        option.value = String(minutes);
        option.textContent = minutes === 0 ? '从不' : `${minutes} 分钟`;
        els.idleSleep.appendChild(option);
    });
}

function buildReminderOptions() {
    els.waterInterval.textContent = '';
    WATER_INTERVAL_OPTIONS.forEach((minutes) => {
        const option = document.createElement('option');
        option.value = String(minutes);
        option.textContent = minutes === 0 ? '从不' : `${minutes} 分钟`;
        els.waterInterval.appendChild(option);
    });
    els.sitInterval.textContent = '';
    SIT_INTERVAL_OPTIONS.forEach((minutes) => {
        const option = document.createElement('option');
        option.value = String(minutes);
        option.textContent = minutes === 0 ? '从不' : `${minutes} 分钟`;
        els.sitInterval.appendChild(option);
    });
}

let savedSettings;
let importedDraft = false;
const personaText = document.getElementById('persona-text');
const personaFile = document.getElementById('persona-file');
document.getElementById('persona-load').onclick = () => personaFile.click();
personaFile.onchange = async () => {
    const file = personaFile.files[0];
    personaFile.value = '';
    if (!file) return;
    try {
        if (file.size > 24000 || !/\.(txt|md)$/i.test(file.name)) throw Error();
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim();
        if (!text || text.length > 6000 || text.includes('\0')) throw Error();
        importedDraft = true;
        personaText.value = text;
        personaText.focus();
        notice('已载入预览，确认后点「保存并启用」');
    } catch {
        notice('请选择 1 至 6000 字的 UTF-8 TXT 或 Markdown 文件', { error: true });
    }
};
document.getElementById('persona-use').onclick = () => {
    if (!personaText.value.trim()) return notice('请先填写人格', { error: true });
    const next = { chatPersona: personaText.value.trim() };
    const active = savedSettings.chatPersona;
    if (!importedDraft && savedSettings.savedPersonas.includes(active) &&
        active.split('\n')[0] === next.chatPersona.split('\n')[0]) {
        next.replacePersona = savedSettings.chatPersona;
    }
    patch(next);
};
document.getElementById('persona-clear').onclick = () => {
    if (savedSettings.savedPersonas.includes(savedSettings.chatPersona) && window.confirm('从性格列表删除当前自定义人格？')) {
        patch({ replacePersona: savedSettings.chatPersona, chatPersona: '' });
    }
};

function render(state) {
    const settings = state?.settings || {};
    savedSettings = settings;

    document.getElementById('version').textContent = state?.version ? `v${state.version}` : '';

    buildPersonaOptions(settings, state.aimirPrompt);
    const active = settings.chatPersona || '';
    if (personaText.defaultValue !== active) {
        importedDraft = false;
        personaText.defaultValue = active;
        personaText.value = active;
    }
    document.getElementById('persona-clear').hidden = !settings.savedPersonas.includes(active);
    document.getElementById('persona-status').textContent = active
        ? 'AI 聊天人格 · ' + active.split('\n')[0].slice(0, 28) : 'AI 聊天人格 · 使用内置性格';
    buildSkinOptions(state?.skins || []);
    els.skin.value = settings.skinId || '';
    if (settings.skinId && els.skin.selectedIndex < 0) {
        els.skin.add(new Option(settings.skinId + '（未找到，暂时跟随性格）', settings.skinId, false, true));
    }

    [...els.scaleOptions.children].forEach((button) => {
        button.classList.toggle('active', Number(button.dataset.scale) === settings.scale);
    });

    els.followSpaces.checked = settings.followSpaces !== false;
    els.openAtLogin.checked = settings.openAtLogin === true;
    els.doNotDisturb.checked = settings.doNotDisturb === true;
    els.autoDoNotDisturb.checked = settings.autoDoNotDisturb !== false;
    els.talkFrequency.value = settings.talkFrequency;
    els.idleSleep.value = String(settings.idleSleepMinutes);
    els.workStatus.checked = settings.workStatus === true;
    els.codexLocalActivity.checked = settings.codexLocalActivity === true;
    els.codexLocalActivity.disabled = !settings.workStatus;
    els.workNotify.checked = settings.workNotify !== false;

    els.reminderEnabled.checked = settings.reminderEnabled !== false;
    els.waterInterval.value = String(settings.waterIntervalMinutes ?? 60);
    els.sitInterval.value = String(settings.sitIntervalMinutes ?? 45);
    els.waterInterval.disabled = !els.reminderEnabled.checked;
    els.sitInterval.disabled = !els.reminderEnabled.checked;

    els.openAtLogin.disabled = !state?.packaged;

    const reasons = state?.autoDnd?.reasons || [];
    if (state?.autoDnd?.active) {
        els.autoDndNote.hidden = false;
        els.autoDndNote.textContent = `自动勿扰生效中（${reasons.map((reason) => REASON_LABELS[reason] || reason).join('、') || '自动'}）`;
    } else {
        els.autoDndNote.hidden = true;
    }

    els.soundEnabled.checked = settings.soundEnabled !== false;
    els.soundVolume.value = String(Math.round(Number(settings.soundVolume ?? 0.6) * 100));
    els.soundVolumeValue.textContent = `${els.soundVolume.value}%`;

    renderSoundList(state);
    syncPreviewVolume();
    renderDirectModel(state);
    renderHooks(state);

    const statusPort = Number(state?.statusPort) || 0;
    const canCopy = Boolean(settings.workStatus) && statusPort > 0;
    els.copySetup.disabled = !canCopy;
    els.setupPort.textContent = canCopy
        ? `当前监听 127.0.0.1:${statusPort}`
        : '联动没开启、或接收器还没连上时不能复制。';
}

function soundPreviewUrl(categoryId, file) {
    // 开工 这类跨类别借用的音效，file 里会带目录：confirm/xxx.mp3
    if (String(file).includes('/')) {
        return `assets/sounds/${String(file).split('/').map(encodeURIComponent).join('/')}`;
    }
    return `assets/sounds/${categoryId}/${encodeURIComponent(file)}`;
}

// 试听：用当前滑杆的音量放一下，方便边调边听。
// 要留一个引用：不然 Chromium 的 GC 可能在播放途中把它收走，试听会被掐断。
let previewAudio = null;
let previewCategory = '';

function syncPreviewVolume() {
    const volume = els.soundEnabled.checked ? Math.min(1, Math.max(0, Number(els.soundVolume.value) / 100)) : 0;
    if (previewAudio) {
        previewAudio.volume = volume;
        if (!volume || savedSettings?.soundPicks?.[previewCategory] === '') previewAudio.pause();
    }
    for (const controls of els.soundList.querySelectorAll('.sound-controls')) {
        const button = controls.querySelector('button');
        button.disabled = !volume || !controls.querySelector('select').value;
        button.textContent = button.disabled ? '已静音' : '试听';
    }
    return volume;
}

function previewSound(categoryId, file) {
    const volume = syncPreviewVolume();
    if (!file || !volume) return;
    try {
        if (previewAudio) {
            try { previewAudio.pause(); } catch {}
            previewAudio = null;
        }
        const audio = new Audio(soundPreviewUrl(categoryId, file));
        previewAudio = audio;
        previewCategory = categoryId;
        audio.addEventListener('ended', () => { if (previewAudio === audio) previewAudio = null; });
        audio.addEventListener('error', () => { if (previewAudio === audio) previewAudio = null; });
        audio.volume = volume;
        const played = audio.play();
        if (played && typeof played.catch === 'function') played.catch(() => {});
    } catch (error) {
        console.error('试听失败:', error);
    }
}

function renderSoundList(state) {
    const categories = Array.isArray(state?.sounds) ? state.sounds : [];
    const picks = state?.settings?.soundPicks || {};
    els.soundList.textContent = '';

    categories.forEach((category) => {
        const row = document.createElement('div');
        row.className = 'row sound-row';

        const text = document.createElement('span');
        text.className = 'row-text';
        const label = document.createElement('span');
        label.className = 'label';
        label.textContent = category.label;
        const hint = document.createElement('span');
        hint.className = 'desc';
        hint.textContent = category.hint || '';
        text.append(label, hint);

        const controls = document.createElement('span');
        controls.className = 'sound-controls';

        const select = document.createElement('select');
        select.className = 'sound-select';
        select.setAttribute('aria-label', `${category.label} 提示音`);

        // 每一类都可以选「静音」：不想这个场景有声音就不打扰
        const muteOption = document.createElement('option');
        muteOption.value = '';
        muteOption.textContent = '静音';
        select.appendChild(muteOption);

        (category.files || []).forEach((entry) => {
            const option = document.createElement('option');
            option.value = entry.file;
            option.textContent = entry.name || entry.file;
            select.appendChild(option);
        });
        select.value = Object.prototype.hasOwnProperty.call(picks, category.id) ? picks[category.id] : (category.default || '');
        select.addEventListener('change', () => {
            if (previewCategory === category.id) previewAudio?.pause();
            patch({ soundPicks: { [category.id]: select.value } });
        });

        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'btn';
        preview.textContent = '试听';
        preview.addEventListener('click', () => previewSound(category.id, select.value));

        controls.append(select, preview);
        row.append(text, controls);
        els.soundList.appendChild(row);
    });
}

function renderDirectModel(state) {
    const options = Array.isArray(state?.directModelOptions) ? state.directModelOptions : [];
    const current = state?.directModel || '';
    const list = current && !options.includes(current) ? [current, ...options] : options;

    els.directModel.textContent = '';
    if (!current) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = '默认（未切换）';
        els.directModel.appendChild(option);
    }
    list.forEach((model) => {
        const option = document.createElement('option');
        option.value = model;
        option.textContent = model;
        els.directModel.appendChild(option);
    });
    els.directModel.value = current;
}

function renderHooks(state) {
    const tools = Array.isArray(state?.hookTools) ? state.hookTools : [];
    els.hookList.textContent = '';

    tools.forEach((tool) => {
        const row = document.createElement('li');
        row.className = 'row';

        const label = document.createElement('span');
        label.className = 'label';
        label.textContent = tool.label;
        const info = document.createElement('span');
        info.className = 'row-text';
        const health = document.createElement('span');
        health.className = 'desc hook-health ' + tool.health.level;
        health.textContent = tool.health.text;
        info.append(label, health);

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = tool.installed === true;
        input.disabled = !state?.hookAvailable || tool.unreadable;
        input.setAttribute('aria-label', tool.label + ' 接入');
        input.title = tool.installed ? '已配置，取消勾选就移除' : '勾选后接入';
        input.addEventListener('change', async () => {
            input.disabled = true;
            await runAction('toggle-hook-install', tool.tool, input.checked ? '配置已保存，等待实际事件' : '已移除接入');
            refresh();
        });

        row.append(info);
        if (tool.needsUpdate && state.hookAvailable) {
            const update = document.createElement('button');
            update.type = 'button';
            update.className = 'btn';
            update.textContent = '更新接入';
            update.title = '重新写入 Blumi 的事件配置，补齐中断和工具执行后的通知';
            update.onclick = async () => {
                if (!window.confirm('更新 ' + tool.label + ' 的 Blumi 接入配置？其他工具的配置会保留。更新后可能需要重新审核并重启对应工具。')) return;
                update.disabled = true;
                try {
                    const result = await api.invoke('setup-install-tool', tool.tool);
                    notice(result.ok ? '配置已更新，请在工具中运行任务验证' : '更新失败，请检查配置和权限', {error:!result.ok});
                } catch { notice('更新未完成，请重试', {error:true}); }
                finally { await refresh(); }
            };
            row.append(update);
        }
        row.append(input);
        els.hookList.appendChild(row);
    });
}

const feedback = document.getElementById('settings-feedback');
let feedbackTimer;
function notice(text, { error = false, undo } = {}) {
    clearTimeout(feedbackTimer);
    feedback.hidden = false;
    feedback.classList.toggle('error', error);
    feedback.querySelector('span').textContent = text;
    const button = feedback.querySelector('button');
    button.hidden = !undo;
    button.onclick = undo ? () => { button.hidden = true; undo(); } : null;
    feedbackTimer = setTimeout(() => { feedback.hidden = true; }, undo ? 6500 : error ? 6000 : 2400);
}

async function refresh() {
    try {
        render(await api.invoke('settings-window-state'));
    } catch {
        notice('未能读取设置，请重新打开设置窗口。', { error: true });
    }
}

async function runAction(action, value, success) {
    try {
        const result = await api.invoke('settings-window-action', action, value);
        if (!result?.ok) notice(result?.message || '操作失败，请重试。', { error: true });
        else if (result.message || success) notice(result.message || success);
    } catch {
        notice('操作失败，请稍后重试。', { error: true });
    }
}

// 每次只撤销刚修改的字段，保留其他窗口随后做的更改。
async function patch(next, undoing = false) {
    const before = savedSettings;
    try {
        const result = await api.invoke('settings-window-set', next);
        render(result);
        if ('chatPersona' in next) {
            importedDraft = false;
            personaText.value = result.settings.chatPersona;
            return notice(next.replacePersona && !next.chatPersona ? '已删除自定义人格' : '性格已保存');
        }
        if (undoing) return notice('已撤销更改');
        if (!before) return notice('设置已保存');
        const keys = Object.keys(next);
        const previous = Object.fromEntries(keys.map(key => [key, before[key]]));
        if (next.soundPicks) {
            const id = Object.keys(next.soundPicks)[0];
            previous.soundPicks = { [id]: before.soundPicks[id] };
        }
        notice('设置已保存', { undo: () => {
            if (keys.some(key => JSON.stringify(savedSettings[key]) !== JSON.stringify(result.settings[key]))) {
                notice('设置已变化，无法撤销。', { error: true });
                return;
            }
            patch(previous, true);
        } });
    } catch {
        await refresh();
        notice(undoing ? '撤销失败，请重试。' : '设置未保存，请检查文件权限和可用空间。', { error: true });
    }
}

async function checkConnections(manual = false) {
    if (!manual && (document.hidden || !document.hasFocus() || els.hookList.contains(document.activeElement))) return;
    try {
        renderHooks(await api.invoke('tool-connections'));
        if (manual) notice('已检查接入配置和最近通信');
    } catch {
        if (manual) notice('暂时无法读取连接状态', { error:true });
    }
}

function bind() {
    document.getElementById('open-desk').onclick = () => api.invoke('work-desk','open');
    document.getElementById('check-tools').onclick = () => checkConnections(true);
    window.addEventListener('focus', () => checkConnections());
    setInterval(checkConnections, 15000);
    els.scaleOptions.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-scale]');
        if (!button) return;
        patch({ scale: Number(button.dataset.scale) });
    });

    els.petForm.addEventListener('change', () => {
        const prompt = els.petForm.selectedOptions[0].dataset.prompt;
        patch(prompt ? { chatPersona: prompt } : { petForm: els.petForm.value, chatPersona: '' });
    });
    els.skin.addEventListener('change', () => patch({ skinId: els.skin.value }));
    els.skinsFolder.addEventListener('click', () => {
        api.invoke('open-skins-folder')
            .then(() => refresh())
            .catch(() => notice('无法打开皮肤文件夹。', { error: true }));
    });
    els.skinsRefresh.addEventListener('click', () => api.invoke('skin-workshop', 'refresh').then(() => notice('皮肤已刷新')).catch(() => notice('刷新失败，请重试。', { error: true })));
    els.followSpaces.addEventListener('change', () => patch({ followSpaces: els.followSpaces.checked }));
    els.openAtLogin.addEventListener('change', () => patch({ openAtLogin: els.openAtLogin.checked }));
    els.doNotDisturb.addEventListener('change', () => patch({ doNotDisturb: els.doNotDisturb.checked }));
    els.autoDoNotDisturb.addEventListener('change', () => patch({ autoDoNotDisturb: els.autoDoNotDisturb.checked }));
    els.idleSleep.addEventListener('change', () => patch({ idleSleepMinutes: Number(els.idleSleep.value) }));
    els.talkFrequency.addEventListener('change', () => patch({ talkFrequency: els.talkFrequency.value }));
    els.workStatus.addEventListener('change', () => {
        document.getElementById('demo-result').hidden = true;
        patch({ workStatus: els.workStatus.checked });
    });
    els.codexLocalActivity.addEventListener('change', () => patch({ codexLocalActivity: els.codexLocalActivity.checked }));
    els.workNotify.addEventListener('change', () => patch({ workNotify: els.workNotify.checked }));

    els.reminderEnabled.addEventListener('change', () => {
        const enabled = els.reminderEnabled.checked;
        els.waterInterval.disabled = !enabled;
        els.sitInterval.disabled = !enabled;
        patch({ reminderEnabled: enabled });
    });
    els.waterInterval.addEventListener('change', () => patch({ waterIntervalMinutes: Number(els.waterInterval.value) }));
    els.sitInterval.addEventListener('change', () => patch({ sitIntervalMinutes: Number(els.sitInterval.value) }));

    els.demoButton.addEventListener('click', async () => {
        const result = document.getElementById('demo-result');
        result.hidden = false;
        els.demoButton.disabled = true;
        try {
            const reply = await api.invoke('settings-window-action', 'run-work-demo');
            result.textContent = reply.ok ? '测试已发送，Blumi 将依次展示工作、等待和完成状态。' : reply.message;
        } catch {
            result.textContent = '测试发送失败，请稍后重试。';
        } finally { els.demoButton.disabled = false; }
    });

    els.soundEnabled.addEventListener('change', () => patch({ soundEnabled: els.soundEnabled.checked }));
    els.soundVolume.addEventListener('input', () => {
        syncPreviewVolume();
        els.soundVolumeValue.textContent = `${els.soundVolume.value}%`;
    });
    els.soundVolume.addEventListener('change', () => {
        patch({ soundVolume: Number(els.soundVolume.value) / 100 });
    });

    els.directModel.addEventListener('change', async () => {
        if (!els.directModel.value) return;
        await runAction('set-direct-model', els.directModel.value, '模型已切换');
        refresh();
    });

    els.clearChat.addEventListener('click', async () => {
        if (!window.confirm('清空当前对话上下文？')) return;
        await runAction('clear-chat', undefined, '已开始新对话，聊天记录已保留');
    });

    els.copySetup.addEventListener('click', () => {
        runAction('copy-work-status-setup', undefined, '接入配置已复制');
    });

    document.querySelectorAll('[data-action]').forEach((button) => {
        button.addEventListener('click', () => {
            runAction(button.dataset.action);
        });
    });

    api.on('settings-changed', () => {
        refresh();
    });
}

buildScaleOptions();
buildIdleOptions();
buildReminderOptions();
bind();
refresh();

function bindBackup() {
    const el = suffix => document.getElementById('backup-' + suffix);
    const dialog = el('dialog');
    const form = el('form');
    let mode, busy = false;
    for (const action of ['export','restore']) el(action).onclick = () => {
        mode = action;
        clearTimeout(feedbackTimer);
        feedback.hidden = true;
        const exporting = mode === 'export';
        el('title').textContent = exporting ? '创建加密备份' : '从备份恢复';
        el('intro').textContent = exporting ? '请妥善保存密码，忘记后无法解密。'
            : '输入原备份密码并选择文件。核对内容并确认后才会替换数据。';
        el('confirm-label').hidden = !exporting;
        el('confirm').required = exporting;
        el('message').textContent = '';
        el('submit').textContent = exporting ? '选择保存位置' : '选择备份文件';
        dialog.showModal();
        el('key').focus();
    };
    el('folder').onclick = async () => {
        const result = await api.invoke('pet-backup', 'folder').catch(() => null);
        if (!result?.ok) notice(result?.error || '无法打开备份文件夹。', {error:true});
    };
    el('cancel').onclick = () => dialog.close();
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    dialog.onclose = () => form.reset();
    form.onsubmit = async event => {
        event.preventDefault();
        if (busy) return;
        const message = el('message');
        const password = el('key').value;
        if (mode === 'export' && password !== el('confirm').value) {
            message.textContent = '两次密码不一致，请重新输入。';
            return;
        }
        busy = true;
        for (const field of form.elements) field.disabled = true;
        message.textContent = '正在处理，请稍候…';
        try {
            const result = await api.invoke('pet-backup',mode,password);
            if (result.ok) { dialog.close(); notice(result.message || '已恢复，正在重启。'); }
            else message.textContent = result.canceled ? '已取消，原数据未更改。' : result.error;
        } catch { message.textContent = '操作未完成，请重试。'; }
        finally {
            busy = false;
            for (const field of form.elements) field.disabled = false;
        }
    };
}
bindBackup();
