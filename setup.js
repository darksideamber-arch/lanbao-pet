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

function show(step) {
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

const TEST_MESSAGES = {
    notConfigured: '还缺字段：地址、Key、模型都填上再测',
    authFailed: 'Key 无效或过期（401）。请检查有没有复制完整，或去平台重新生成',
    timeout: '请求超时。检查地址对不对、网络是否可达',
    network: '连不上。检查地址与网络，确认不是内网地址也能访问'
};

function currentForm() {
    return {
        apiBaseUrl: els.base.value.trim(),
        apiKey: els.key.value.trim(),
        apiModel: els.model.value.trim()
    };
}

async function finish() {
    try {
        await api.invoke('setup-finish');
    } catch (error) {
        console.error('setup-finish 失败:', error);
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
        console.error('保存昵称/性格失败:', error);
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
    state.textContent = tool.installed ? '已接入 ✓' : (tool.exists ? '检测到，未接入' : '未检测到');
    if (tool.installed) state.classList.add('ok');
    if (!tool.exists) state.classList.add('bad');

    const button = document.createElement('button');
    button.className = 't-btn';
    button.textContent = tool.installed ? '已接入' : '接入';
    button.disabled = tool.installed || !tool.exists;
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
            state.textContent = '已接入 ✓';
            state.className = 't-state ok';
            button.textContent = '已接入';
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
        if (button.disabled || button.textContent === '已接入') continue;
        await installTool({ tool }, button, state);
    }
    els.hooksAll.disabled = false;
}

// ---------- 提示音页：列出 7 个场景，点 🔊 试听当前音色（没有就播默认的） ----------
let soundCategories = [];
let soundPicks = {};
let soundVolume = 0.6;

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
    const picked = typeof soundPicks[categoryId] === 'string' ? soundPicks[categoryId] : '';
    const file = picked || category.default;
    const url = soundFileUrl(categoryId, file);
    if (!url) return;
    try {
        const audio = new Audio(url);
        audio.volume = Math.min(1, Math.max(0, Number(soundVolume) || 0.6));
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
        button.textContent = '🔊 试听';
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
        soundPicks = result?.picks && typeof result.picks === 'object' ? result.picks : {};
        const volume = Number(result?.volume);
        if (Number.isFinite(volume)) soundVolume = Math.min(1, Math.max(0, volume));
    } catch (error) {
        console.error('读取提示音目录失败:', error);
        soundCategories = [];
    }
    renderSoundShowcase();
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

    show('welcome');

    els.petName.addEventListener('input', updateHeroTitle);

    document.getElementById('btn-start').addEventListener('click', async () => {
        await saveProfile();
        show('play');
    });
    document.getElementById('btn-play-back').addEventListener('click', () => show('welcome'));
    document.getElementById('btn-play-next').addEventListener('click', () => show('sounds'));
    document.getElementById('btn-sounds-back').addEventListener('click', () => show('play'));
    document.getElementById('btn-sounds-next').addEventListener('click', () => show('settings'));
    document.getElementById('btn-settings-back').addEventListener('click', () => show('sounds'));
    document.getElementById('btn-settings-next').addEventListener('click', () => show('api'));
    document.getElementById('btn-api-back').addEventListener('click', () => show('settings'));

    document.getElementById('btn-test').addEventListener('click', async () => {
        setResult('正在测试…');
        try {
            const result = await api.invoke('setup-test-connection', currentForm());
            if (result.ok) {
                setResult(`连接正常，模型回复：${result.reply}`, true);
            } else {
                setResult(TEST_MESSAGES[result.kind] || result.message || '连接失败', false);
            }
        } catch (error) {
            setResult(`测试失败：${error?.message || String(error)}`, false);
        }
    });

    document.getElementById('btn-api-next').addEventListener('click', async () => {
        try {
            await api.invoke('setup-save-config', currentForm());
        } catch (error) {
            console.error('保存配置失败:', error);
        }
        await loadTools();
        show('hooks');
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
