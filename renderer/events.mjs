import { ipcRenderer, petStage } from './dom.mjs';
import {
    isTyping, resetMemoryContext, dismissBubble, retryChat,
    clearChatHistory,
    copyLastReply,
    handleChatResponseChunk,
    handleChatInputKeydown,
    skipTypewriter
} from './chat-actions.mjs';
import {
    offerScheduledSpeech,
    checkOfficeTime,
    eatAction,
    handleHeartClick,
    handleInputMouseEnter,
    handleManualSleep,
    handlePetMouseEnter,
    handlePetMouseLeave,
    handlePetTap,
    handlePetReminder,
    startSpiritLoop
} from './pet-actions.mjs';
import { applyPresence } from './presence.mjs';
import { refreshAppearance, adoptFormSetting, startFormSwitcher } from './form-switcher.mjs';
import { startIdleMotion } from './motion.mjs';
import { applySettings } from './settings.mjs';
import { getActiveForm, personalize, state } from './state.mjs';
import { blurInitialInput, bindUiShellEvents } from './ui-shell-events.mjs';
import { canSpeakUnprompted, hideBubbleNow, captureWindowBaseline, syncWindowHeight, showBubble, updateLove, updateSpiritUI } from './ui.mjs';
import { bindWindowDrag, handleDragMotion } from './window-drag.mjs';
import {
    consumeRecap, takeWorkRecap, applyWorkAnnouncement,
    applyWorkStatus,
    handleWorkButtonClick,
    hideWorkDisplay,
    initWorkDisplayButton,
    notePresenceForWork,
    toggleWorkDisplay
} from './work-status.mjs';

// 右键菜单里的操作（菜单本身由主进程画，见 menus.js）
const CONTEXT_ACTION_CLEAR_CHAT = 'clear-chat';

