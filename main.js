const { validateDirect } = require('./setup-config');
const { parseReminder } = require('./reminder-intent');
const { app, dialog, BrowserWindow, Menu, clipboard, globalShortcut, ipcMain, powerMonitor, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const {
    MEMORY_CLEANUP_INTERVAL_MS, backupMemory, resetMemoryCache,
    addMemory, editMemory, undoMemory, clearMemories, rememberUndo, pendingCare, markCareShown, actOnCare, pendingFollowUp, updateFollowUp, skipCoffeePrompt,
    cleanupMemory,
    deleteMemoryById,
    extractForgetMemoryTarget,
    extractPinMemoryTarget,
    forgetMemory,
    listMemories,
    pinMemory,
    searchMemory,
    shouldForgetUserText,
    shouldPinUserText,
    shouldRememberUserText,
    toggleMemoryPinById
} = require('./memory');
const {
    DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS,
    buildOpenClawChatRequest,
    classifyChatError, apiFailure, API_HINTS,
    extractAssistantText,
    fetchWithResponseTimeout,
    normalizeBaseUrl,
    resolveOpenClawRouting
} = require('./openclaw');
const { askOpenClawStream } = require('./chat-stream');
const { createChatRequests } = require('./chat-requests');
const chatRequests = createChatRequests();
const { buildSystemPrompt, getPersona } = require('./personas');
const { loadStartupSettings, normalizeSettings, saveSettings, SETUP_STEPS, AIMIR_PROMPT, PET_FORM_IDS } = require('./settings');
const { listSoundCategories } = require('./sounds');
const { listSkins, ensureSkinDir } = require('./skins');
const { PRIVATE_FILE_MODE, tightenFilePermissions, writeFileAtomic } = require('./safe-write');
const { createNavigationGuard } = require('./navigation-guard');
const { createUpdateChecker } = require('./updater');
const { createI18n, normalizeLocale } = require('./locales/i18n');
const { createPresenceMonitor } = require('./presence');
const { createWindowMotion, recoveryBounds } = require('./window-motion');
const {
    TOOL_LABELS,
    describeWorkSnapshot,
    idleWorkSnapshot,
    normalizeStatusPort,
    normalizeStatusToken
} = require('./work-status');
const { createWorkStatusService } = require('./work-status-service');
const { HOOK_TOOLS, hookHealth, inspectHookStatus, installHook, uninstallHook } = require('./hook-installer');
const { ACTIONS, DIRECT_MODEL_OPTIONS, TOGGLE_VISIBILITY_ACCELERATOR, buildContextMenuTemplate } = require('./menus');
const { createTray, toMenuItems } = require('./tray');
const { createAutoDndMonitor, createAutoDndProbe } = require('./auto-dnd');
const { appendChatExchange, clearChatLog, loadChatLog } = require('./chat-log');

let win;
let memoryWin = null;
let setupWin = null;
let petStarted = false;
let guideWin = null;
let settingsWin = null;
let chatLogWin = null;
let readerWin = null;
ipcMain.on('read-reply', (event, text) => {
    if (event.sender !== activeWindow()?.webContents || typeof text !== 'string') return;
    if (readerWin && !readerWin.isDestroyed()) {
        readerWin.webContents.send('reader-text', text);
        readerWin.show();
        return;
    }
    readerWin = new BrowserWindow({
        width:640, height:680, minWidth:340, title:'蓝宝 · 阅读全文',
        webPreferences:{ preload:path.join(__dirname,'preload.js'), contextIsolation:true, nodeIntegration:false }
    });
    const target = readerWin;
    target.webContents.once('did-finish-load', () => target.webContents.send('reader-text', text));
    target.on('closed', () => { if (readerWin === target) readerWin = null; });
    loadPage(target, 'reader.html');
});
const DEFAULT_WINDOW_WIDTH = 300;
const DEFAULT_WINDOW_HEIGHT = 400;

// 同一时间只允许一只蓝宝：再点一次图标只是把已有的那只叫出来
const hasSingleInstanceLock = app.requestSingleInstanceLock();

// 真正的设置要等 app ready 之后才读得到（userData 目录那时才可用）
let settings = normalizeSettings({});
let tray = null;
let presenceMonitor = null;
let windowMotion = null;
// AI 干活状态联动的接收器（见 work-status-service.js），app ready 之后才创建
let workStatusService = null;
let desk, journal;
let updater = null;
let i18n = createI18n({ locale: 'zh-CN' });
// 自动勿扰：全屏应用 / 游戏 / 锁屏（见 auto-dnd.js）
let autoDndMonitor = null;
let autoDnd = { active: false, reasons: [] };
// 窗口是被“勿扰”藏起来的（区别于用户自己点了隐藏）
let hiddenByDnd = false;
// 待命模式：把大蓝宝藏起来，只留一个可拖动的小头像（低耗、不挡工作）
let standbyMode = false;
// 测试状态是用户主动点的：给它一小段时间的勿扰例外
let workDemoBypassUntil = 0;
let workDemoRevealTimer = null;

// 喝水 / 久坐提醒：记录上次触发时间，到点再叫
const reminderLast = { waterAt: 0, sitAt: 0 };
const banners = new Map();

// ==========================
// 窗口、设置与快捷操作的公共部分
// ==========================
function activeWindow() {
    return win && !win.isDestroyed() ? win : null;
}

function sendToRenderer(channel, payload) {
    const target = activeWindow();
    if (!target) return;

    target.webContents.send(channel, payload);
}

// 勿扰 = 手动开关 或 自动勿扰（全屏 / 游戏 / 锁屏）
function isDndActive() {
    return Boolean(settings.doNotDisturb || autoDnd.active);
}

// 渲染层只关心和它有关的几项
function skinsDir() {
    return path.join(app.getPath('userData'), 'skins');
}

// 当前选中的皮肤（皮肤工坊）各状态的图片 URL；内置或找不到时由渲染层选择外观
let skinGeneration = 0;
function activeSkinStates(skinId) {
    if (!skinId || skinId.startsWith('builtin:')) return null;
    const found = listSkins(skinsDir()).find((skin) => skin.id === skinId);
    if (!found) return null;
    return Object.fromEntries(Object.entries(found.states).map(([key, url]) => [key, url + '?v=' + skinGeneration]));
}

function publicSettings(nextSettings) {
    const { scale, doNotDisturb, petName, petForm, skinId, soundEnabled, soundVolume, soundPicks } = nextSettings;
    return {
        scale,
        roleLines: nextSettings.roleLines || {},
        workPersona: /^(艾米尔|艾弥尔)(?:[\s·]|$)/u.test(nextSettings.chatPersona || '') ? 'aimir' : '',
        temporaryChat: nextSettings.temporaryChat,
        memoryCare: nextSettings.memoryCare,
        dateCare: nextSettings.dateCare,
        talkFrequency: nextSettings.talkFrequency,
        doNotDisturb,
        petName,
        petForm,
        skinId: skinId || '',
        skinStates: activeSkinStates(skinId),
        dndActive: isDndActive(),
        soundEnabled,
        soundVolume,
        soundPicks: { ...soundPicks }
    };
}

// 勿扰 = 整个蓝宝隐藏：进入时藏起来，退出时把原来那只叫回来（用户自己手动隐藏过的不动）
function syncDndVisibility() {
    if (isDndActive()) dismissBanners();
    const target = activeWindow();
    if (!target) return;

    // 待命模式是用户显式选的「低耗模式」，自动勿扰不影响它
    if (isDndActive() && !standbyMode) {
        if (target.isVisible()) {
            hiddenByDnd = true;
            target.hide();
            refreshTray();
        }
        return;
    }

    if (hiddenByDnd) {
        hiddenByDnd = false;
        target.show();
        refreshTray();
    }
}

// 待命模式：把主窗口缩成 100×100，显示趴在手账上的蓝宝（主窗口在打包版里也是透明底）。
// （之前另开过一个透明小窗做待命头像，但打包后的 app 里那个小窗会渲染成白底，所以改成缩主窗口。）
const STANDBY_SIZE = 100;
let standbyReturnBounds = null; // 进入待命前的窗口大小 / 位置，退出时恢复

function standbyBounds() {
    const area = screen.getPrimaryDisplay().workArea;
    let x = area.x + area.width - STANDBY_SIZE - 12;
    let y = area.y + 2;
    const saved = settings.standbyPosition;
    if (saved) {
        x = Math.min(Math.max(saved.x, area.x), area.x + area.width - STANDBY_SIZE);
        y = Math.min(Math.max(saved.y, area.y), area.y + area.height - STANDBY_SIZE);
    }
    return { x: Math.round(x), y: Math.round(y), width: STANDBY_SIZE, height: STANDBY_SIZE };
}

function setStandbyMode(enabled) {
    const target = activeWindow();
    standbyMode = Boolean(enabled);

    if (!target) {
        refreshTray();
        return;
    }

    // 小头像必须能接收点击；普通模式下刚好启用的穿透不能沿用。
    target.setIgnoreMouseEvents(false);
    if (standbyMode) {
        hiddenByDnd = false;
        if (!standbyReturnBounds) standbyReturnBounds = target.getBounds();
        // 先让渲染层切到小头像样式，再改窗口大小
        sendToRenderer('standby-changed', true);
        target.webContents.setZoomFactor(1);
        target.setBounds(standbyBounds());
        target.show();
        target.moveTop();
    } else {
        sendToRenderer('standby-changed', false);
        const back = standbyReturnBounds;
        standbyReturnBounds = null;
        target.webContents.setZoomFactor(settings.scale);
        if (back) target.setBounds(back);
        if (!isDndActive()) target.show();
    }

    refreshTray();
}

function showNotice(title, body, { onClick, group = 'info' } = {}) {
    showBanner('notice', { title, body, onClick, group });
}

function maybeNotifyWorkAnnouncement(announcement) {
    if (!settings.workNotify) return;
    // 勿扰时静默，但「发送测试状态」是用户主动点的，给它一次例外
    if (isDndActive() && Date.now() > workDemoBypassUntil) return;
    if (announcement?.kind !== 'waiting' && announcement?.kind !== 'error') return;

    const job = announcement.job || {};
    const source = job.source || 'AI';
    const title = announcement.kind === 'waiting'
        ? i18n.t('notify.workWaiting', { source })
        : i18n.t('notify.workError', { source });
    const body = job.detail || job.task || (announcement.kind === 'waiting'
        ? i18n.t('notify.workWaitingHint')
        : i18n.t('notify.workErrorHint'));
    // 等待确认时由工作牌播放用户选择的提示音，避免系统横幅再响一次。
    showNotice(title, body, { group: 'work', onClick: () => desk.jump(job) });
}

function dismissBanners(group) {
    for (const [banner, item] of banners) {
        if (!group || item.group === group) banner.destroy();
    }
}

function showReminderBanner(kind) {
    showBanner(kind, { group: 'health', onClick: showPet });
}

// 系统通知会带上应用图标。所有短时消息用同一张文字卡，多任务各自保留点击目标。
function showBanner(kind, { group, title, body, onClick }) {
    if (isDndActive() && group !== 'info' && !(group === 'work' && Date.now() <= workDemoBypassUntil)) return;
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    const width = Math.min(344, area.width);
    const height = 116;
    const capacity = Math.min(3, Math.max(1, Math.floor(area.height / height)));
    const current = [...banners].filter(([, item]) => item.displayId === display.id);
    if (current.length >= capacity) current.shift()[0].destroy();
    let slot = 0;
    while (current.some(([, item]) => item.slot === slot)) slot++;
    const banner = new BrowserWindow({
        x: area.x + area.width - width, y: area.y + slot * height, width, height,
        show: false, frame: false, transparent: true, hasShadow: false,
        alwaysOnTop: true, focusable: false, resizable: false, skipTaskbar: true,
        webPreferences: {
            sandbox: true, nodeIntegration: false, contextIsolation: true, partition: 'reminders',
            preload: path.join(__dirname, 'renderer', 'reminder-preload.js')
        }
    });
    banners.set(banner, { group, displayId: display.id, slot });
    const timer = setTimeout(() => banner.destroy(), 8000);
    banner.once('closed', () => {
        clearTimeout(timer);
        banners.delete(banner);
    });
    banner.webContents.once('ipc-message', (_event, channel) => {
        if (channel === 'banner-ready' && !banner.isDestroyed()) banner.showInactive();
    });
    banner.webContents.on('did-navigate-in-page', (_event, url) => {
        if (!url.endsWith('#activate') || !banners.has(banner)) return;
        banner.destroy();
        onClick?.();
    });
    loadPage(banner, 'renderer/reminder.html', { hash: kind }).then(() => {
        if (!banner.isDestroyed()) banner.webContents.send('banner-content', { title, body });
    }).catch(() => {
        if (!banner.isDestroyed()) banner.destroy();
    });
}

function startMouseTracking() {
    let lastPosition;
    // 追鼠标：蓝宝的脸/身子会朝光标方向微微倾过去。拖拽 / 变身时渲染层自己会跳过。
    setInterval(() => {
        const target = activeWindow();
        if (!target || !target.isVisible() || standbyMode) {
            lastPosition = null;
            return;
        }
        const cursor = screen.getCursorScreenPoint();
        const { x, y, width, height } = target.getBounds();
        const position = [cursor.x, cursor.y, x, y, width, height].join(',');
        // 最多每两秒重发一次，保证睡醒、变身、重新加载后恢复追踪。
        if (lastPosition?.key === position && Date.now() - lastPosition.at < 2000) return;
        lastPosition = { key: position, at: Date.now() };
        sendToRenderer('mouse-cursor', { x: cursor.x, y: cursor.y });
    }, 250);
}

function startReminderWatcher() {
    // 刚启动不算一次“提醒”，从此刻开始计时
    reminderLast.waterAt = Date.now();
    reminderLast.sitAt = Date.now();

    setInterval(() => {
        if (!settings.reminderEnabled) return;
        if (isDndActive()) return; // 勿扰时不打扰，退出勿扰后再提醒

        const now = Date.now();
        const waterMs = settings.waterIntervalMinutes * 60 * 1000;
        const sitMs = settings.sitIntervalMinutes * 60 * 1000;

        const water = waterMs > 0 && now - reminderLast.waterAt >= waterMs;
        const sit = sitMs > 0 && now - reminderLast.sitAt >= sitMs;
        if (!water && !sit) return;
        if (water) {
            sendToRenderer('pet-reminder', { kind: 'water' });
            reminderLast.waterAt = now;
        }
        if (sit) {
            sendToRenderer('pet-reminder', { kind: 'sit' });
            reminderLast.sitAt = now;
        }
        showReminderBanner(water && sit ? 'both' : water ? 'water' : 'sit');
    }, 30 * 1000);
}

function currentDirectModel() {
    const cfg = getOpenClawConfig();
    return cfg.mode === 'direct' ? String(cfg.model || '').trim() : '';
}

// 菜单只剩「显示 / 隐藏 + 勿扰」两个会用到的状态
function getMenuOptions() {
    return { visible: isPetVisible(), dnd: isDndActive(), standby: standbyMode };
}

function refreshTray() {
    tray?.update(settings, getMenuOptions());
}

function applyFollowSpaces(target = activeWindow()) {
    if (!target || typeof target.setVisibleOnAllWorkspaces !== 'function') return;
    target.setVisibleOnAllWorkspaces(settings.followSpaces !== false, {
        visibleOnFullScreen: settings.followSpaces !== false
    });
}

function restoreWindowPosition(target) {
    const pos = settings.windowPosition;
    if (!target || !pos) return;

    const bounds = target.getBounds();
    const display = screen.getDisplayNearestPoint(pos);
    const area = display.workArea;
    const x = Math.min(Math.max(pos.x, area.x), Math.max(area.x, area.x + area.width - bounds.width));
    const y = Math.min(Math.max(pos.y, area.y), Math.max(area.y, area.y + area.height - bounds.height));
    target.setPosition(Math.round(x), Math.round(y));
}

function saveWindowPosition(pos) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
    const prev = settings.windowPosition;
    if (prev && prev.x === pos.x && prev.y === pos.y) return;
    settings = saveSettings({ windowPosition: { x: pos.x, y: pos.y } });
}

