// 桌宠向导：起名选性格 → 怎么玩 → 提示音 → 设置窗口 → 填接口 → AI 联动。
// 通过 preload 暴露的 electronAPI.invoke 与主进程通信，不直接碰 Node。
'use strict';

const api = window.electronAPI;

const els = {
    welcome: document.getElementById('step-welcome'),
    play: document.getElementById('step-play'),
    sounds: document.getElementById('step-sounds'),
    soundShowcase: document.getElementById('sound-showcase'),
    settings: document.getElementById('step-settings'),
    apiStep: document.getElementById('step-api'),
    hooks: document.getElementById('step-hooks'),
    base: document.getElementById('api-base'),
    key: document.getElementById('api-key'),
    model: document.getElementById('api-model'),
    testResult: document.getElementById('test-result'),
    toolList: document.getElementById('tool-list'),
    hooksAll: document.getElementById('btn-hooks-all'),
    petName: document.getElementById('pet-name'),
    personaList: document.getElementById('persona-list'),
    heroTitle: document.getElementById('hero-title'),
    heroPet: document.querySelector('.hero-pet')
};

// 四种性格 = 四套形态，和主进程 personas.js / 渲染层 forms.mjs 一一对应
const PERSONAS = [
    { id: 'lanbao', name: '蓝宝猫喵', desc: '呆萌温柔的治愈系猫管家：软乎乎的，陪你摸鱼', emoji: '🐱' },
    { id: 'caishen', name: '财神爷', desc: '喜庆招财，护短', emoji: '🧧' },
    { id: 'niuma', name: '牛马', desc: '唯唯诺诺的受气包，好好好', emoji: '🐴' },
    { id: 'zhenhuan', name: '甄嬛传', desc: '宫廷娘娘，半文半白', emoji: '👑' }
];

let selectedForm = 'lanbao';

// 顶部那只蓝宝跟着选的性格换图（和桌宠本体同一套精灵图）
const PERSONA_SPRITES = {
    lanbao: 'assets/sprites/pet_idle.webp',
    caishen: 'assets/sprites/pet_caishen.webp',
    niuma: 'assets/sprites/horse_idle.webp',
    zhenhuan: 'assets/sprites/pet_zhenhuan.webp'
};

function updateHeroPet() {
    if (!els.heroPet) return;
    els.heroPet.src = PERSONA_SPRITES[selectedForm] || PERSONA_SPRITES.lanbao;
    const persona = PERSONAS.find((item) => item.id === selectedForm);
    if (persona) els.heroPet.alt = persona.name;
}

let firstRun = false;
let changingStep = false;

async function show(step) {
    if (changingStep) return;
    changingStep = true;
    try {
        if (firstRun) await api.invoke('setup-step', step);
        renderStep(step);
    } catch {
        alert('未能保存向导进度，请重试。');
    } finally {
        changingStep = false;
    }
}

function renderStep(step) {
    els.welcome.hidden = step !== 'welcome';
    els.play.hidden = step !== 'play';
    els.sounds.hidden = step !== 'sounds';
    els.settings.hidden = step !== 'settings';
    els.apiStep.hidden = step !== 'api';
    els.hooks.hidden = step !== 'hooks';
    // 除了第一步，不显示上面那块大图 hero：给内容腾出高度，也不用滚
    document.documentElement.dataset.step = step;
    window.scrollTo(0, 0);
}

function setResult(text, ok) {
    els.testResult.textContent = text;
    els.testResult.className = ok === true ? 'result ok' : (ok === false ? 'result bad' : 'result');
}

function currentForm() {
    return {
        apiBaseUrl: els.base.value.trim(),
        apiKey: els.key.value.trim(),
        apiModel: els.model.value.trim()
    };
}

async function finish() {
    if (changingStep || document.documentElement.dataset.step !== 'hooks') return;
    changingStep = true;
    const button = document.getElementById('btn-finish');
    button.disabled = true;
    try {
        await api.invoke('setup-finish');
    } catch (error) {
        button.disabled = false;
        changingStep = false;
        alert('未能保存向导进度，请重试。');
        return;
    }
    window.close();
}

function updateHeroTitle() {
    const name = els.petName.value.trim() || '蓝宝';
    els.heroTitle.textContent = `欢迎${name}到家`;
}

function renderPersonas() {
    els.personaList.textContent = '';
    for (const persona of PERSONAS) {
        const card = document.createElement('div');
        card.className = 'persona-card';
        card.dataset.form = persona.id;
        if (persona.id === selectedForm) card.classList.add('selected');

        const emoji = document.createElement('div');
        emoji.className = 'p-emoji';
        emoji.textContent = persona.emoji;

        const name = document.createElement('div');
        name.className = 'p-name';
        name.textContent = persona.name;

        const desc = document.createElement('div');
        desc.className = 'p-desc';
        desc.textContent = persona.desc;

        card.append(emoji, name, desc);
        card.addEventListener('click', () => {
            selectedForm = persona.id;
            [...els.personaList.children].forEach((child) => {
                child.classList.toggle('selected', child === card);
            });
            updateHeroPet();
        });
        els.personaList.appendChild(card);
    }

    updateHeroPet();
}

