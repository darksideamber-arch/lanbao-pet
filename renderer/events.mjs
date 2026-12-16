import { ipcRenderer, petStage } from './dom.mjs';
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
    handleHeartClick,
    handleInputMouseEnter,
    handleManualSleep,
    handlePetMouseEnter,
    handlePetMouseLeave,
    handlePetTap,
    handlePetReminder,
    startFishSystem,
    startSpiritLoop
} from './pet-actions.mjs';
import { applyPresence } from './presence.mjs';
import { adoptFormSetting, cycleForm, startFormSwitcher } from './form-switcher.mjs';
import { startIdleMotion } from './motion.mjs';
import { applySettings } from './settings.mjs';
import { getActiveForm, personalize, state } from './state.mjs';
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
        onCycleForm: cycleForm,
        onWorkButtonClick: handleWorkButtonClick,
        onToggleWorkDisplay: toggleWorkDisplay,
        onHideWorkDisplay: hideWorkDisplay,
        onWorkBadgeClick: handleWorkBadgeClick,
        onCopyReply: copyLastReply,
        onClearChat: clearChatHistory,
        onBubblePress: skipTypewriter
    });
    bindWindowDrag({
        onPetTap: () => {
            // 待命模式下点一下小头像 = 回到正常模式
            if (state.standby) {
                ipcRenderer.send('standby-restore');
                return;
            }
            handlePetTap();
        }
    });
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
    ipcRenderer.on('settings-changed', (payload) => {
        const previousPetForm = state.settings.petForm;
        const previousSkinId = state.settings.skinId;
        applySettings(payload);
        // 在设置窗口 / 向导里换了「性格」：把形态也切过去，别让说话味道和样子对不上
        if (state.settings.petForm !== previousPetForm) adoptFormSetting(state.settings.petForm);
        // 换了皮肤：按新皮肤把当前形态的图重新贴一遍
        if (state.settings.skinId !== previousSkinId) adoptFormSetting(state.currentForm);
    });
    ipcRenderer.on('work-status', applyWorkStatus);
    ipcRenderer.on('pet-reminder', (payload) => handlePetReminder(payload?.kind));
    ipcRenderer.on('standby-changed', (on) => {
        state.standby = Boolean(on);
        document.body.classList.toggle('standby', Boolean(on));
    });
    ipcRenderer.on('mouse-cursor', (cursor) => {
        if (!cursor || typeof cursor.x !== 'number' || typeof cursor.y !== 'number') return;
        // 追鼠标：拖拽 / 变身 / 睡觉时不跟着看
        if (state.isDragging || state.isTransforming || state.isSleeping) {
            petStage.style.transform = '';
            return;
        }
        const centerX = window.screenX + window.innerWidth / 2;
        const centerY = window.screenY + window.innerHeight * 0.38;
        const dx = cursor.x - centerX;
        const dy = cursor.y - centerY;
        const dist = Math.hypot(dx, dy) || 1;
        const amount = Math.min(7, dist / 70);
        petStage.style.transform = `translate(${((dx / dist) * amount).toFixed(1)}px, ${((dy / dist) * amount).toFixed(1)}px)`;
    });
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
    showBubble(personalize(getActiveForm().lines.hello));
}

export async function initializeRenderer() {
    bindGlobalEvents();
    bindElementEvents();
    initWorkDisplayButton();
    bindIpcEvents();
    // 先把设置读回来（其中「性格」决定初始形态），再让 form-switcher 按它把界面摆对
    await loadInitialState();
    captureWindowBaseline();
    startFormSwitcher();
    startIdleMotion();
    startBackgroundLoops();
    initializeStatefulUi();
    startFishSystem();
    blurInitialInput();
}
