import {
    ipcRenderer,
} from './dom.mjs';
import {
    handleChatResponseChunk,
    handleChatInputKeydown,
} from './chat-actions.mjs';
import {
    autoTalk,
    checkOfficeTime,
    eatAction,
    goAction,
    handleHeartClick,
    handleInputMouseEnter,
    handleManualSleep,
    handlePetMouseEnter,
    handlePetMouseLeave,
    handleScheduleAlert,
    startFishSystem,
    startSpiritLoop
} from './pet-actions.mjs';
import { blurInitialInput, bindUiShellEvents } from './ui-shell-events.mjs';
import { captureWindowBaseline, showBubble, updateLove, updateSpiritUI } from './ui.mjs';
import { bindWindowDrag } from './window-drag.mjs';

function bindGlobalEvents() {
    document.body.addEventListener('contextmenu', (event) => event.preventDefault());
    document.body.addEventListener('dragstart', (event) => event.preventDefault());
}

function bindElementEvents() {
    bindUiShellEvents({
        onChatInputKeydown: handleChatInputKeydown,
        onInputMouseEnter: handleInputMouseEnter,
        onHeartClick: handleHeartClick,
        onPetMouseEnter: handlePetMouseEnter,
        onPetMouseLeave: handlePetMouseLeave,
        onManualSleep: handleManualSleep,
        onEatAction: eatAction,
        onGoAction: goAction
    });
    bindWindowDrag();
}

function bindIpcEvents() {
    ipcRenderer.on('schedule-alert', handleScheduleAlert);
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
    showBubble('又上班了？老熟人');
}

export function initializeRenderer() {
    bindGlobalEvents();
    bindElementEvents();
    bindIpcEvents();
    captureWindowBaseline();
    startBackgroundLoops();
    initializeStatefulUi();
    startFishSystem();
    blurInitialInput();
}
