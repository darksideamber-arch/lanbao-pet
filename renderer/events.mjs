import { ipcRenderer } from './dom.mjs';
import {
    clearChatHistory,
    copyLastReply,
    handleChatResponseChunk,
    handleChatInputKeydown,
    skipTypewriter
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
    handlePetTap,
    startFishSystem,
    startSpiritLoop
} from './pet-actions.mjs';
import { applyPresence } from './presence.mjs';
import { cycleForm, startFormSwitcher } from './form-switcher.mjs';
import { startIdleMotion } from './motion.mjs';
import { applySettings } from './settings.mjs';
import { getActiveForm } from './state.mjs';
import { blurInitialInput, bindUiShellEvents } from './ui-shell-events.mjs';
import { captureWindowBaseline, showBubble, updateLove, updateSpiritUI } from './ui.mjs';
import { bindWindowDrag, handleDragMotion } from './window-drag.mjs';
import {
    applyWorkAnnouncement,
    applyWorkStatus,
    handleWorkBadgeClick,
    handleWorkButtonClick,
    hideWorkDisplay,
    initWorkDisplayButton,
    notePresenceForWork,
    toggleWorkDisplay
} from './work-status.mjs';

// 右键菜单里的操作（菜单本身由主进程画，见 menus.js）
const CONTEXT_ACTION_CYCLE_FORM = 'cycle-form';
const CONTEXT_ACTION_CLEAR_CHAT = 'clear-chat';

function bindGlobalEvents() {
    document.body.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        ipcRenderer.send('open-context-menu');
    });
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
        onGoAction: goAction,
        onCycleForm: cycleForm,
        onWorkButtonClick: handleWorkButtonClick,
        onToggleWorkDisplay: toggleWorkDisplay,
        onHideWorkDisplay: hideWorkDisplay,
        onWorkBadgeClick: handleWorkBadgeClick,
        onCopyReply: copyLastReply,
        onClearChat: clearChatHistory,
        onBubblePress: skipTypewriter
    });
    bindWindowDrag({ onPetTap: handlePetTap });
}

// 主进程 → 渲染层
function bindIpcEvents() {
    ipcRenderer.on('chat-response-chunk', handleChatResponseChunk);
    ipcRenderer.on('presence-changed', (presence) => {
        applyPresence(presence);
        // 人回来了，而且不在的时候攒下了要播报的事：接着补报（见 work-status.mjs）
        notePresenceForWork(presence);
    });
    ipcRenderer.on('drag-motion', handleDragMotion);
    ipcRenderer.on('settings-changed', applySettings);
    ipcRenderer.on('work-status', applyWorkStatus);
    ipcRenderer.on('work-announcement', applyWorkAnnouncement);
    ipcRenderer.on('context-action', ({ action } = {}) => {
        if (action === CONTEXT_ACTION_CYCLE_FORM) cycleForm();
        else if (action === CONTEXT_ACTION_CLEAR_CHAT) clearChatHistory();
    });
}

async function loadInitialState() {
    try {
        applySettings(await ipcRenderer.invoke('get-settings'));
    } catch (error) {
        console.error('读取设置失败:', error);
    }

    // 页面重新加载时蓝宝可能已经在替别的工具监工了，把当前的状态要回来接着显示
    try {
        applyWorkStatus(await ipcRenderer.invoke('get-work-status'));
    } catch (error) {
        console.error('读取干活状态失败:', error);
    }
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
    showBubble(getActiveForm().lines.hello);
}

export function initializeRenderer() {
    bindGlobalEvents();
    bindElementEvents();
    initWorkDisplayButton();
    bindIpcEvents();
    loadInitialState();
    captureWindowBaseline();
    startFormSwitcher();
    startIdleMotion();
    startBackgroundLoops();
    initializeStatefulUi();
    startFishSystem();
    blurInitialInput();
}