function bindGlobalEvents() {
    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing) return;
        if (dismissBubble()) event.preventDefault();
    }, true);
    const closeButton = document.getElementById('bubble-dismiss-btn');
    closeButton.addEventListener('mousedown', event => {
        event.preventDefault();
        event.stopPropagation();
    });
    closeButton.addEventListener('click', dismissBubble);
    const retryButton = document.getElementById('bubble-retry-btn');
    retryButton.addEventListener('mousedown', event => {
        event.preventDefault();
        event.stopPropagation();
    });
    retryButton.addEventListener('click', retryChat);
    document.body.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        if (event.target.closest('#work-badge')) return;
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
        onWorkButtonClick: handleWorkButtonClick,
        onToggleWorkDisplay: toggleWorkDisplay,
        onHideWorkDisplay: hideWorkDisplay,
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
    ipcRenderer.on('memory-context-reset', resetMemoryContext);
    ipcRenderer.on('memory-changed', data => { state.settings.skipCoffee = data.skipCoffee; });
    const notice = document.getElementById('memory-notice');
    let expiry;
    ipcRenderer.on('memory-notice', ({ id, text }) => {
        clearTimeout(expiry);
        notice.hidden = false;
        notice.textContent = text + ' · 撤销';
        notice.onclick = async () => {
            notice.onclick = null;
            try {
                const ok = await ipcRenderer.invoke('memory-undo', id);
                notice.textContent = ok ? '已撤销' : '记忆已变化，无法撤销';
            } catch {
                notice.textContent = '撤销失败，请检查本地存储。';
            }
            notice.hidden = false;
            clearTimeout(expiry);
            expiry = setTimeout(() => { notice.hidden = true; }, 3000);
        };
        expiry = setTimeout(() => { notice.hidden = true; }, 30000);
    });
    ipcRenderer.on('chat-response-chunk', handleChatResponseChunk);
    let recap = '';
    ipcRenderer.on('work-recap', text => { recap = text; });
    ipcRenderer.on('presence-changed', (presence) => {
        const summary = presence === 'active' && recap && takeWorkRecap() ? recap : '';
        if (applyPresence(presence, summary)) consumeRecap();
        recap = '';
        // 人回来了，而且不在的时候攒下了要播报的事：接着补报（见 work-status.mjs）
        notePresenceForWork(presence);
    });
    ipcRenderer.on('drag-motion', handleDragMotion);
    ipcRenderer.on('settings-changed', (payload) => {
        const previousScale = state.settings.scale;
        const previousPetForm = state.settings.petForm;
        const { skinId, skinUrl } = state.settings;
        applySettings(payload);
        const actions = document.getElementById('care-actions');
        if (!actions.hidden && (payload.temporaryChat || payload.dndActive ||
            (actions.dataset.kind === 'followUp' ? !payload.memoryCare || payload.talkFrequency === 'off' : !payload.dateCare))) hideBubbleNow();
        if (state.settings.scale !== previousScale) syncWindowHeight();
        if (state.settings.petForm !== previousPetForm) adoptFormSetting(state.settings.petForm);
        else if (skinId !== state.settings.skinId || skinUrl !== state.settings.skinUrl) refreshAppearance();
    });
    ipcRenderer.on('work-status', applyWorkStatus);
    ipcRenderer.on('pet-reminder', (payload) => handlePetReminder(payload?.kind));
    ipcRenderer.on('standby-changed', (on) => {
        clearTimeout(state.leaveTimer);
        state.leaveTimer = null;
        state.isHovered = false;
        state.standby = Boolean(on);
        document.body.classList.toggle('standby', Boolean(on));
        if (!on) syncWindowHeight();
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
        if (action === CONTEXT_ACTION_CLEAR_CHAT) clearChatHistory();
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
    const actions = document.getElementById('care-actions');
    actions.addEventListener('mousedown', event => event.stopPropagation());
    let currentCare = null;
    actions.onclick = async event => {
        const action = event.target.dataset.care;
        const item = currentCare;
        if (!action || !item || actions.hidden) return;
        currentCare = null;
        try {
            const ok = await ipcRenderer.invoke('care-action', item, action);
            if (ok && action === 'manage') {
                if (!actions.hidden && !currentCare) hideBubbleNow();
                return;
            }
            if (!actions.hidden && !currentCare) showBubble(ok
                ? (action === 'mute' ? '好，以后不再主动问这件事。' : action === 'snooze' ? '好，10 分钟后再提醒你。' : '已完成这次提醒。')
                : '提醒已变化，请到管理记忆查看。', 3000, { source:'care' });
        } catch {
            if (!actions.hidden && !currentCare) {
                currentCare = item;
                showBubble('未能保存，请重试。', 30000, { source:'care', careActions:true });
            }
        }
    };
    const quietMoment = () => canSpeakUnprompted() && !isTyping();
    // 先取到本地日期提醒，确认气泡仍空闲，再依次处理短时提醒或闲聊。
    async function offerCare() {
        if (state.checkingCare || !quietMoment()) return;
        state.checkingCare = true;
        try {
            const item = await ipcRenderer.invoke('care-poll');
            if (!quietMoment()) return;
            if (item) {
                currentCare = item;
                const follow = item.kind === 'followUp';
                actions.dataset.kind = item.kind || 'reminder';
                const [first, second] = actions.querySelectorAll('button');
                first.dataset.care = follow ? 'mute' : 'snooze';
                first.textContent = follow ? '不再问这件事' : '10 分钟后提醒';
                second.dataset.care = follow ? 'manage' : 'complete';
                second.textContent = follow ? '查看记忆' : '已完成';
                actions.inert = true;
                showBubble(item.message, 30000, { source:'care', careActions:true });
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                if (actions.hidden || item !== currentCare) return;
                let saved = false;
                try {
                    saved = await ipcRenderer.invoke('care-shown', item);
                } finally {
                    actions.inert = false;
                    if (!saved && item === currentCare && !actions.hidden) hideBubbleNow();
                }
            } else {
                offerScheduledSpeech();
            }
        } catch (error) { console.error('重要日期读取失败', error); }
        finally { state.checkingCare = false; }
    }
    setInterval(checkOfficeTime, 30000);
    setTimeout(offerCare, 5500);
    setInterval(offerCare, 15000);
}

function initializeStatefulUi() {
    updateLove(0);
    updateSpiritUI();
    checkOfficeTime();
    const { lines } = getActiveForm();
    const firstChats = state.behaviorMemory.introCount < lines.intro.length;
    showBubble(personalize((firstChats && lines.introHello) || lines.hello), 5000);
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
    blurInitialInput();
}
