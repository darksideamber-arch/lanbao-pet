import {
    eatButton,
    formButton,
    heartIcon,
    input,
    layers,
    petStage,
    sleepButton
} from './dom.mjs';
import {
    FORM_TRANSFORM_OUT_MS,
    SPRITE_STATES,
    getForm, appearanceId, spritesFor,
    isFormId,
    listFormSpriteFiles,
    nextFormId
} from './forms.mjs';
import { state } from './state.mjs';
import { pickRandom, showBubble } from './ui.mjs';

let transformTimer = null;
// 正在变身（或已经变成）的目标形态，避免换图间隙里重复触发
let targetFormId = null;
const preloadedSprites = [];

function setButtonLabel(button, label) {
    button.textContent = label.icon;
    button.title = label.title;
}

// 其他形态的图不急着加载：启动 10 秒后再趁浏览器空闲逐张预载，免得一启动就把全部图都解码。
// 变身时如果还没载完，也只是先闪一下空白，不影响功能。
const PRELOAD_DELAY_MS = 10000;

function scheduleWhenIdle(task) {
    if ('requestIdleCallback' in window) {
        window.requestIdleCallback(task, { timeout: 4000 });
    } else {
        setTimeout(task, 800);
    }
}

function currentFormSpriteFiles() {
    return new Set(Object.values(spritesFor(state.currentForm, state.settings)));
}

function preloadFormSprites() {
    const activeFiles = currentFormSpriteFiles();
    const pending = listFormSpriteFiles().filter((file) => !activeFiles.has(file));

    const loadNext = () => {
        const file = pending.shift();
        if (!file) return;

        const image = new Image();
        image.onload = image.onerror = () => scheduleWhenIdle(loadNext);
        image.src = file;
        preloadedSprites.push(image);
    };

    scheduleWhenIdle(loadNext);
}

export function refreshAppearance() {
    document.body.dataset.form = appearanceId(state.currentForm, state.settings);
    const sprites = spritesFor(state.currentForm, state.settings);
    for (const key of SPRITE_STATES) {
        if (layers[key].getAttribute('src') !== sprites[key]) layers[key].src = sprites[key];
    }
}

function applyForm(formId) {
    const form = getForm(formId);
    state.currentForm = form.id;
    targetFormId = form.id;

    refreshAppearance();

    heartIcon.textContent = form.heartIcon;
    input.placeholder = state.settings.temporaryChat ? '不保存记录' : form.inputPlaceholder;
    setButtonLabel(sleepButton, form.buttons.sleep);
    setButtonLabel(eatButton, form.buttons.eat);
    formButton.title = `变身：现在是${form.name}`;
}

function handleTransformInEnd(event) {
    if (event.target !== petStage || event.animationName !== 'form-transform-in') return;

    petStage.classList.remove('form-transform-in');
    state.isTransforming = false;
}

// 变身动效：先缩小淡出，到最低点时换图，再弹回来
function playTransformAnimation(onSwapped) {
    if (transformTimer) {
        clearTimeout(transformTimer);
        transformTimer = null;
    }

    // 变身期间不做待机小动作（两段动画会抢同一个位置）
    state.isTransforming = true;

    petStage.classList.remove('form-transform-in', 'form-transform-out');
    void petStage.offsetWidth;
    petStage.classList.add('form-transform-out');

    transformTimer = setTimeout(() => {
        transformTimer = null;
        onSwapped();

        petStage.classList.remove('form-transform-out');
        void petStage.offsetWidth;
        petStage.classList.add('form-transform-in');

        // 系统开了“减弱动态效果”时动画不会播，animationend 也就不会来，用定时器兜底复位
        setTimeout(() => {
            state.isTransforming = false;
        }, 600);
    }, FORM_TRANSFORM_OUT_MS);
}

/**
 * 切换形态 —— 只有手动点「变身」按钮 / 右键「变身一次」才会走到这里。
 * 不做任何自动换形态：向导 / 设置里选的「性格」就是它一直保持的样子。
 */
export function switchForm(formId) {
    const nextForm = getForm(formId);
    const currentId = targetFormId ?? state.currentForm;
    if (nextForm.id === currentId) return false;

    targetFormId = nextForm.id;
    playTransformAnimation(() => applyForm(nextForm.id));

    // 思考中不打断正在输出的回答，只静默换形态
    if (!state.isThinking && !(['chat', 'care'].includes(state.bubbleSource) && document.getElementById('chat-bubble-container').offsetHeight)) {
        showBubble(pickRandom(nextForm.lines.transformIn), 5000);
    }

    return true;
}

// 侧栏“变身”按钮：蓝宝 → 财神爷 → 牛马 → 甄嬛传 → 蓝宝
export function cycleForm() {
    return switchForm(nextFormId(targetFormId ?? state.currentForm));
}

// 设置里改了「性格」：直接把对应形态落到界面上（不播变身动画）
export function adoptFormSetting(formId) {
    if (!isFormId(formId)) return false;
    clearTimeout(transformTimer);
    transformTimer = null;
    petStage.classList.remove('form-transform-in', 'form-transform-out');
    state.isTransforming = false;
    applyForm(formId);
    return true;
}

export function startFormSwitcher() {
    applyForm(state.currentForm);
    setTimeout(preloadFormSprites, PRELOAD_DELAY_MS);
    petStage.addEventListener('animationend', handleTransformInEnd);
}
