import {
    eatButton,
    goButton,
    heartIcon,
    input,
    inputWrap,
    petFace,
    sidePanel,
    sleepButton
} from './dom.mjs';
import { setBubbleLock, setUiExpanded } from './ui.mjs';

let uiCollapseTimer = null;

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

export function bindUiShellEvents(handlers) {
    input.addEventListener('keydown', handlers.onChatInputKeydown);
    input.addEventListener('focus', () => {
        setBubbleLock(true);
        expandUi();
    });
    input.addEventListener('blur', () => {
        setBubbleLock(false);
        collapseUiSoon();
    });
    input.addEventListener('click', handlers.onInputMouseEnter);

    inputWrap.addEventListener('mouseenter', expandUi);
    inputWrap.addEventListener('mouseleave', collapseUiSoon);
    inputWrap.addEventListener('mouseenter', handlers.onInputMouseEnter);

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
}

export function blurInitialInput() {
    if (document.activeElement === input) {
        input.blur();
    }
}