async function saveProfile() {
    try {
        await api.invoke('setup-save-profile', {
            petName: els.petName.value.trim(),
            petForm: selectedForm
        });
    } catch (error) {
        alert('昵称与性格保存失败，请检查文件权限后重试。');
        return false;
    }
}

async function loadTools() {
    let tools = [];
    try {
        tools = await api.invoke('setup-detect-tools');
    } catch (error) {
        console.error('检测工具失败:', error);
    }

    els.toolList.textContent = '';
    for (const tool of tools || []) {
        els.toolList.appendChild(renderToolRow(tool));
    }
}

function renderToolRow(tool) {
    const row = document.createElement('li');
    row.className = 'tool-row';
    row.dataset.tool = tool.tool;

    const name = document.createElement('span');
    name.className = 't-name';
    name.textContent = tool.label;

    const state = document.createElement('span');
    state.className = 't-state';
    state.textContent = tool.installed ? '配置已保存' : (tool.exists ? '检测到，未接入' : '未检测到');
    if (tool.error) { state.textContent = tool.error; state.classList.add('bad'); }
    else if (tool.installed) state.classList.add('ok');
    if (!tool.exists) state.classList.add('bad');

    const button = document.createElement('button');
    button.className = 't-btn';
    button.textContent = tool.installed ? '已配置' : '接入';
    if (tool.error && tool.installed) button.textContent = '重新接入';
    button.disabled = (tool.installed && !tool.error) || !tool.exists || (Boolean(tool.error) && !tool.installed);
    button.addEventListener('click', () => installTool(tool, button, state));

    row.append(name, state, button);
    return row;
}

async function installTool(tool, button, state) {
    button.disabled = true;
    button.textContent = '接入中…';
    try {
        const result = await api.invoke('setup-install-tool', tool.tool);
        if (result.ok) {
            state.textContent = '配置已保存';
            state.className = 't-state ok';
            button.textContent = '已配置';
        } else {
            state.textContent = `失败：${result.error || '未知错误'}`;
            state.className = 't-state bad';
            button.textContent = '重试';
            button.disabled = false;
        }
    } catch (error) {
        state.textContent = `失败：${error?.message || String(error)}`;
        state.className = 't-state bad';
        button.textContent = '重试';
        button.disabled = false;
    }
}

async function installAll() {
    const rows = [...els.toolList.querySelectorAll('.tool-row')];
    els.hooksAll.disabled = true;
    for (const row of rows) {
        const tool = row.dataset.tool;
        const button = row.querySelector('.t-btn');
        const state = row.querySelector('.t-state');
        if (button.disabled || button.textContent === '已配置') continue;
        await installTool({ tool }, button, state);
    }
    els.hooksAll.disabled = false;
}

// ---------- 提示音页：列出 7 个场景，点 🔊 试听当前音色（没有就播默认的） ----------
let soundCategories = [];
let soundPicks = {};
let soundVolume = 0.6;
let previewAudio = null;
let previewCategory = '';

function updateSoundPreview({ soundEnabled, soundVolume: value, soundPicks: picks }) {
    soundPicks = picks && typeof picks === 'object' ? picks : {};
    const volume = Number(value);
    soundVolume = soundEnabled === false ? 0 : Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.6;
    if (previewAudio) {
        previewAudio.volume = soundVolume;
        if (!soundVolume || soundPicks[previewCategory] === '') previewAudio.pause();
    }
    renderSoundShowcase();
}

api.on('settings-changed', updateSoundPreview);

function soundFileUrl(categoryId, file) {
    const raw = String(file || '');
    if (!raw) return '';
    // 有的类别借别的类别的音效，file 里会带目录：reply/xxx.mp3
    if (raw.includes('/')) return `assets/sounds/${raw.split('/').map(encodeURIComponent).join('/')}`;
    return `assets/sounds/${encodeURIComponent(categoryId)}/${encodeURIComponent(raw)}`;
}

function playSoundPreview(categoryId) {
    const category = soundCategories.find((item) => item.id === categoryId);
    if (!category) return;
    if (!soundVolume) return;
    const file = soundPicks[categoryId] ?? category.default;
    const url = soundFileUrl(categoryId, file);
    if (!url) return;
    try {
        previewAudio?.pause();
        const audio = new Audio(url);
        previewAudio = audio;
        previewCategory = categoryId;
        audio.volume = soundVolume;
        const played = audio.play();
        if (played && typeof played.catch === 'function') played.catch(() => {});
    } catch (error) {
        console.error('试听提示音失败:', error);
    }
}