function resolveEditableConfigPath() {
    const userDataConfig = path.join(app.getPath('userData'), 'config.local.json');
    const sourceConfig = path.join(__dirname, 'config.local.json');
    if (fs.existsSync(userDataConfig)) return userDataConfig;
    if (!app.isPackaged && fs.existsSync(sourceConfig)) return sourceConfig;
    return app.isPackaged ? userDataConfig : sourceConfig;
}

function openConfigFile() {
    const targetPath = resolveEditableConfigPath();
    if (!fs.existsSync(targetPath)) {
        const examplePath = path.join(__dirname, 'config.example.json');
        // 这个文件之后要存 API Key：从建出来的那一刻起就只有当前用户可读写
        const content = fs.existsSync(examplePath) ? fs.readFileSync(examplePath) : '{}\n';
        writeFileAtomic(targetPath, content, { mode: PRIVATE_FILE_MODE });
    }
    shell.openPath(targetPath);
}

function updateDirectModel(model) {
    const targetPath = resolveEditableConfigPath();
    if (!fs.existsSync(targetPath)) return { ok:false, message:'请先在桌宠向导中配置 API。' };

    try {
        const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
        parsed.apiModel = String(model || '').trim();
        writeFileAtomic(targetPath, `${JSON.stringify(parsed, null, 2)}\n`, { mode: PRIVATE_FILE_MODE });
        showNotice('已切换模型', `当前对话模型已切换为 ${parsed.apiModel}`);
        refreshTray();
        return { ok: true, message: '模型已切换' };
    } catch (error) {
        console.error('切换模型失败:', error);
        return { ok:false, message:'模型切换失败，请检查配置文件。' };
    }
}

