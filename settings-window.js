// 蓝宝设置窗口：把原来藏在右键菜单里的设置收集到一页。
'use strict';

const api = window.electronAPI;

const els = {
    version: document.getElementById('version'),
    scaleOptions: document.getElementById('scale-options'),
    followSpaces: document.getElementById('chk-followSpaces'),
    openAtLogin: document.getElementById('chk-openAtLogin'),
    doNotDisturb: document.getElementById('chk-doNotDisturb'),
    autoDoNotDisturb: document.getElementById('chk-autoDoNotDisturb'),
    autoDndNote: document.getElementById('auto-dnd-note'),
    idleSleep: document.getElementById('sel-idleSleep'),
    workStatus: document.getElementById('chk-workStatus'),
    workNotify: document.getElementById('chk-workNotify'),
    demoButton: document.getElementById('btn-demo')
};

const SCALE_OPTIONS = [0.75, 1, 1.25, 1.5];
const IDLE_OPTIONS = [3, 5, 10, 0];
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

function buildIdleOptions() {
    els.idleSleep.textContent = '';
    IDLE_OPTIONS.forEach((minutes) => {
        const option = document.createElement('option');
        option.value = String(minutes);
        option.textContent = minutes === 0 ? '从不' : `${minutes} 分钟`;
        els.idleSleep.appendChild(option);
    });
}

function render(state) {
    const settings = state?.settings || {};

    document.getElementById('version').textContent = state?.version ? `v${state.version}` : '';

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

    els.openAtLogin.disabled = !state?.packaged;

    const reasons = state?.autoDnd?.reasons || [];
    if (state?.autoDnd?.active) {
        els.autoDndNote.hidden = false;
        els.autoDndNote.textContent = `自动勿扰生效中（${reasons.map((reason) => REASON_LABELS[reason] || reason).join('、') || '自动'}）`;
    } else {
        els.autoDndNote.hidden = true;
    }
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

    els.followSpaces.addEventListener('change', () => patch({ followSpaces: els.followSpaces.checked }));
    els.openAtLogin.addEventListener('change', () => patch({ openAtLogin: els.openAtLogin.checked }));
    els.doNotDisturb.addEventListener('change', () => patch({ doNotDisturb: els.doNotDisturb.checked }));
    els.autoDoNotDisturb.addEventListener('change', () => patch({ autoDoNotDisturb: els.autoDoNotDisturb.checked }));
    els.idleSleep.addEventListener('change', () => patch({ idleSleepMinutes: Number(els.idleSleep.value) }));
    els.workStatus.addEventListener('change', () => patch({ workStatus: els.workStatus.checked }));
    els.workNotify.addEventListener('change', () => patch({ workNotify: els.workNotify.checked }));

    els.demoButton.addEventListener('click', () => {
        api.invoke('settings-window-action', 'run-work-demo').catch((error) => console.error(error));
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
buildIdleOptions();
bind();
refresh();