function renderSoundShowcase() {
    els.soundShowcase.textContent = '';
    for (const category of soundCategories) {
        const row = document.createElement('li');
        row.className = 'sound-row';
        row.dataset.sound = category.id;

        const label = document.createElement('span');
        label.className = 'snd-label';
        label.textContent = category.label;

        const hint = document.createElement('span');
        hint.className = 'snd-hint';
        hint.textContent = category.hint || '';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'snd-play';
        button.disabled = !soundVolume || soundPicks[category.id] === '';
        button.textContent = button.disabled ? '已静音' : '🔊 试听';
        button.setAttribute('aria-label', `试听「${category.label}」`);
        button.addEventListener('click', () => playSoundPreview(category.id));

        row.append(label, hint, button);
        els.soundShowcase.appendChild(row);
    }
}

async function loadSoundShowcase() {
    try {
        const result = await api.invoke('setup-get-sounds');
        soundCategories = Array.isArray(result?.categories) ? result.categories : [];
        updateSoundPreview({ soundEnabled: result?.enabled, soundVolume: result?.volume, soundPicks: result?.picks });
    } catch (error) {
        console.error('读取提示音目录失败:', error);
        soundCategories = [];
        renderSoundShowcase();
    }
}

async function init() {
    let state = {};
    try {
        state = await api.invoke('setup-get-state');
    } catch (error) {
        console.error('读取配置状态失败:', error);
    }

    if (state.baseUrl) els.base.value = state.baseUrl;
    if (state.model) els.model.value = state.model;
    if (state.hasKey) {
        els.key.placeholder = `已保存（${state.keyHint}），留空则不修改`;
    }

    // 昵称与性格：老用户重开向导时带上已有值，避免覆盖
    if (state.petName) els.petName.value = state.petName;
    if (PERSONAS.some((persona) => persona.id === state.petForm)) selectedForm = state.petForm;
    updateHeroTitle();
    renderPersonas();
    await loadSoundShowcase();

    firstRun = !state.setupCompleted;
    const step = firstRun && state.setupStep ? state.setupStep : 'welcome';
    if (step === 'hooks') await loadTools();
    renderStep(step);

    els.petName.addEventListener('input', updateHeroTitle);

    document.getElementById('btn-start').addEventListener('click', async () => {
        if (await saveProfile() === false) return;
        show('play');
    });
    document.getElementById('btn-play-back').addEventListener('click', () => show('welcome'));
    document.getElementById('btn-play-next').addEventListener('click', () => show('sounds'));
    document.getElementById('btn-sounds-back').addEventListener('click', () => show('play'));
    document.getElementById('btn-sounds-next').addEventListener('click', () => show('settings'));
    document.getElementById('btn-settings-back').addEventListener('click', () => show('sounds'));
    document.getElementById('btn-settings-next').addEventListener('click', () => show('api'));
    document.getElementById('btn-api-back').addEventListener('click', () => show('settings'));

    const test = document.getElementById('btn-test');
    const next = document.getElementById('btn-api-next');
    const fields = [els.base, els.key, els.model];
    let initial = JSON.stringify(currentForm());
    let verified = state.configured && state.directMode ? initial : null;
    function lock(locked) {
        for (const control of [test, next, ...fields, document.getElementById('btn-api-back')]) control.disabled = locked;
    }
    fields.forEach(field => field.addEventListener('input', () => {
        verified = null;
        setResult('配置已更改，请重新测试连接。');
    }));
    test.addEventListener('click', async () => {
        lock(true);
        verified = null;
        setResult('正在测试…');
        const values = currentForm();
        try {
            const result = await api.invoke('setup-test-connection', values);
            if (result.ok) {
                verified = JSON.stringify(values);
                setResult('连接正常，模型回复：' + result.reply, true);
            } else setResult(result.message || '连接失败', false);
        } catch { setResult('测试失败，请重试。', false); }
        finally { lock(false); }
    });
    next.addEventListener('click', async () => {
        const values = currentForm();
        const filled = Object.values(values).some(Boolean);
        if (filled && verified !== JSON.stringify(values)) {
            setResult('请先点「测试连接」，连接成功后再继续。', false);
            return;
        }
        lock(true);
        try {
            if (!filled || JSON.stringify(values) !== initial || !state.configured || verified !== initial) {
                const result = await api.invoke('setup-save-config', values);
                if (!result.ok) { setResult(result.message || '保存失败，请重试。', false); return; }
                initial = JSON.stringify(values);
            }
            await loadTools();
            await show('hooks');
        } catch { setResult('未能保存配置，请检查文件权限后重试。', false); }
        finally { lock(false); }
    });

    document.getElementById('btn-hooks-back').addEventListener('click', () => show('api'));
    document.getElementById('btn-finish').addEventListener('click', finish);
    document.getElementById('btn-guide').addEventListener('click', async () => {
        try {
            await api.invoke('setup-open-guide');
        } catch (error) {
            console.error('打开指南失败:', error);
        }
    });
    els.hooksAll.addEventListener('click', installAll);
}

init();
