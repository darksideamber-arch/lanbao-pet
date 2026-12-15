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
    AUTO_FORM_SWITCH,
    FORM_TRANSFORM_OUT_MS,
    SPRITE_STATES,
    canSwitchFormAutomatically,
    getForm,
    isFormId,
    listFormSpriteFiles,
    nextFormId,
    pickAutoSwitchTarget,
    resolveAutoSwitchDelay
} from './forms.mjs';
import { state } from './state.mjs';
import { pickRandom, showBubble } from './ui.mjs';

let autoSwitchTimer = null;
let transformTimer = null;
// 正在变身（或已经变成）的目标形态，避免换图间隙里重复触发
let targetFormId = null;
const preloadedSprites = [];

function clearAutoSwitchTimer() {
    if (!autoSwitchTimer) return;

    clearTimeout(autoSwitchTimer);
    autoSwitchTimer = null;
}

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
    return new Set(SPRITE_STATES.map((spriteState) => getForm(state.currentForm).sprites[spriteState]));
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

// 把某个形态落到界面上：六张状态图、爱心图标、输入框占位、三个按钮文案
function applyForm(formId) {
    const form = getForm(formId);
    state.currentForm = form.id;
    targetFormId = form.id;
    document.body.dataset.form = form.id;

    SPRITE_STATES.forEach((spriteState) => {
        layers[spriteState].src = form.sprites[spriteState];
    });

    heartIcon.textContent = form.heartIcon;
    input.placeholder = form.inputPlaceholder;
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

function scheduleAutoSwitch(delayMs) {
    clearAutoSwitchTimer();
    autoSwitchTimer = setTimeout(runAutoSwitch, delayMs);
}

function runAutoSwitch() {
    autoSwitchTimer = null;

    const allowed = canSwitchFormAutomatically({
        isSleeping: state.isSleeping,
        isThinking: state.isThinking,
        isInputFocused: document.activeElement === input
    });

    if (!allowed) {
        scheduleAutoSwitch(AUTO_FORM_SWITCH.retryMs);
        return;
    }

    switchForm(pickAutoSwitchTarget(state.currentForm, state.settings.petForm));
}

function scheduleNextAutoStep(formId) {
    clearAutoSwitchTimer();

    if (state.formPinned) return;

    scheduleAutoSwitch(resolveAutoSwitchDelay(formId, state.settings.petForm));
}

/**
 * 切换形态。
 * manual 为 true 表示用户手动点的“变身”，此时选中的形态会被固定，不再自动切走；
 * 变回蓝宝本体后恢复自动切换。
 */
export function switchForm(formId, { manual = false } = {}) {
    const nextForm = getForm(formId);
    const currentId = targetFormId ?? state.currentForm;
    if (nextForm.id === currentId) return false;

    targetFormId = nextForm.id;
    playTransformAnimation(() => applyForm(nextForm.id));

    // 思考中不打断正在输出的回答，只静默换形态
    if (!state.isThinking) {
        showBubble(pickRandom(nextForm.lines.transformIn), 5000);
        state.lastAutoTalkTime = Date.now();
    }

    // 变回「性格」对应的默认形态就恢复自动切换；手动变到别的形态则固定住
    if (nextForm.id === getForm(state.settings.petForm).id) {
        state.formPinned = false;
    } else if (manual) {
        state.formPinned = true;
    }

    scheduleNextAutoStep(nextForm.id);
    return true;
}

// 侧栏“变身”按钮：蓝宝 → 财神爷 → 牛马 → 甄嬛传 → 蓝宝
export function cycleForm() {
    return switchForm(nextFormId(targetFormId ?? state.currentForm), { manual: true });
}

// 设置里改了「性格」：直接把对应形态落到界面上（不播变身动画，也不锁死自动切换）
export function adoptFormSetting(formId) {
    if (!isFormId(formId)) return false;
    applyForm(formId);
    state.formPinned = false;
    scheduleNextAutoStep(formId);
    return true;
}

export function startFormSwitcher() {
    applyForm(state.currentForm);
    setTimeout(preloadFormSprites, PRELOAD_DELAY_MS);
    petStage.addEventListener('animationend', handleTransformInEnd);
    scheduleNextAutoStep(state.currentForm);
}