function openMemoryWindow() {
    if (memoryWin && !memoryWin.isDestroyed()) {
        memoryWin.show();
        memoryWin.focus();
        return;
    }

    memoryWin = new BrowserWindow({
        width: 680, minWidth: 520,
        height: 700, minHeight: 440,
        title: '蓝宝记忆管理',
        resizable: true,
        minimizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    loadPage(memoryWin, 'memory-manager.html');
    memoryWin.on('closed', () => {
        memoryWin = null;
    });
}

function openGuideWindow() {
    if (guideWin && !guideWin.isDestroyed()) {
        guideWin.show();
        guideWin.focus();
        return;
    }

    guideWin = new BrowserWindow({
        width: 640,
        height: 760,
        title: '蓝宝使用指南',
        resizable: true,
        minimizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    guideWin.setMenuBarVisibility(false);
    loadPage(guideWin, 'guide.html');
    guideWin.on('closed', () => {
        guideWin = null;
    });
}

function openSettingsWindow() {
    if (settingsWin && !settingsWin.isDestroyed()) {
        settingsWin.show();
        settingsWin.focus();
        return;
    }

    settingsWin = new BrowserWindow({
        width: 540,
        height: 800,
        title: 'Blumi 设置',
        resizable: true,
        minimizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    settingsWin.setMenuBarVisibility(false);
    loadPage(settingsWin, 'settings.html');
    settingsWin.on('closed', () => {
        settingsWin = null;
    });
}

function openChatLogWindow() {
    if (chatLogWin && !chatLogWin.isDestroyed()) {
        chatLogWin.show();
        chatLogWin.focus();
        return;
    }

    chatLogWin = new BrowserWindow({
        width: 480,
        height: 620,
        title: '蓝宝聊天记录',
        resizable: true,
        minimizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    chatLogWin.setMenuBarVisibility(false);
    loadPage(chatLogWin, 'chat-history.html');
    chatLogWin.on('closed', () => {
        chatLogWin = null;
    });
}

// 设置窗口用的一份完整状态（不含任何密钥）
function toolConnections() {
    const running = workStatusService?.info().running === true;
    return HOOK_TOOLS.map(tool => {
        const status = inspectHookStatus(tool);
        const health = hookHealth(status, {
            enabled: settings.workStatus, running, lastAt: workStatusService?.lastHookAt?.(tool)
        });
        const localAt = tool === 'codex' && workStatusService?.lastLocalActivity();
        if (localAt && localAt > (workStatusService.lastHookAt(tool) || 0)) {
            health.level = Date.now() - localAt < 180000 ? 'ok' : 'idle';
            health.text = '已收到本地任务标记 · ' + new Date(localAt).toLocaleTimeString();
        }
        return { tool, label: status.label, installed: status.installed, health, unreadable: Boolean(status.error), needsUpdate: status.needsUpdate || Boolean(status.problem) };
    });
}

function settingsWindowState() {
    return {
        settings: { ...settings },
        aimirPrompt: AIMIR_PROMPT,
        version: app.getVersion(),
        packaged: app.isPackaged,
        autoDnd: { active: autoDnd.active, reasons: autoDnd.reasons.slice() },
        directModel: currentDirectModel(),
        directModelOptions: DIRECT_MODEL_OPTIONS.slice(),
        hookTools: toolConnections(),
        hookAvailable: Boolean(resolveHookScriptPath()),
        statusPort: workStatusService?.info().port ?? null,
        sounds: listSoundCategories(),
        skins: listSkins(skinsDir())
    };
}

// 设置窗口改设置：逐项走和菜单同一套副作用
function applySettingsPatch(patch) {
    if (!patch || typeof patch !== 'object') return;

    for (const key of ['autoMemory', 'dateCare', 'memoryCare', 'temporaryChat', 'talkFrequency']) {
        if (!(key in patch)) continue;
        const reset = key === 'temporaryChat' && settings[key] !== patch[key];
        settings = saveSettings({ [key]: patch[key] });
        if (reset) resetConversation();
        notifySettingsChanged();
    }
    if ('scale' in patch) setScale(patch.scale);
    if ('idleSleepMinutes' in patch) {
        settings = saveSettings({ idleSleepMinutes: patch.idleSleepMinutes });
        notifySettingsChanged();
    }
    if ('skinId' in patch) applySkinChoice(patch.skinId);
    if ('chatPersona' in patch || 'petForm' in patch) {
        const chatPersona = patch.chatPersona ?? '';
        const petForm = patch.petForm ?? settings.petForm;
        if (typeof chatPersona !== 'string' || chatPersona.length > 6000 || !PET_FORM_IDS.includes(petForm)) {
            throw Error('无效人格');
        }
        const next = { chatPersona, petForm, roleLines:{} };
        if ('replacePersona' in patch) {
            if (!settings.savedPersonas.includes(patch.replacePersona) || settings.chatPersona !== patch.replacePersona) {
                throw Error('人格已变化');
            }
            next.savedPersonas = settings.savedPersonas.filter(text => text !== patch.replacePersona);
        }
        const previous = settings;
        settings = saveSettings(next);
        if (previous.chatPersona !== settings.chatPersona || previous.petForm !== settings.petForm) {
            invalidateMemoryContext();
        }
        notifySettingsChanged();
    }
    if ('doNotDisturb' in patch) {
        // 和菜单里的模式单选同一套逻辑：勾上勿扰就退出待命，取消勿扰就回到正常
        setMode(patch.doNotDisturb === true ? 'dnd' : 'normal');
    }
    if ('autoDoNotDisturb' in patch) {
        settings = saveSettings({ autoDoNotDisturb: patch.autoDoNotDisturb === true });
        autoDndMonitor?.refresh();
        notifySettingsChanged();
    }
    if ('followSpaces' in patch) {
        settings = saveSettings({ followSpaces: patch.followSpaces === true });
        applyFollowSpaces();
        notifySettingsChanged();
    }
    if ('openAtLogin' in patch) {
        const value = patch.openAtLogin === true;
        if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: value });
        settings = saveSettings({ openAtLogin: value });
        notifySettingsChanged();
    }
    if ('workStatus' in patch) {
        settings = saveSettings({ workStatus: patch.workStatus === true });
        notifySettingsChanged();
        syncWorkStatus().catch((error) => {
            console.error('AI 干活状态联动启动失败:', error);
        });
    }
    if ('codexLocalActivity' in patch) {
        settings = saveSettings({ codexLocalActivity: patch.codexLocalActivity === true });
        workStatusService?.setCodexLocalActivity(settings.codexLocalActivity);
        notifySettingsChanged();
    }
    if ('workNotify' in patch) {
        settings = saveSettings({ workNotify: patch.workNotify === true });
        if (!settings.workNotify) dismissBanners('work');
        notifySettingsChanged();
    }
    if ('reminderEnabled' in patch) {
        settings = saveSettings({ reminderEnabled: patch.reminderEnabled === true });
        if (!settings.reminderEnabled) dismissBanners('health');
        notifySettingsChanged();
    }
    if ('waterIntervalMinutes' in patch) {
        settings = saveSettings({ waterIntervalMinutes: patch.waterIntervalMinutes });
        notifySettingsChanged();
    }
    if ('sitIntervalMinutes' in patch) {
        settings = saveSettings({ sitIntervalMinutes: patch.sitIntervalMinutes });
        notifySettingsChanged();
    }
    if ('soundEnabled' in patch) {
        settings = saveSettings({ soundEnabled: patch.soundEnabled === true });
        notifySettingsChanged();
    }
    if ('soundVolume' in patch) {
        settings = saveSettings({ soundVolume: patch.soundVolume });
        notifySettingsChanged();
    }
    if ('soundPicks' in patch) {
        // 一次可能只改了一个类别：和现有选择合并后交给 normalize 校验
        settings = saveSettings({ soundPicks: { ...settings.soundPicks, ...(patch.soundPicks || {}) } });
        notifySettingsChanged();
    }
}

function applySkinChoice(skinId) {
    settings = saveSettings({ skinId });
    skinGeneration++;
    notifySettingsChanged();
}

function refreshSkins() {
    skinGeneration++;
    notifySettingsChanged();
}

let pendingRole = process.argv.slice(1).find(arg => path.isAbsolute(arg) && /\.blumi$/i.test(arg));
function presentRole(file) {
    if (!file || !path.isAbsolute(file) || !/\.blumi$/i.test(file)) return;
    pendingRole = file;
    if (!petStarted) return;
    openSettingsWindow();
    if (!settingsWin.webContents.isLoading()) settingsWin.webContents.send('role-preview');
}
app.on('open-file', (event,file) => {
    if (!/\.blumi$/i.test(file)) return;
    event.preventDefault();
    presentRole(file);
});

function registerWindowIpc() {
    require('./role-studio').registerStudio({
        ipcMain,dialog,owner:() => settingsWin,root:skinsDir,current:() => settings,aimir:AIMIR_PROMPT,
        takeFile:() => { const file = pendingRole; pendingRole = null; return file; },
        commit: patch => {
            const previous = settings;
            settings = saveSettings(patch);
            if (settings.chatPersona !== previous.chatPersona || settings.petForm !== previous.petForm) invalidateMemoryContext();
            skinGeneration++;
            notifySettingsChanged();
        }
    });
    require('./backup-ipc').registerBackup({
        app, dialog, ipcMain, shell, getWindow: () => settingsWin,
        readCore: () => ({ settings, memory: backupMemory(), chat: loadChatLog() }),
        stopWrites: () => { resetMemoryCache(); chatRequests.invalidateLog(); }
    });
    require('./skin-ipc').registerSkinIpc({
        getWindow: () => settingsWin, root: skinsDir, current: () => settings.skinId,
        apply: applySkinChoice, refresh: refreshSkins
    });
    ipcMain.handle('tool-connections', event => {
        if (event.sender !== settingsWin?.webContents) throw Error('请在设置窗口操作');
        return { hookTools: toolConnections(), hookAvailable: Boolean(resolveHookScriptPath()) };
    });
    ipcMain.handle('settings-window-state', () => settingsWindowState());
    ipcMain.handle('settings-window-set', (_event, patch) => {
        applySettingsPatch(patch);
        return settingsWindowState();
    });
    ipcMain.handle('settings-window-action', (_event, action, value) => {
        const allowed = new Set([
            ACTIONS.openGuide,
            ACTIONS.findPet,
            ACTIONS.openMemory,
            ACTIONS.openChatLog,
            ACTIONS.openSettings,
            ACTIONS.openSetup,
            ACTIONS.openConfig,
            ACTIONS.checkUpdates,
            ACTIONS.runWorkDemo,
            ACTIONS.toggleHookInstall,
            ACTIONS.setDirectModel,
            ACTIONS.copyWorkStatusSetup,
            ACTIONS.clearChat
        ]);
        if (!allowed.has(action)) return { ok: false };
        if (action === ACTIONS.runWorkDemo) {
            if (!settings.workStatus) return { ok: false, message: '请先开启 AI 干活状态联动，再发送测试。' };
            return runWorkDemo() ? { ok: true } : { ok: false, message: '接收器尚未启动，请稍后重试。' };
        }
        return handleMenuAction(action, value) ?? { ok: true };
    });
    ipcMain.handle('open-skins-folder', async () => {
        const dir = ensureSkinDir(skinsDir());
        if (await shell.openPath(dir)) throw Error('无法打开皮肤文件夹');
        return { ok: true, dir };
    });

    ipcMain.handle('chat-log-list', () => loadChatLog());
    ipcMain.handle('chat-log-clear', () => {
        clearChatLog();
        chatRequests.invalidateLog();
        return [];
    });
}

// ==========================
// 桌宠向导
// ==========================
function isApiConfigured() {
    const cfg = getOpenClawConfig();
    const token = String(cfg.gatewayToken || '').trim();
    const hasToken = token && !/^YOUR_[A-Z0-9_]+$/i.test(token);
    return Boolean(hasToken && cfg.baseUrl && (cfg.mode !== 'direct' || cfg.model?.trim()));
}

function openSetupWindow() {
    if (setupWin && !setupWin.isDestroyed()) {
        setupWin.show();
        setupWin.focus();
        return;
    }

    setupWin = new BrowserWindow({
        width: 620,
        height: 720,
        title: '蓝宝 · 桌宠向导',
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    setupWin.setMenuBarVisibility(false);
    loadPage(setupWin, 'setup.html');
    setupWin.on('closed', () => {
        setupWin = null;
        // 首次向导是唯一入口。中途退出时不保留无窗口的后台进程。
        if (!settings.setupCompleted) app.quit();
    });
}

// 工具接入状态：每个工具带名字、配置是否存在、是否已接入、报错信息
function describeToolsForSetup() {
    return HOOK_TOOLS.map((tool) => {
        const status = inspectHookStatus(tool);
        return {
            tool,
            label: status.label,
            exists: status.exists,
            installed: status.installed,
            error: status.error ? '配置无法读取' : status.problem || ''
        };
    });
}

function registerSetupIpc() {
    ipcMain.handle('setup-get-state', () => {
        const cfg = getOpenClawConfig();
        const direct = cfg.mode === 'direct';
        const token = String(cfg.gatewayToken || '').trim();
        const hasToken = token && !/^YOUR_[A-Z0-9_]+$/i.test(token);

        return {
            directMode: direct,
            configured: isApiConfigured(),
            baseUrl: direct ? cfg.baseUrl : '',
            model: direct ? (cfg.model || '') : '',
            hasKey: hasToken,
            keyHint: hasToken ? `••••${token.slice(-4)}` : '',
            petName: settings.petName,
            petForm: settings.petForm,
            setupCompleted: settings.setupCompleted,
            setupStep: settings.setupStep,
            tools: describeToolsForSetup(),
            configPath: resolveEditableConfigPath()
        };
    });

    // 向导「提示音」页：列出 7 个场景 + 当前选的音色（页面上点 🔊 试听）
    ipcMain.handle('setup-get-sounds', () => ({
        categories: listSoundCategories(),
        picks: settings.soundPicks || {},
        volume: settings.soundVolume,
        enabled: settings.soundEnabled
    }));

    ipcMain.handle('setup-save-profile', (_event, payload) => {
        settings = saveSettings({
            petName: payload?.petName,
            petForm: payload?.petForm
        });
        notifySettingsChanged();
        return { ok: true, petName: settings.petName, petForm: settings.petForm };
    });

    // 只更新 direct（DeepSeek / OpenAI 兼容）字段，保留 openclaw、端口等其它配置
    function readConfig() {
        const target = resolveEditableConfigPath();
        if (!fs.existsSync(target)) return {};
        try {
            const value = JSON.parse(fs.readFileSync(target, 'utf8'));
            if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        } catch {}
        throw Error('原配置无法读取，已保留原文件。请检查配置文件后重试。');
    }

    ipcMain.handle('setup-save-config', (_event, payload) => {
        try {
            const data = readConfig();
            const input = validateDirect(payload, data);
            if (!input) {
                if (data.apiKey || data.apiBaseUrl) throw Error('请保留已有地址和模型名，或填写新的配置。');
                return { ok:true, configured:isApiConfigured() };
            }
            const { apiBaseUrl, apiKey, apiModel } = input;
            data.apiBaseUrl = apiBaseUrl;
            if (apiKey) data.apiKey = apiKey;
            data.apiModel = apiModel;
            writeFileAtomic(resolveEditableConfigPath(), JSON.stringify(data, null, 2) + '\n', { mode: PRIVATE_FILE_MODE });
            refreshTray();
            return { ok:true, configured:true };
        } catch (error) {
            return { ok:false, message:error.code ? '配置未保存，请检查文件权限和磁盘空间后重试。' : error.message };
        }
    });

    ipcMain.handle('setup-test-connection', async (_event, payload) => {
        // 留空就试着用已经保存的 Key，仅限原服务地址。
        let input;
        try {
            input = validateDirect(payload, readConfig());
            if (!input) throw Error('请先填全地址、密钥和模型名。');
        } catch (error) { return { ok:false, kind:'invalid', message:error.message }; }
        const { apiBaseUrl: baseUrl, apiKey, apiModel } = input;
        const testConfig = {
            mode: 'direct',
            baseUrl,
            gatewayToken: apiKey,
            model: apiModel,
            maxTokens: 8,
            requestTimeoutMs: 15000
        };

        try {
            const { url, init } = buildOpenClawChatRequest(
                testConfig,
                [{ role: 'user', content: 'ping' }],
                { maxTokens: 8, temperature: 0 }
            );
            return await fetchWithResponseTimeout(url, init, 15000, async res => {
                if (!res.ok) throw apiFailure(res.status, await res.text());
                const payloadJson = await res.json();
                if (payloadJson?.error) throw apiFailure(res.status, payloadJson);
                const reply = extractAssistantText(payloadJson);
                if (payloadJson.error || !Array.isArray(payloadJson.choices) || !payloadJson.choices[0]?.message || !reply?.trim()) {
                    return {ok:false, kind:'invalid', message:'接口没有返回有效的对话结果，请检查地址与模型。'};
                }
                return { ok: true, reply };
            });
        } catch (error) {
            const kind = classifyChatError(error);
            return { ok: false, kind, message: API_HINTS[kind] };
        }
    });

    ipcMain.handle('setup-detect-tools', () => describeToolsForSetup());

    ipcMain.handle('setup-install-tool', (event, tool) => {
        if (event.sender !== setupWin?.webContents && event.sender !== settingsWin?.webContents)
            return {ok:false, error:'请从向导或设置窗口接入工具。'};
        const hookPath = resolveHookScriptPath();
        try {
            const result = installHook(tool, { hookPath });
            workStatusService?.resetHook?.(tool);
            return { ok: true, tool, label: result.label, backupPath: result.backupPath || '' };
        } catch (error) {
            return { ok: false, tool, error: error?.message || String(error) };
        }
    });

    function requireSetupWindow(event) {
        if (!setupWin || event.sender !== setupWin.webContents) throw Error('请在桌宠向导中操作');
    }

    ipcMain.handle('setup-step', (event, step) => {
        requireSetupWindow(event);
        if (settings.setupCompleted || step === settings.setupStep) return;
        const next = SETUP_STEPS.indexOf(step);
        if (next < 0 || Math.abs(next - SETUP_STEPS.indexOf(settings.setupStep)) !== 1) {
            throw Error('请按顺序完成桌宠向导');
        }
        settings = saveSettings({ setupStep: step });
    });

    ipcMain.handle('setup-finish', (event) => {
        requireSetupWindow(event);
        if (!settings.setupCompleted) {
            if (settings.setupStep !== 'hooks') throw Error('请先完成桌宠向导');
            // 写入失败时停在向导中，让用户重试，不提前创建桌宠。
            settings = saveSettings({ setupCompleted: true });
            startPet();
        }
        return { ok: true };
    });

    // 向导里点「查看完整使用指南」：不关闭向导，另开一个指南窗口
    ipcMain.handle('setup-open-guide', () => {
        openGuideWindow();
        return { ok: true };
    });
}

function notifySettingsChanged() {
    const payload = publicSettings(settings);
    sendToRenderer('settings-changed', { ...payload, skipCoffee:suppressCoffee() });
    if (setupWin && !setupWin.isDestroyed()) setupWin.webContents.send('settings-changed', payload);
    // 设置窗口开着时也同步一下（菜单里改了开关，窗口里的勾选要跟着变）
    if (settingsWin && !settingsWin.isDestroyed()) {
        settingsWin.webContents.send('settings-changed', payload);
    }
    refreshTray();
}

function isPetVisible() {
    return Boolean(activeWindow()?.isVisible());
}

function showPet() {
    if (isDndActive()) return;
    hiddenByDnd = false;
    if (standbyMode) {
        setStandbyMode(false);
        return;
    }
    standbyMode = false;
    const target = activeWindow() || createWindow();
    target.show();
    refreshTray();
}

// 三种互斥的模式：正常（大蓝宝）/ 待命（可拖动小头像）/ 勿扰（隐藏，只留菜单栏图标）
function setMode(mode) {
    if (standbyMode && mode !== 'standby') setStandbyMode(false);

    if (mode === 'dnd') {
        settings = saveSettings({ doNotDisturb: true });
        syncDndVisibility();
        notifySettingsChanged();
        refreshTray();
        return;
    }

    // normal / standby 都会先把勿扰关掉
    settings = saveSettings({ doNotDisturb: false });

    if (mode === 'standby') {
        setStandbyMode(true);
        notifySettingsChanged();
        return;
    }

    standbyMode = false;
    showPet();
    syncDndVisibility(); // 如果自动勿扰还在（全屏），会重新藏好
    notifySettingsChanged();
}

function findPet() {
    windowMotion?.stop();
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    if (standbyMode || settings.doNotDisturb) setMode('normal');
    const target = activeWindow() || createWindow();
    const bounds = recoveryBounds(area, target.getBounds());
    target.setBounds(bounds);
    target.setIgnoreMouseEvents(false);
    saveWindowPosition({ x: bounds.x, y: bounds.y });
    if (isDndActive()) {
        hiddenByDnd = true;
        target.hide();
        const message = '位置已重置。自动勿扰结束后，Blumi 会在当前屏幕出现。';
        showNotice('找回 Blumi', message);
        return { ok: true, message };
    }
    target.showInactive();
    target.moveTop();
    refreshTray();
    return { ok: true, message: '已将 Blumi 移到当前屏幕中央' };
}

function togglePetVisibility() {
    // ⌘⇧9：正常模式 ↔ 待命模式
    if (standbyMode) setMode('normal');
    else if (isPetVisible()) setMode('standby');
    else setMode('normal');
}

// 窗口跟着缩放：保持底边（脚）和水平中心不动
function applyScale(previousScale) {
    const target = activeWindow();
    if (!target) return;

    const bounds = standbyReturnBounds || target.getBounds();
    const workArea = screen.getDisplayMatching(bounds).workArea;
    const width = Math.round(DEFAULT_WINDOW_WIDTH * settings.scale);
    const height = Math.min(workArea.height, Math.round((bounds.height / previousScale) * settings.scale));
    const x = Math.round(bounds.x + bounds.width / 2 - width / 2);
    const y = Math.round(bounds.y + bounds.height - height);

    const next = {
        x: Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - width),
        y: Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - height),
        width,
        height
    };
    if (standbyMode) {
        standbyReturnBounds = next;
        return;
    }
    target.webContents.setZoomFactor(settings.scale);
    target.setBounds(next);
}

function setScale(scale) {
    const previousScale = settings.scale;
    settings = saveSettings({ scale });
    if (settings.scale !== previousScale) applyScale(previousScale);
    notifySettingsChanged();
}

// 托盘 / 菜单里的「发送测试状态」：用户主动点它，勿扰时也算例外
// 勿扰正在把蓝宝藏起来：临时把它叫出来演示一遍，演示完（约 16 秒）再藏回去
function runWorkDemo() {
    if (!settings.workStatus || !workStatusService?.info().running) return false;

    workDemoBypassUntil = Date.now() + 16000;
    clearTimeout(workDemoRevealTimer);

    const target = activeWindow();
    if (isDndActive()) {
        if (target && !target.isVisible()) {
            target.show();
            refreshTray();
        }
        workDemoRevealTimer = setTimeout(() => {
            workDemoRevealTimer = null;
            if (!isDndActive()) return;
            const current = activeWindow();
            if (current && current.isVisible()) {
                hiddenByDnd = true;
                current.hide();
                refreshTray();
            }
        }, 16500);
    } else if (!isPetVisible()) {
        showPet();
    }

    return workStatusService.runDemo();
}

function handleMenuAction(action, value) {
    switch (action) {
        case ACTIONS.findPet:
            try { return findPet(); }
            catch {
                const message = '无法重置 Blumi 的位置，请检查本地设置能否保存。';
                showNotice('找回 Blumi', message);
                return { ok: false, message };
            }
        case ACTIONS.modeNormal:
            setMode('normal');
            break;
        case ACTIONS.modeStandby:
            setMode('standby');
            break;
        case ACTIONS.modeDnd:
            setMode('dnd');
            break;
        case ACTIONS.toggleVisibility:
            togglePetVisibility();
            break;
        case ACTIONS.toggleHookInstall: {
            const hookPath = resolveHookScriptPath();
            try {
                const status = inspectHookStatus(value);
                if (status.installed) {
                    const result = uninstallHook(value);
                    showNotice('已移除接入', `已从 ${result.label} 移除 Blumi Hook`);
                } else {
                    const result = installHook(value, { hookPath });
                    const backupHint = result.backupPath ? '（已自动备份原配置）' : '';
                    showNotice('已接入工具', `${result.label} 配置已更新${backupHint}`);
                }
            } catch (error) {
                console.error('一键接入工具失败:', error);
                return { ok:false, message:'工具接入状态未改变，请检查配置文件和写入权限。' };
            }
            workStatusService?.resetHook?.(value);
            refreshTray();
            break;
        }
        case ACTIONS.runWorkDemo:
            runWorkDemo();
            break;
        case ACTIONS.copyWorkStatusSetup: {
            const text = workStatusService?.buildSetupText();
            if (!text) return { ok:false, message:'请先开启 AI 干活状态联动。' };
            clipboard.writeText(text);
            break;
        }
        case ACTIONS.clearChat:
            sendToRenderer('context-action', { action });
            break;
        case ACTIONS.openMemory:
            openMemoryWindow();
            break;
        case ACTIONS.openConfig:
            openConfigFile();
            break;
        case ACTIONS.openSetup:
            openSetupWindow();
            break;
        case ACTIONS.openGuide:
            openGuideWindow();
            break;
        case ACTIONS.openWorkDesk:
            desk.open();
            break;
        case ACTIONS.openSettings:
            openSettingsWindow();
            break;
        case ACTIONS.openChatLog:
            openChatLogWindow();
            break;
        case ACTIONS.checkUpdates:
            if (!updater?.checkNow()) {
                showNotice(i18n.t('updater.unavailableTitle'), i18n.t('updater.unavailableBody'));
            }
            break;
        case ACTIONS.setDirectModel:
            return updateDirectModel(value);
        case ACTIONS.quit:
            app.quit();
            break;
        default:
            break;
    }
}

// config.local.json 可能在的两个位置：数据目录里一份；从源码运行时源码目录里也可能有一份
function localConfigPaths() {
    const candidatePaths = [
        path.join(__dirname, 'config.local.json')
    ];

    try {
        candidatePaths.unshift(path.join(app.getPath('userData'), 'config.local.json'));
    } catch (error) {
        // app 尚未 ready 时退回源码目录配置。
    }
    return candidatePaths;
}

// config.local.json 里存着 API Key。老版本留下的是 644（Linux 上 ~/.config 默认谁都能进，别的账户读得到），
// 启动时顺手收紧成只有当前用户可读写
function tightenConfigPermissions() {
    for (const configPath of localConfigPaths()) {
        tightenFilePermissions(configPath, PRIVATE_FILE_MODE);
    }
}

function loadLocalConfig() {
    for (const configPath of localConfigPaths()) {
        if (!fs.existsSync(configPath)) continue;

        try {
            return JSON.parse(fs.readFileSync(configPath, 'utf8'));
        } catch (error) {
            console.error(`配置文件解析失败: ${configPath}`, error);
        }
    }

    return {};
}

function getConfigValue(key, envKeys, localConfig = loadLocalConfig()) {
    const candidateEnvKeys = Array.isArray(envKeys) ? envKeys : [envKeys];

    for (const envKey of candidateEnvKeys) {
        if (envKey && process.env[envKey]) {
            return process.env[envKey];
        }
    }

    return localConfig[key] || "";
}

function getConfigValueWithLegacy(primaryKey, legacyKeys, envKeys, localConfig = loadLocalConfig()) {
    const envValue = getConfigValue(primaryKey, envKeys, localConfig);
    if (envValue !== '') {
        return envValue;
    }

    const fallbackKeys = Array.isArray(legacyKeys) ? legacyKeys : [legacyKeys];
    for (const legacyKey of fallbackKeys) {
        if (legacyKey && localConfig[legacyKey]) {
            return localConfig[legacyKey];
        }
    }

    return '';
}

function getNumberConfigValue(key, envKeys, defaultValue, localConfig = loadLocalConfig()) {
    const rawValue = getConfigValue(key, envKeys, localConfig);

    if (rawValue === "") {
        return defaultValue;
    }

    const parsed = Number(rawValue);
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

function getOpenClawConfig() {
    const localConfig = loadLocalConfig();
    const maxTokens = getNumberConfigValue(
        'apiMaxTokens',
        ['API_MAX_TOKENS', 'OPENCLAW_MAX_TOKENS'],
        getNumberConfigValue('openclawMaxTokens', 'OPENCLAW_MAX_TOKENS', 320, localConfig),
        localConfig
    );
    const requestTimeoutMs = getNumberConfigValue(
        'apiRequestTimeoutMs',
        ['API_REQUEST_TIMEOUT_MS', 'OPENCLAW_REQUEST_TIMEOUT_MS'],
        getNumberConfigValue(
            'openclawRequestTimeoutMs',
            'OPENCLAW_REQUEST_TIMEOUT_MS',
            DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS,
            localConfig
        ),
        localConfig
    );

    const directApiBaseUrl = normalizeBaseUrl(
        getConfigValue('apiBaseUrl', ['API_BASE_URL', 'DEEPSEEK_BASE_URL'], localConfig)
    );
    const directApiKey = getConfigValue('apiKey', ['API_KEY', 'DEEPSEEK_API_KEY'], localConfig);
    const directApiModel = getConfigValue('apiModel', ['API_MODEL', 'DEEPSEEK_MODEL'], localConfig);

    if (directApiBaseUrl || directApiKey) {
        const resolvedBaseUrl = directApiBaseUrl || (process.env.DEEPSEEK_API_KEY ? 'https://api.deepseek.com' : '');
        const resolvedModel = directApiModel || (resolvedBaseUrl.includes('deepseek') ? 'deepseek-chat' : '');

        return {
            mode: 'direct',
            baseUrl: resolvedBaseUrl,
            gatewayToken: directApiKey,
            model: resolvedModel,
            user: getConfigValue('openclawUser', 'OPENCLAW_USER', localConfig),
            maxTokens,
            requestTimeoutMs
        };
    }

    const gatewayToken =
        getConfigValueWithLegacy(
            'openclawGatewayToken',
            'openclawAuthToken',
            ['OPENCLAW_GATEWAY_TOKEN', 'OPENCLAW_GATEWAY_PASSWORD', 'OPENCLAW_AUTH_TOKEN', 'OPENCLAW_TOKEN'],
            localConfig
        );

    const agentId = getConfigValueWithLegacy('openclawAgentId', [], 'OPENCLAW_AGENT_ID', localConfig);
    const target = getConfigValueWithLegacy('openclawTarget', 'openclawModel', ['OPENCLAW_TARGET', 'OPENCLAW_MODEL'], localConfig);
    const backendModel = getConfigValue('openclawBackendModel', 'OPENCLAW_BACKEND_MODEL', localConfig);
    const routing = resolveOpenClawRouting(target, agentId, backendModel);

    return {
        mode: 'openclaw',
        baseUrl: normalizeBaseUrl(getConfigValue('openclawBaseUrl', 'OPENCLAW_BASE_URL', localConfig)),
        gatewayToken,
        target: routing.target,
        agentId: routing.agentId,
        backendModel: routing.backendModel,
        sessionKey: getConfigValue('openclawSessionKey', 'OPENCLAW_SESSION_KEY', localConfig),
        messageChannel: getConfigValue('openclawMessageChannel', 'OPENCLAW_MESSAGE_CHANNEL', localConfig),
        user: getConfigValue('openclawUser', 'OPENCLAW_USER', localConfig),
        maxTokens,
        requestTimeoutMs
    };
}

function normalizeChatHistory(chatHistory) {
    if (!Array.isArray(chatHistory)) {
        return [];
    }

    return chatHistory.filter(
        (item) =>
            item &&
            typeof item.role === 'string' &&
            typeof item.content === 'string'
    ).slice(-6);
}

function normalizeMemoryContext(memoryContext) {
    return String(memoryContext || "")
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join('\n');
}

function getForgetFallbackTarget(chatHistory) {
    const latestRememberableUserMessage = [...chatHistory]
        .reverse()
        .find((item) => item.role === 'user' && shouldRememberUserText(item.content));

    if (latestRememberableUserMessage?.content) {
        return latestRememberableUserMessage.content;
    }

    const latestUserMessage = [...chatHistory]
        .reverse()
        .find((item) => item.role === 'user' && typeof item.content === 'string' && item.content.trim());

    return latestUserMessage?.content?.trim() || '';
}

// ==========================
// ⭐ 核心：AI对话
// ==========================
// formId 是渲染层当前的形态，决定用哪套人设
async function produceChatResponse(request, userText, chatHistory, formId) {
    if (typeof userText !== "string") {
        console.error("userText 类型错误:", userText);
        return "你在跟我玩什么抽象输入？";
    }

    const safeHistory = normalizeChatHistory(chatHistory);

    if (settings.temporaryChat && (shouldForgetUserText(userText) || shouldPinUserText(userText))) {
        request.localOnly = true;
        return '临时聊天不会读写记忆。关闭临时聊天后再告诉我吧。';
    }
    if (shouldForgetUserText(userText)) {
        request.localOnly = true;
        const forgetTarget = extractForgetMemoryTarget(userText);

        if (!forgetTarget) {
            return '你得告诉我想让我忘掉哪件事，不然我都不知道该删哪段工伤记忆。';
        }

        const removedEntries = forgetMemory(forgetTarget);
        if (!removedEntries.length) {
            return '没找到唯一匹配的记忆。去「设置 → 工具 → 管理记忆」选一下吧，我先不删。';
        }

        if (removedEntries.length === 1) {
            invalidateMemoryContext(false);
            memoryChanged();
            sendToRenderer('memory-notice', { id: removedEntries[0].id, text: '已忘记' });
            return '已忘记这条记忆，并开始新对话。历史记录可在「聊天记录」中清除。';
        }

        return `行吧，相关的 ${removedEntries.length} 条记忆我都清掉了。`;
    }

    const reminder = parseReminder(userText);
    if (reminder) {
        request.localOnly = true;
        if (settings.temporaryChat) return '临时聊天不会保存提醒，请先关闭临时聊天。';
        if (reminder.error) return reminder.error;
        const { content, date, time, annual } = reminder;
        const existing = listMemories().find(item => item.content === content);
        const label = date + ' ' + time + (annual ? '（每年重复）' : '');
        const answer = await dialog.showMessageBox({
            type:'question', title:'Blumi · 重要日期',
            message:existing ? '更新这条记忆的提醒时间？' : '要我在这个时间提醒你吗？',
            detail:content + '\n' + label + '\n\n按本地时间提醒。错过后，Blumi 会在 7 天内有空时补提醒一次。' +
                (settings.dateCare ? '' : '\n重要日期关怀已关闭，请到管理记忆中开启。'),
            buttons:['取消', '确认保存'], defaultId:1, cancelId:0
        });
        if (answer.response !== 1 || request.signal.aborted || settings.temporaryChat) return '已取消，没有保存提醒。';
        try {
            editMemory({ ...reminder, id:existing?.id, updatedAt:existing?.updatedAt, pinned:true }, '聊天指定');
        } catch (error) { return '提醒没有保存。' + (error.code ? '请检查存储空间。' : error.message); }
        memoryChanged();
        return '已记下「' + content + '」 · ' + label + (settings.dateCare ? '。' : '。请在管理记忆中开启日期关怀。');
    }
    if (shouldPinUserText(userText)) {
        request.localOnly = true;
        const pinTarget = extractPinMemoryTarget(userText) || getForgetFallbackTarget(safeHistory);

        if (!pinTarget) {
            return '你得告诉我想让我长期记住哪件事，不然我也不知道该把什么钉在脑门上。';
        }

        const pinnedEntry = pinMemory(pinTarget);
        if (!pinnedEntry) {
            return '这事我没钉住，你再说清楚一点。';
        }

        memoryChanged();
        return `记住了，我会把“${pinnedEntry.content}”当长期记忆。`;
    }

    // 自动记住：符合身份/偏好/习惯/近况句式的消息会记一条（会过期）；「记住：xxx」则置顶长期记
    if (!request.retry && !settings.temporaryChat && settings.autoMemory && shouldRememberUserText(userText)) {
        const ids = new Set(listMemories().map(item => item.id));
        const added = addMemory(userText);
        if (added && !ids.has(added.id)) {
            rememberUndo(added);
            sendToRenderer('memory-notice', { id: added.id, text: '已自动记住' });
        }
        memoryChanged();
    }

    const persona = settings.chatPersona ? { prompt: settings.chatPersona } : getPersona(formId || settings.petForm);
    const personalize = (text) => String(text || '').replaceAll('蓝宝', settings.petName);

    try {
        const memoryContext = settings.temporaryChat ? '' : normalizeMemoryContext(searchMemory(userText));
        // 此刻有哪些 AI 工具在干活（只带工具名、状态和时长，见 work-status.js 的 describeWorkSnapshot）
        const workContext = describeWorkSnapshot(workStatusService?.snapshot() ?? idleWorkSnapshot());
        const systemWithMemory = [
            buildSystemPrompt(persona, undefined, settings.petName),
            memoryContext ? `【你记住的用户信息】\n${memoryContext}` : '',
            workContext ? `【此刻正在干活的 AI 工具】\n${workContext}\n用户问到它们时可以如实说；没被问到就不要主动提起。` : ''
        ].filter(Boolean).join('\n\n');
        const requestMessages = [
            { role: "system", content: systemWithMemory },
            ...safeHistory,
            { role: "user", content: userText }
        ];

        const reply = await askOpenClawStream(
            getOpenClawConfig(), requestMessages, request.send, request.signal
        );
        if (!reply?.trim()) {
            request.failure = 'invalid';
            return API_HINTS.invalid;
        }
        return personalize(reply);
    } catch (error) {
        if (request.signal.aborted) return null;
        const kind = classifyChatError(error);
        console.error('聊天失败', kind);
        request.failure = kind;
        return API_HINTS[kind];
    }
}

// 只接受当前记忆版本的历史。忘记后即使渲染层还没收到清空通知，也不能重发旧上下文。
let contextVersion = 0;
function invalidateMemoryContext(cancel = true) {
    readerWin?.close();
    contextVersion++;
    if (cancel && activeWindow()) chatRequests.stop(win.webContents);
    sendToRenderer('memory-context-reset', { version: contextVersion, cancel });
}

ipcMain.on('cancel-chat', (event, id) => chatRequests.cancel(event.sender, id));
ipcMain.handle("get-response", async (event, userText, chatHistory, formId, requestId, version = 0, retry = false) => {
    const request = chatRequests.begin(event.sender, requestId);
    request.retry = retry === true;
    let reply;
    try {
        reply = await produceChatResponse(request, userText, version === contextVersion ? chatHistory : [], formId);
        if (request.failure) return { failed: true, kind: request.failure, text: reply };
        if (request.localOnly) return { localOnly:true, text:reply };
        if (settings.temporaryChat || request.signal.aborted || !request.canLog()) return reply;
    } finally {
        request.finish();
    }
    try {
        appendChatExchange(userText, reply);
    } catch (error) {
        console.error('写聊天记录失败:', error?.message || String(error));
    }
    return reply;
});

ipcMain.on("set-ignore-mouse-events", (_event, ignore, options = {}) => {
    if (!win || win.isDestroyed()) return;

    if (standbyMode) return;
    win.setIgnoreMouseEvents(Boolean(ignore), options);
});

// 拖拽由主进程轮询光标驱动，渲染层只报告按下 / 松开（见 window-motion.js）
ipcMain.on('drag-start', () => {
    windowMotion?.startDrag();
});

ipcMain.on('drag-end', () => {
    windowMotion?.stopDrag();
});

// 平时窗口不可聚焦，点蓝宝、拖蓝宝都不会把键盘焦点从编辑器抢走；只有要打字时才临时拿焦点
ipcMain.on('focus-input', () => {
    const target = activeWindow();
    if (!target) return;

    target.setFocusable(true);
    target.focus();
});

ipcMain.on('blur-input', () => {
    activeWindow()?.setFocusable(false);
});

ipcMain.on('open-context-menu', () => {
    const target = activeWindow();
    if (!target) return;

    Menu.buildFromTemplate(toMenuItems(
        buildContextMenuTemplate(settings, getMenuOptions()),
        handleMenuAction
    )).popup({ window: target });
});

ipcMain.on('copy-text', (_event, text) => {
    if (typeof text !== 'string' || !text) return;
    clipboard.writeText(text);
});

function resetConversation() {
    chatRequests.invalidateLog();
    invalidateMemoryContext();
}

function suppressCoffee() {
    return settings.memoryCare && !settings.temporaryChat && skipCoffeePrompt();
}

function memoryChanged() {
    sendToRenderer('memory-changed', { skipCoffee:suppressCoffee() });
    if (memoryWin && !memoryWin.isDestroyed()) memoryWin.webContents.send('memory-changed');
}

ipcMain.handle('memory-edit', (_, input) => {
    const result = editMemory(input);
    if (input.id) invalidateMemoryContext();
    memoryChanged();
    return result.id;
});
ipcMain.handle('memory-undo', (_, id) => {
    const ok = undoMemory(id);
    if (ok) invalidateMemoryContext();
    memoryChanged();
    return ok;
});
ipcMain.handle('memory-options', (event, key, value) => {
    if (event.sender !== memoryWin?.webContents) throw new Error('请通过管理记忆窗口操作');
    const keys = ['autoMemory', 'dateCare', 'memoryCare', 'temporaryChat'];
    if (keys.includes(key) && typeof value === 'boolean') applySettingsPatch({ [key]: value });
    return Object.fromEntries(keys.map(name => [name, settings[name]]));
});
ipcMain.handle('memory-erase', (event) => {
    if (event.sender !== memoryWin?.webContents) return false;
    resetConversation();
    clearMemories();
    clearChatLog();
    chatLogWin?.close();
    memoryChanged();
    return true;
});
function canShowCare(event) {
    const pet = activeWindow();
    return pet?.isVisible() && event.sender === pet.webContents && !settings.temporaryChat &&
        !standbyMode && !isDndActive() && powerMonitor.getSystemIdleTime() <= 90;
}

let lastReminderAt = 0;
function canOfferFollowUp() {
    // 刚补发过重要提醒时，留出处理时间，避免紧接着又问候。
    return settings.memoryCare && settings.talkFrequency !== 'off' && Date.now() - lastReminderAt >= 30 * 60000;
}

function nextCare() {
    const reminder = settings.dateCare && pendingCare();
    if (reminder) return reminder;
    return canOfferFollowUp() ? pendingFollowUp() : null;
}

ipcMain.handle('care-poll', event => canShowCare(event) ? nextCare() : null);
ipcMain.handle('care-shown', (event, item) => {
    if (!canShowCare(event) || !item) return false;
    const saved = item.kind === 'followUp'
        ? canOfferFollowUp() && !(settings.dateCare && pendingCare()) && updateFollowUp(item, false)
        : settings.dateCare && markCareShown(item);
    if (saved && item.kind !== 'followUp') lastReminderAt = Date.now();
    if (saved) memoryChanged();
    return saved;
});
ipcMain.handle('care-action', (event, item, action) => {
    const panel = event.sender === memoryWin?.webContents;
    if ((!panel && event.sender !== activeWindow()?.webContents) || !item) return false;
    if (item.kind === 'followUp' && !panel && action === 'manage') {
        openMemoryWindow();
        const target = memoryWin.webContents;
        const reveal = () => { if (!target.isDestroyed()) target.send('memory-reveal', item.id); };
        if (target.isLoading()) target.once('did-finish-load', reveal);
        else reveal();
        return true;
    }
    if (!panel && settings.temporaryChat) return false;
    const saved = item.kind === 'followUp'
        ? !panel && action === 'mute' && updateFollowUp(item, true)
        : (panel || settings.dateCare) && actOnCare(item, action, new Date(), panel);
    if (saved) memoryChanged();
    return saved;
});

ipcMain.handle('list-memories', () => listMemories());
ipcMain.handle('delete-memory-by-id', (_event, id) => { const result = deleteMemoryById(id); if (result) invalidateMemoryContext(); memoryChanged(); return result; });
ipcMain.handle('toggle-memory-pin', (_event, id) => { const result = toggleMemoryPinById(id); memoryChanged(); return result; });

// 渲染层量出来的高度是页面里的 CSS 像素，要乘上缩放才是真实的窗口高度
ipcMain.on('set-window-height', (_event, cssHeight) => {
    const target = activeWindow();
    if (!target) return;
    if (standbyMode) return; // 待命模式窗口是小头像，别按气泡高度改大小

    const baseHeight = DEFAULT_WINDOW_HEIGHT * settings.scale;
    const nextHeight = Math.max(baseHeight, Math.round(Number(cssHeight) * settings.scale));
    if (!Number.isFinite(nextHeight)) return;

    const currentBounds = target.getBounds();
    const display = screen.getDisplayMatching(currentBounds);
    const maxHeight = display.workArea.height;
    const boundedHeight = Math.min(nextHeight, maxHeight);
    const bottomEdge = currentBounds.y + currentBounds.height;
    const nextY = Math.max(display.workArea.y, bottomEdge - boundedHeight);

    if (currentBounds.height === boundedHeight && currentBounds.y === nextY) return;

    target.setBounds({
        x: currentBounds.x,
        y: nextY,
        width: currentBounds.width,
        height: boundedHeight
    });
});

// 待命模式：点小头像 = 回到正常模式
ipcMain.on('standby-restore', () => {
    setMode('normal');
});

ipcMain.handle('get-settings', () => ({ ...publicSettings(settings), skipCoffee:suppressCoffee(), contextVersion }));

// 页面重新加载后向主进程要一次当前的干活状态，工作牌才能接着显示
ipcMain.handle('get-work-status', () => workStatusService?.snapshot({ forBadge:true }) ?? idleWorkSnapshot());

function startMemoryCleanupWatcher() {
    cleanupMemory();
    setInterval(() => {
        cleanupMemory();
    }, MEMORY_CLEANUP_INTERVAL_MS);
}

// ==========================
// 窗口
// ==========================
// 每个窗口只许显示自己的那一页：页面里的跳转、重定向、新开窗口一律拦下（见 navigation-guard.js）。
// 以后要让聊天里的链接能点，得在守卫里显式放行，不能靠页面自己跳
function loadPage(target, fileName, options) {
    const guard = createNavigationGuard({
        entryPath: path.join(__dirname, fileName),
        onBlocked: ({ kind, url }) => console.error(`[navigation] 已拦截 ${kind}: ${url}`)
    });
    target.webContents.on('will-navigate', guard.handleWillNavigate);
    target.webContents.on('will-frame-navigate', guard.handleWillFrameNavigate);
    target.webContents.on('will-redirect', guard.handleWillRedirect);
    target.webContents.setWindowOpenHandler(guard.handleWindowOpen);
    return target.loadFile(fileName, options);
}

function createWindow() {
    const created = new BrowserWindow({
        width: Math.round(DEFAULT_WINDOW_WIDTH * settings.scale),
        height: Math.round(DEFAULT_WINDOW_HEIGHT * settings.scale),
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        hasShadow: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            zoomFactor: settings.scale
        }
    });

    // 不可聚焦 = 不抢键盘焦点；要打字时渲染层会通过 focus-input 临时拿焦点
    created.setFocusable(false);
    created.setIgnoreMouseEvents(false);
    applyFollowSpaces(created);
    restoreWindowPosition(created);
    loadPage(created, 'index.html');
    // Chromium 会按来源记住缩放，所以每次加载完都以设置为准
    created.webContents.on('did-finish-load', () => {
        if (created.isDestroyed()) return;
        created.webContents.setZoomFactor(standbyMode ? 1 : settings.scale);
        if (standbyMode) sendToRenderer('standby-changed', true);
    });
    created.on('closed', () => {
        if (win === created) win = null;
    });

    win = created;
    return created;
}

function startApp() {
    tightenConfigPermissions();
    try { require('./pet-backup').recover(app.getPath('userData')); }
    catch {
        dialog.showErrorBox('Blumi 恢复中断', '未能还原上次恢复前的数据。请检查磁盘空间和目录权限后重新打开 Blumi。');
        app.quit();
        return;
    }
    settings = loadStartupSettings();
    i18n = createI18n({ locale: normalizeLocale(app.getLocale()) });
    registerSetupIpc();
    if (!settings.setupCompleted) {
        openSetupWindow();
        return;
    }
    startPet();
}

// 首次点击完成和以后的正常启动共用同一个入口，向导期间不启动常驻服务。
function startPet() {
    if (petStarted || !settings.setupCompleted) return;
    petStarted = true;
    registerWindowIpc();
    const {createDesk, createJournal, createRecap} = require('./work-desk');
    const recap = createRecap();
    journal = createJournal();
    desk = createDesk({app, BrowserWindow, Menu, ipcMain, shell, clipboard, dialog, screen, loadPage, journal,
        owner: activeWindow, settingsOwner: () => settingsWin, service: () => workStatusService});

    // 有托盘之后默认不在程序坞和 ⌘Tab 里出现
    if (process.platform === 'darwin' && app.dock) {
        app.dock.hide();
    }

    // 开发模式下登记的会是 Electron 自己，所以只在打包后的 app 里同步开机自启
    if (app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: settings.openAtLogin });
    }

    createWindow();

    windowMotion = createWindowMotion({
        getWindow: () => win,
        screen,
        notify: (payload) => sendToRenderer('drag-motion', payload),
        onSettled: (pos) => {
            if (standbyMode) settings = saveSettings({ standbyPosition: { x: pos.x, y: pos.y } });
            else saveWindowPosition(pos);
        }
    });

    presenceMonitor = createPresenceMonitor({
        powerMonitor,
        getSystemIdleTime: () => powerMonitor.getSystemIdleTime(),
        getSettings: () => settings,
        // 每个周期都发一次，渲染层靠它重试被打断的动作
        onPresence: (presence) => {
            const text = recap.presence(presence, () => workStatusService?.snapshot().jobs.filter(j => !desk.silent(j)) || []);
            if (text && !isDndActive()) sendToRenderer('work-recap', text);
            sendToRenderer('presence-changed', presence);
        }
    });
    presenceMonitor.start();

    const hookPath = resolveHookScriptPath();
    tray = createTray({
        settings,
        visible: true,
        dnd: isDndActive(),
        standby: standbyMode,
        onAction: handleMenuAction
    });

    // 自动勿扰：全屏应用 / 玩游戏 / 锁屏时自动进入勿扰
    autoDndMonitor = createAutoDndMonitor({
        probe: createAutoDndProbe(),
        isEnabled: () => settings.autoDoNotDisturb !== false,
        onChange: (next) => {
            autoDnd = next;
            syncDndVisibility();
            // 渲染层的 doNotDisturb 也要跟着更新：不然自动勿扰退出后它还一直以为在勿扰，
            // 提示音会被一直静音（refreshTray 在 notifySettingsChanged 里）
            notifySettingsChanged();
        },
        log: (error) => console.error('自动勿扰探测失败:', error?.message || String(error))
    });
    autoDndMonitor.start();
    powerMonitor.on('lock-screen', () => autoDndMonitor?.setLocked(true));
    powerMonitor.on('unlock-screen', () => autoDndMonitor?.setLocked(false));
    powerMonitor.on('suspend', () => autoDndMonitor?.setLocked(true));
    powerMonitor.on('resume', () => autoDndMonitor?.setLocked(false));
    // 同步启动时的自动勿扰状态。
    syncDndVisibility();

    // AI 干活状态联动：接收器只监听本机回环地址，状态变化和播报都转给渲染层去表演
    workStatusService = createWorkStatusService({
        dataDir: app.getPath('userData'),
        hookPath,
        onMetric: job => {
            journal.record(job);
            if (!desk.silent(job)) recap.record(job);
        },
        onUpdate: (snapshot) => {
            desk.update(snapshot);
            sendToRenderer('work-status', snapshot);
        },
        onAnnouncement: (announcement) => {
            if (desk.silent(announcement.job)) return;
            sendToRenderer('work-announcement', announcement);
            maybeNotifyWorkAnnouncement(announcement);
        },
        log: (message) => console.error(message)
    });
    syncWorkStatus().catch((error) => {
        // 启动失败（比如数据目录写不进去）不该拖垮整个蓝宝，记下来就好
        console.error('AI 干活状态联动启动失败:', error);
    });

    // 自动更新：只有打包后的版本才会真的检查，开发模式直接跳过
    try {
        const { autoUpdater } = require('electron-updater');
        updater = createUpdateChecker({
            app,
            autoUpdater,
            openDownloads: process.platform === 'darwin' || process.env.PORTABLE_EXECUTABLE_FILE
                ? () => shell.openExternal('https://darksideamber-arch.github.io/lanbao-pet/')
                    .catch(err => console.error('打开下载页失败', err.message))
                : undefined,
            notify: (title, body, options) => showNotice(title, body, { ...options, group: 'update' }),
            t: i18n.t,
            log: (message) => console.error(message)
        });
        updater.start();
    } catch (error) {
        console.error('自动更新初始化失败:', error?.message || error);
    }

    globalShortcut.register(TOGGLE_VISIBILITY_ACCELERATOR, togglePetVisibility);
    startMemoryCleanupWatcher();
    startReminderWatcher();
    startMouseTracking();
    if (pendingRole) presentRole(pendingRole);
}

// 转发脚本的位置：从源码运行时在项目的 hooks 目录里，打包后在资源目录里。找不到就只提供手动试用的命令
function resolveHookScriptPath() {
    const candidates = app.isPackaged
        ? [path.join(process.resourcesPath, 'hooks', 'lanbao-hook.sh')]
        : [path.join(__dirname, 'hooks', 'lanbao-hook.sh')];
    return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

// 按设置打开或关掉干活状态接收器。端口和令牌写在 config.local.json 里（见 config.example.json）
async function syncWorkStatus() {
    if (!workStatusService) return;

    const localConfig = loadLocalConfig();
    if (settings.workStatus) {
        await workStatusService.start({
            codexLocalActivity: settings.codexLocalActivity,
            port: normalizeStatusPort(getConfigValue('workStatusPort', 'LANBAO_STATUS_PORT', localConfig)),
            token: normalizeStatusToken(getConfigValue('workStatusToken', 'LANBAO_STATUS_TOKEN', localConfig))
        });
    } else {
        await workStatusService.stop();
    }
    refreshTray();
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings-changed', publicSettings(settings));
}

// 未完成时再次打开应用只能回到当前向导，不能绕过向导唤出桌宠。
function focusPendingSetup() {
    if (petStarted || !setupWin || setupWin.isDestroyed()) return;
    setupWin.show();
    setupWin.focus();
}
app.on('second-instance', (_event, argv = []) => {
    const file = argv.find(arg => path.isAbsolute(arg) && /\.blumi$/i.test(arg));
    if (file) return presentRole(file);
    if (petStarted) showPet();
    else focusPendingSetup();
});
app.on('activate', focusPendingSetup);

app.on('will-quit', () => {
    journal?.flush();
    globalShortcut.unregisterAll();
    presenceMonitor?.stop();
    windowMotion?.stop();
    // 状态文件先同步删掉，接收器随后关闭
    workStatusService?.stop();
    updater?.stop();
    tray?.destroy();
    tray = null;
});

if (hasSingleInstanceLock) {
    app.whenReady().then(startApp);
} else {
    app.quit();
}
