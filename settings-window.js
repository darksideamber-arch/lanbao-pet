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
    idleSleep: document.getElementById('sel-idleSleep'),
    workStatus: document.getElementById('chk-workStatus'),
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

// 性格 = 形态（和向导里的四张卡一一对应）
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
    none.textContent = '默认（蓝宝）';
    els.skin.appendChild(none);

    (Array.isArray(skins) ? skins : []).forEach((skin) => {
        const option = document.createElement('option');
        option.value = skin.id;
        option.textContent = skin.name || skin.id;
        els.skin.appendChild(option);
    });
}

function buildPersonaOptions() {
    els.petForm.textContent = '';
    PERSONA_OPTIONS.forEach((persona) => {
        const option = document.createElement('option');
        option.value = persona.id;
        option.textContent = persona.name;
        els.petForm.appendChild(option);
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

function render(state) {
    const settings = state?.settings || {};

    document.getElementById('version').textContent = state?.version ? `v${state.version}` : '';

    els.petForm.value = settings.petForm || 'lanbao';
    buildSkinOptions(state?.skins || []);
    els.skin.value = settings.skinId || '';

    [...els.scaleOptions.children].forEach((button) => {
        button.classList.toggle('active', Number(button.dataset.scale) === settings.scale);
    });

    els.followSpaces.checked = settings.followSpaces !== false;
    els.openAtLogin.checked = settings.openAtLogin === true;
    els.doNotDisturb.checked = settings.doNotDisturb === true;
    els.autoDoNotDisturb.checked = settings.autoDoNotDisturb !== false;
    els.idleSleep.value = String(settings.idleSleepMinutes);
    els.workStatus.checked = settings.workStatus === true;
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

function previewSound(categoryId, file) {
    if (!file) return;
    try {
        if (previewAudio) {
            try { previewAudio.pause(); } catch {}
            previewAudio = null;
        }
        const audio = new Audio(soundPreviewUrl(categoryId, file));
        previewAudio = audio;
        audio.addEventListener('ended', () => { if (previewAudio === audio) previewAudio = null; });
        audio.addEventListener('error', () => { if (previewAudio === audio) previewAudio = null; });
        audio.volume = Math.min(1, Math.max(0, Number(els.soundVolume.value) / 100));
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

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = tool.installed === true;
        input.disabled = !state?.hookAvailable;
        input.title = tool.installed ? '已接入，取消勾选就移除' : '勾选后接入';
        input.addEventListener('change', async () => {
            try {
                await api.invoke('settings-window-action', 'toggle-hook-install', tool.tool);
            } catch (error) {
                console.error('切换工具接入失败:', error);
            }
            refresh();
        });

        row.append(label, input);
        els.hookList.appendChild(row);
    });
}

async function refresh() {
    try {
        render(await api.invoke('settings-window-state'));
    } catch (error) {
        console.error('读取设置失败:', error);
    }
}

async function patch(next) {
    try {
        render(await api.invoke('settings-window-set', next));
    } catch (error) {
        console.error('保存设置失败:', error);
    }
}

function bind() {
    els.scaleOptions.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-scale]');
        if (!button) return;
        patch({ scale: Number(button.dataset.scale) });
    });

    els.petForm.addEventListener('change', () => patch({ petForm: els.petForm.value }));
    els.skin.addEventListener('change', () => patch({ skinId: els.skin.value }));
    els.skinsFolder.addEventListener('click', () => {
        api.invoke('open-skins-folder')
            .then(() => refresh())
            .catch((error) => console.error(error));
    });
    els.skinsRefresh.addEventListener('click', () => refresh());
    els.followSpaces.addEventListener('change', () => patch({ followSpaces: els.followSpaces.checked }));
    els.openAtLogin.addEventListener('change', () => patch({ openAtLogin: els.openAtLogin.checked }));
    els.doNotDisturb.addEventListener('change', () => patch({ doNotDisturb: els.doNotDisturb.checked }));
    els.autoDoNotDisturb.addEventListener('change', () => patch({ autoDoNotDisturb: els.autoDoNotDisturb.checked }));
    els.idleSleep.addEventListener('change', () => patch({ idleSleepMinutes: Number(els.idleSleep.value) }));
    els.workStatus.addEventListener('change', () => patch({ workStatus: els.workStatus.checked }));
    els.workNotify.addEventListener('change', () => patch({ workNotify: els.workNotify.checked }));

    els.reminderEnabled.addEventListener('change', () => {
        const enabled = els.reminderEnabled.checked;
        els.waterInterval.disabled = !enabled;
        els.sitInterval.disabled = !enabled;
        patch({ reminderEnabled: enabled });
    });
    els.waterInterval.addEventListener('change', () => patch({ waterIntervalMinutes: Number(els.waterInterval.value) }));
    els.sitInterval.addEventListener('change', () => patch({ sitIntervalMinutes: Number(els.sitInterval.value) }));

    els.demoButton.addEventListener('click', () => {
        api.invoke('settings-window-action', 'run-work-demo').catch((error) => console.error(error));
    });

    els.soundEnabled.addEventListener('change', () => patch({ soundEnabled: els.soundEnabled.checked }));
    els.soundVolume.addEventListener('input', () => {
        els.soundVolumeValue.textContent = `${els.soundVolume.value}%`;
    });
    els.soundVolume.addEventListener('change', () => {
        patch({ soundVolume: Number(els.soundVolume.value) / 100 });
    });

    els.directModel.addEventListener('change', async () => {
        if (!els.directModel.value) return;
        try {
            await api.invoke('settings-window-action', 'set-direct-model', els.directModel.value);
        } catch (error) {
            console.error('切换模型失败:', error);
        }
        refresh();
    });

    els.clearChat.addEventListener('click', async () => {
        if (!window.confirm('清空当前对话上下文？')) return;
        try {
            await api.invoke('settings-window-action', 'clear-chat');
        } catch (error) {
            console.error(error);
        }
    });

    els.copySetup.addEventListener('click', () => {
        api.invoke('settings-window-action', 'copy-work-status-setup').catch((error) => console.error(error));
    });

    document.querySelectorAll('[data-action]').forEach((button) => {
        button.addEventListener('click', () => {
            api.invoke('settings-window-action', button.dataset.action).catch((error) => console.error(error));
        });
    });

    api.on('settings-changed', () => {
        refresh();
    });
}

buildScaleOptions();
buildPersonaOptions();
buildIdleOptions();
buildReminderOptions();
bind();
refresh();
