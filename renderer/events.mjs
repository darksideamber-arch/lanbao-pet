import {
    eatButton,
    goButton,
    heartIcon,
    input,
    inputWrap,
    ipcRenderer,
    petFace,
    petStage,
    sidePanel,
    sleepButton
} from './dom.mjs';
import { state } from './state.mjs';
import {
    autoTalk,
    checkOfficeTime,
    eatAction,
    handleChatResponseChunk,
    handleDailyBriefStatus,
    handleChatInputKeydown,
    handleHeartClick,
    handleInputMouseEnter,
    handleManualSleep,
    handleOpenClawStatus,
    handlePetMouseEnter,
    handlePetMouseLeave,
    handleScheduleAlert,
    goAction,
    startFishSystem,
    startSpiritLoop
} from './actions.mjs';
import { captureWindowBaseline, setBubbleLock, setUiExpanded, showBubble, updateLove, updateSpiritUI } from './ui.mjs';

let uiCollapseTimer = null;
let windowDragState = null;
let dragAnimationFrame = null;

function bindGlobalEvents() {
    document.body.addEventListener('contextmenu', (event) => event.preventDefault());
    document.body.addEventListener('dragstart', (event) => event.preventDefault());
}

function flushWindowDrag() {
    dragAnimationFrame = null;

    if (!windowDragState) return;

    ipcRenderer.send('drag-window', {
        x: windowDragState.nextWindowX,
        y: windowDragState.nextWindowY
    });
}

function scheduleWindowDrag() {
    if (dragAnimationFrame !== null) return;

    dragAnimationFrame = window.requestAnimationFrame(flushWindowDrag);
}

function stopWindowDrag() {
    if (!windowDragState) return;

    windowDragState = null;
    document.body.classList.remove('dragging-window');
    window.removeEventListener('mousemove', handleWindowDrag);
    window.removeEventListener('mouseup', stopWindowDrag);
    window.removeEventListener('blur', stopWindowDrag);
}

function handleWindowDrag(event) {
    if (!windowDragState) return;

    windowDragState.nextWindowX =
        windowDragState.windowStartX + (event.screenX - windowDragState.pointerStartX);
    windowDragState.nextWindowY =
        windowDragState.windowStartY + (event.screenY - windowDragState.pointerStartY);

    scheduleWindowDrag();
}

function startWindowDrag(event) {
    if (event.button !== 0) return;
    if (event.target instanceof HTMLTextAreaElement) return;

    windowDragState = {
        pointerStartX: event.screenX,
        pointerStartY: event.screenY,
        windowStartX: window.screenX,
        windowStartY: window.screenY,
        nextWindowX: window.screenX,
        nextWindowY: window.screenY
    };

    document.body.classList.add('dragging-window');
    window.addEventListener('mousemove', handleWindowDrag);
    window.addEventListener('mouseup', stopWindowDrag);
    window.addEventListener('blur', stopWindowDrag);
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

function bindElementEvents() {
    input.addEventListener('keydown', handleChatInputKeydown);
    input.addEventListener('focus', () => {
        setBubbleLock(true);
        expandUi();
    });
    input.addEventListener('blur', () => {
        setBubbleLock(false);
        collapseUiSoon();
    });
    input.addEventListener('click', handleInputMouseEnter);
    inputWrap.addEventListener('mouseenter', expandUi);
    inputWrap.addEventListener('mouseleave', collapseUiSoon);
    inputWrap.addEventListener('mouseenter', handleInputMouseEnter);
    heartIcon.addEventListener('click', handleHeartClick);
    petFace.addEventListener('mouseenter', handlePetMouseEnter);
    petFace.addEventListener('mouseleave', handlePetMouseLeave);
    petFace.addEventListener('mouseenter', expandUi);
    petFace.addEventListener('mouseleave', collapseUiSoon);
    petStage.addEventListener('mousedown', startWindowDrag);
    sidePanel.addEventListener('mouseenter', expandUi);
    sidePanel.addEventListener('mouseleave', collapseUiSoon);
    sleepButton.addEventListener('click', handleManualSleep);
    eatButton.addEventListener('click', eatAction);
    goButton.addEventListener('click', goAction);
}

function bindIpcEvents() {
    ipcRenderer.on('schedule-alert', handleScheduleAlert);
    ipcRenderer.on('daily-brief-status', handleDailyBriefStatus);
    ipcRenderer.on('openclaw-status', handleOpenClawStatus);
    ipcRenderer.on('chat-response-chunk', handleChatResponseChunk);
}

function startBackgroundLoops() {
    startSpiritLoop();
    setInterval(checkOfficeTime, 30000);
    setInterval(autoTalk, 15000);
}

function initializeStatefulUi() {
    updateLove(0);
    updateSpiritUI();
    checkOfficeTime();

    if (state.behaviorMemory.chatCount > 20) {
        showBubble('又来上班了？老熟人。');
    }
}

export function initializeRenderer() {
    bindGlobalEvents();
    bindElementEvents();
    bindIpcEvents();
    captureWindowBaseline();
    startBackgroundLoops();
    initializeStatefulUi();
    startFishSystem();

    if (document.activeElement === input) {
        input.blur();
    }
}
