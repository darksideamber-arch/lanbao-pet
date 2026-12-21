import {
    eatButton,
    heartIcon,
    input,
    layers,
    sleepButton
} from './dom.mjs';
import {
    SPRITE_STATES,
    getForm, appearanceId, spritesFor, nextPetPose,
    isFormId,
    listFormSpriteFiles,
} from './forms.mjs';
import { getActiveForm, state } from './state.mjs';
const preloadedSprites = [];

function setButtonLabel(button, label) {
    button.textContent = label.icon;
    button.title = label.title;
}

// 其他形态的图不急着加载：启动 10 秒后再趁浏览器空闲逐张预载，免得一启动就把全部图都解码。
// 切换外观时如果还没载完，也只是先闪一下空白，不影响功能。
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
    state.lastPetPose = null;
    const hasCoffee = nextPetPose(sprites, 'serve') === 'coffee';
    heartIcon.title = hasCoffee ? '摸摸蓝宝 · 再点试试喝咖啡' : '摸摸蓝宝';
    heartIcon.setAttribute('aria-label', heartIcon.title);
    for (const key of SPRITE_STATES) {
        if (layers[key].getAttribute('src') !== sprites[key]) layers[key].src = sprites[key];
    }
}

function applyForm(formId) {
    const form = getForm(formId);
    state.currentForm = form.id;

    refreshAppearance();

    heartIcon.textContent = form.heartIcon;
    input.placeholder = state.settings.temporaryChat ? '不保存记录' : getActiveForm().inputPlaceholder;
    setButtonLabel(sleepButton, form.buttons.sleep);
    setButtonLabel(eatButton, form.buttons.eat);
}

export function adoptFormSetting(formId) {
    if (!isFormId(formId)) return false;
    applyForm(formId);
    return true;
}

export function startFormSwitcher() {
    applyForm(state.currentForm);
    setTimeout(preloadFormSprites, PRELOAD_DELAY_MS);
}
