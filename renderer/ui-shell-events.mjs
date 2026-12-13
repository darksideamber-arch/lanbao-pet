import {
    bubble,
    bubbleClearButton,
    bubbleCopyButton,
    eatButton,
    formButton,
    goButton,
    heartIcon,
    input,
    inputWrap,
    ipcRenderer,
    petFace,
    sidePanel,
    sleepButton,
    workBadge,
    workBadgeClose,
    workButton
} from './dom.mjs';
import { setBubbleLock, setUiExpanded } from './ui.mjs';

let uiCollapseTimer = null;
let bubbleUnlockTimer = null;
let bubblePressHandler = () => {};

// 窗口平时不可聚焦（免得点蓝宝、拖蓝宝时把编辑器的键盘焦点抢走），要打字时才向主进程要焦点。
// 要到之后窗口会收到 focus 事件，这时再把焦点交还给输入框。
let wantsInputFocus = false;

window.addEventListener('focus', () => {
    if (!wantsInputFocus) return;

    wantsInputFocus = false;
    if (document.activeElement !== input) input.focus();
});

function requestInputFocus() {
    wantsInputFocus = true;
    ipcRenderer.send('focus-input');
}

function releaseInputFocus() {
    wantsInputFocus = false;
    ipcRenderer.send('blur-input');
}

function clearUiCollapseTimer() {
    if (!uiCollapseTimer) return;

    clearTimeout(uiCollapseTimer);
    uiCollapseTimer = null;
}

function expandUi() {
    clearUiCollapseTimer();
    setUiExpanded(true);
}

function collapseUiSoon() {
    clearUiCollapseTimer();
    uiCollapseTimer = setTimeout(() => {
        if (document.activeElement === input) return;

        setUiExpanded(false);
    }, 180);
}

function handleBubbleMouseDown() {
    // 点一下气泡：回复还在逐字上屏的话立刻显示全文
    bubblePressHandler();

    // 也可能是想选字或细看：先别自动收起，3 秒后再恢复计时
    setBubbleLock(true);
    clearTimeout(bubbleUnlockTimer);
    bubbleUnlockTimer = setTimeout(() => setBubbleLock(document.activeElement === input), 3000);
}

export function bindUiShellEvents(handlers) {
    bubblePressHandler = typeof handlers.onBubblePress === 'function' ? handlers.onBubblePress : () => {};

    input.addEventListener('keydown', handlers.onChatInputKeydown);
    input.addEventListener('mousedown', requestInputFocus);
    input.addEventListener('focus', () => {
        setBubbleLock(true);
        expandUi();
    });
    input.addEventListener('blur', () => {
        setBubbleLock(false);
        releaseInputFocus();
        collapseUiSoon();
    });
    input.addEventListener('click', handlers.onInputMouseEnter);

    inputWrap.addEventListener('mouseenter', expandUi);
    inputWrap.addEventListener('mouseleave', collapseUiSoon);
    inputWrap.addEventListener('mouseenter', handlers.onInputMouseEnter);

    bubble.addEventListener('mousedown', handleBubbleMouseDown);
    if (bubbleCopyButton) {
        bubbleCopyButton.addEventListener('mousedown', (event) => event.stopPropagation());
        bubbleCopyButton.addEventListener('click', (event) => {
            event.stopPropagation();
            handlers.onCopyReply?.();
        });
    }
    if (bubbleClearButton) {
        bubbleClearButton.addEventListener('mousedown', (event) => event.stopPropagation());
        bubbleClearButton.addEventListener('click', (event) => {
            event.stopPropagation();
            handlers.onClearChat?.();
        });
    }

    heartIcon.addEventListener('click', handlers.onHeartClick);

    petFace.addEventListener('mouseenter', handlers.onPetMouseEnter);
    petFace.addEventListener('mouseleave', handlers.onPetMouseLeave);
    petFace.addEventListener('mouseenter', expandUi);
    petFace.addEventListener('mouseleave', collapseUiSoon);

    sidePanel.addEventListener('mouseenter', expandUi);
    sidePanel.addEventListener('mouseleave', collapseUiSoon);

    sleepButton.addEventListener('click', handlers.onManualSleep);
    eatButton.addEventListener('click', handlers.onEatAction);
    goButton.addEventListener('click', handlers.onGoAction);
    formButton.addEventListener('click', handlers.onCycleForm);
    workButton.addEventListener('click', handlers.onWorkButtonClick);
    workButton.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        handlers.onToggleWorkDisplay();
    });
    if (workBadgeClose) {
        workBadgeClose.addEventListener('click', (event) => {
            event.stopPropagation();
            handlers.onHideWorkDisplay();
        });
    }
    if (workBadge) {
        workBadge.addEventListener('click', (event) => {
            if (event.target.closest('#work-badge-close')) return;
            handlers.onWorkBadgeClick?.();
        });
    }
}

export function blurInitialInput() {
    if (document.activeElement === input) {
        input.blur();
    }
}
