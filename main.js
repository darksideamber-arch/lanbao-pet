const { app, BrowserWindow, Menu, Notification, clipboard, globalShortcut, ipcMain, powerMonitor, screen, shell } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
    MEMORY_CLEANUP_INTERVAL_MS,
    addMemory,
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
    classifyChatError,
    extractAssistantText,
    extractSseData,
    fetchWithResponseTimeout,
    normalizeBaseUrl,
    parseJsonSafely,
    resolveOpenClawRouting,
    sanitizeAssistantReply
} = require('./openclaw');
const { buildSystemPrompt, getPersona } = require('./personas');
const { loadSettings, normalizeSettings, saveSettings } = require('./settings');
const { listSoundCategories } = require('./sounds');
const { listSkins, ensureSkinDir } = require('./skins');
const { createUpdateChecker } = require('./updater');
const { createI18n, normalizeLocale } = require('./locales/i18n');
const { createPresenceMonitor } = require('./presence');
const { createWindowMotion } = require('./window-motion');
const {
    TOOL_LABELS,
    describeWorkSnapshot,
    idleWorkSnapshot,
    normalizeStatusPort,
    normalizeStatusToken
} = require('./work-status');
const { createWorkStatusService } = require('./work-status-service');
const { HOOK_TOOLS, inspectAllHookStatuses, inspectHookStatus, installHook, uninstallHook } = require('./hook-installer');
const { ACTIONS, DIRECT_MODEL_OPTIONS, TOGGLE_VISIBILITY_ACCELERATOR, buildContextMenuTemplate } = require('./menus');
const { createTray, toMenuItems } = require('./tray');
const { createAutoDndMonitor, createAutoDndProbe } = require('./auto-dnd');
const { appendChatExchange, clearChatLog, loadChatLog } = require('./chat-log');

let win;
let memoryWin = null;
let setupWin = null;
let guideWin = null;
let settingsWin = null;
let chatLogWin = null;
let hiddenChipWin = null;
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

// 当前选中的皮肤（皮肤工坊）各状态的图片 URL；没选或找不到就是 null（用默认蓝宝）
function activeSkinStates(skinId) {
    if (!skinId) return null;
    const found = listSkins(skinsDir()).find((skin) => skin.id === skinId);
    return found ? { ...found.states } : null;
}

function publicSettings(nextSettings) {
    const { scale, doNotDisturb, petName, petForm, skinId, soundEnabled, soundVolume, soundPicks } = nextSettings;
    return {
        scale,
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
    const target = activeWindow();
    if (!target) return;

    if (isDndActive()) {
        if (target.isVisible()) {
            hiddenByDnd = true;
            target.hide();
            refreshTray();
        }
        syncHiddenChip();
        return;
    }

    if (hiddenByDnd) {
        hiddenByDnd = false;
        if (!standbyMode) {
            target.show();
            refreshTray();
        }
    }
    syncHiddenChip();
}

// 蓝宝被藏起来时（勿扰 / 手动隐藏 / ⌘⇧9）在屏幕右上角挂一个小蓝宝“小图标”：
// macOS 菜单栏图标多了会被刘海/系统藏掉（用户找不到月亮），这个悬浮小图标更稳。
// 点它 = 退出勿扰，把蓝宝叫回来。
const HIDDEN_CHIP_WIDTH = 56;
const HIDDEN_CHIP_HEIGHT = 56;

function hiddenChipBounds() {
    const area = screen.getPrimaryDisplay().workArea;
    // 默认右上角、菜单栏正下方；拖过之后就记住位置
    let x = area.x + area.width - HIDDEN_CHIP_WIDTH - 12;
    let y = area.y + 2;
    const saved = settings.standbyPosition;
    if (saved) {
        x = Math.min(Math.max(saved.x, area.x), area.x + area.width - HIDDEN_CHIP_WIDTH);
        y = Math.min(Math.max(saved.y, area.y), area.y + area.height - HIDDEN_CHIP_HEIGHT);
    }
    return {
        width: HIDDEN_CHIP_WIDTH,
        height: HIDDEN_CHIP_HEIGHT,
        x: Math.round(x),
        y: Math.round(y)
    };
}

// 隐藏模式：只在右上角菜单栏下方留一个小小的蓝宝脸（很不起眼，但点得到）
const HIDDEN_BADGE_SIZE = 24;

function hiddenBadgeBounds() {
    const area = screen.getPrimaryDisplay().workArea;
    return {
        width: HIDDEN_BADGE_SIZE,
        height: HIDDEN_BADGE_SIZE,
        x: Math.round(area.x + area.width - HIDDEN_BADGE_SIZE - 12),
        y: 2
    };
}

function ensureHiddenChipWindow() {
    if (hiddenChipWin && !hiddenChipWin.isDestroyed()) return hiddenChipWin;

    hiddenChipWin = new BrowserWindow({
        ...hiddenChipBounds(),
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    hiddenChipWin.setAlwaysOnTop(true, 'screen-saver');
    hiddenChipWin.loadFile('hidden-chip.html');
    hiddenChipWin.on('closed', () => {
        hiddenChipWin = null;
    });
    return hiddenChipWin;
}

function syncHiddenChip() {
    const target = activeWindow();
    if (!target) return;

    if (target.isVisible()) {
        if (hiddenChipWin && !hiddenChipWin.isDestroyed()) hiddenChipWin.hide();
        return;
    }

    // 待命模式：可拖动的小头像（大一点的蓝宝上半身）
    // 隐藏模式（勿扰 / 「隐藏蓝宝」）：只剩一个 24px 的蓝宝脸小图标
    const isStandbyChip = isStandbyChipActive();

    const chip = ensureHiddenChipWindow();
    try {
        chip.setBounds(isStandbyChip ? hiddenChipBounds() : hiddenBadgeBounds());
    } catch (error) {
        // 显示器变化时坐标偶发异常，不影响主要功能
    }
    if (!chip.isVisible()) chip.showInactive();
    else chip.moveTop();
}

// ---- 待命小头像：拖动 / 点击恢复 ----
let chipDrag = null;
let chipPressed = false;

function beginChipDrag() {
    if (!hiddenChipWin || hiddenChipWin.isDestroyed() || chipDrag) return;

    const cursor = screen.getCursorScreenPoint();
    const bounds = hiddenChipWin.getBounds();
    const drag = {
        offsetX: cursor.x - bounds.x,
        offsetY: cursor.y - bounds.y,
        startX: cursor.x,
        startY: cursor.y,
        moved: false,
        timer: null
    };
    drag.timer = setInterval(() => {
        if (!hiddenChipWin || hiddenChipWin.isDestroyed()) return;
        const p = screen.getCursorScreenPoint();
        if (Math.abs(p.x - drag.startX) + Math.abs(p.y - drag.startY) > 4) drag.moved = true;
        hiddenChipWin.setBounds({
            x: Math.round(p.x - drag.offsetX),
            y: Math.round(p.y - drag.offsetY),
            width: HIDDEN_CHIP_WIDTH,
            height: HIDDEN_CHIP_HEIGHT
        });
    }, 16);
    chipDrag = drag;
}

function endChipDrag() {
    if (!chipDrag) return;
    clearInterval(chipDrag.timer);
    const moved = chipDrag.moved;
    chipDrag = null;

    if (!moved) {
        restoreFromHiddenChip();
        return;
    }

    const bounds = hiddenChipWin.getBounds();
    settings = saveSettings({ standbyPosition: { x: bounds.x, y: bounds.y } });
    notifySettingsChanged();
}

function restoreFromHiddenChip() {
    // 点小头像 / 小脸：退出勿扰（自动勿扰也一起关掉）、退出待命，把蓝宝叫回来
    settings = saveSettings({ doNotDisturb: false });
    if (autoDnd.active && settings.autoDoNotDisturb) {
        settings = saveSettings({ autoDoNotDisturb: false });
        autoDndMonitor?.refresh();
    }
    standbyMode = false;
    showPet();
    notifySettingsChanged();
    syncHiddenChip();
}

// 待命模式的小头像：手动勿扰时不显示（自动勿扰不影响待命模式——它就是给“正在全屏阅读”用的）
function isStandbyChipActive() {
    return standbyMode && !settings.doNotDisturb;
}

function setStandbyMode(enabled) {
    standbyMode = Boolean(enabled);

    if (standbyMode) {
        hiddenByDnd = false;
        const target = activeWindow();
        if (target && target.isVisible()) target.hide();
    } else if (!isDndActive() && !isPetVisible()) {
        showPet();
    }

    refreshTray();
    syncHiddenChip();
}

function showSystemNotification(title, body, { onClick } = {}) {
    if (!Notification.isSupported()) return;
    const notice = new Notification({ title, body, silent: false });
    if (typeof onClick === 'function') notice.on('click', onClick);
    notice.show();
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
    showSystemNotification(title, body, { onClick: () => showPet() });
}

function fireReminder(kind) {
    const water = kind === 'water';
    const title = water ? '蓝宝提醒你喝水啦' : '起来动一动吧';
    const body = water
        ? '坐久了会累，去倒杯水休息一下喵～'
        : '蓝宝陪你去活动活动，扭扭脖子伸伸懒腰喵～';

    sendToRenderer('pet-reminder', { kind });
    showSystemNotification(title, body, { onClick: () => showPet() });
}

function startMouseTracking() {
    // 追鼠标：蓝宝的脸/身子会朝光标方向微微倾过去。拖拽 / 变身时渲染层自己会跳过。
    setInterval(() => {
        const target = activeWindow();
        if (!target || !target.isVisible()) return;
        const cursor = screen.getCursorScreenPoint();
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

        if (settings.waterIntervalMinutes > 0 && now - reminderLast.waterAt >= waterMs) {
            fireReminder('water');
            reminderLast.waterAt = now;
        }
        if (settings.sitIntervalMinutes > 0 && now - reminderLast.sitAt >= sitMs) {
            fireReminder('sit');
            reminderLast.sitAt = now;
        }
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
    syncHiddenChip();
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
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        if (fs.existsSync(examplePath)) {
            fs.copyFileSync(examplePath, targetPath);
        } else {
            fs.writeFileSync(targetPath, '{}\n', 'utf8');
        }
    }
    shell.openPath(targetPath);
}

function updateDirectModel(model) {
    const targetPath = resolveEditableConfigPath();
    if (!fs.existsSync(targetPath)) return;

    try {
        const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
        parsed.apiModel = String(model || '').trim();
        fs.writeFileSync(targetPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
        showSystemNotification('已切换模型', `当前对话模型已切换为 ${parsed.apiModel}`);
        refreshTray();
    } catch (error) {
        console.error('切换模型失败:', error);
        showSystemNotification('切换模型失败', error?.message || String(error));
    }
}

function openMemoryWindow() {
    if (memoryWin && !memoryWin.isDestroyed()) {
        memoryWin.show();
        memoryWin.focus();
        return;
    }

    memoryWin = new BrowserWindow({
        width: 460,
        height: 520,
        title: '蓝宝记忆管理',
        resizable: true,
        minimizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    memoryWin.loadFile('memory-manager.html');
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
    guideWin.loadFile('guide.html');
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
        title: '蓝宝设置',
        resizable: true,
        minimizable: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });
    settingsWin.setMenuBarVisibility(false);
    settingsWin.loadFile('settings.html');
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
    chatLogWin.loadFile('chat-history.html');
    chatLogWin.on('closed', () => {
        chatLogWin = null;
    });
}

// 设置窗口用的一份完整状态（不含任何密钥）
function settingsWindowState() {
    const hookStatuses = inspectAllHookStatuses();
    return {
        settings: { ...settings },
        version: app.getVersion(),
        packaged: app.isPackaged,
        autoDnd: { active: autoDnd.active, reasons: autoDnd.reasons.slice() },
        directModel: currentDirectModel(),
        directModelOptions: DIRECT_MODEL_OPTIONS.slice(),
        hookTools: HOOK_TOOLS.map((tool) => ({
            tool,
            label: TOOL_LABELS[tool] || tool,
            installed: hookStatuses[tool] === true
        })),
        hookAvailable: Boolean(resolveHookScriptPath()),
        statusPort: workStatusService?.info().port ?? null,
        sounds: listSoundCategories(),
        skins: listSkins(skinsDir())
    };
}

// 设置窗口改设置：逐项走和菜单同一套副作用
function applySettingsPatch(patch) {
    if (!patch || typeof patch !== 'object') return;

    if ('scale' in patch) setScale(patch.scale);
    if ('idleSleepMinutes' in patch) {
        settings = saveSettings({ idleSleepMinutes: patch.idleSleepMinutes });
        notifySettingsChanged();
    }
    if ('petForm' in patch) {
        // 「性格」和形态是绑定的：换性格 = 换默认形态（渲染层收到 settings-changed 后会跟着换）
        settings = saveSettings({ petForm: patch.petForm });
        notifySettingsChanged();
    }
    if ('doNotDisturb' in patch) {
        settings = saveSettings({ doNotDisturb: patch.doNotDisturb === true });
        syncDndVisibility();
        notifySettingsChanged();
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
    if ('workNotify' in patch) {
        settings = saveSettings({ workNotify: patch.workNotify === true });
        notifySettingsChanged();
    }
    if ('reminderEnabled' in patch) {
        settings = saveSettings({ reminderEnabled: patch.reminderEnabled === true });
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
    if ('skinId' in patch) {
        settings = saveSettings({ skinId: patch.skinId });
        notifySettingsChanged();
    }
}

function registerWindowIpc() {
    ipcMain.handle('settings-window-state', () => settingsWindowState());
    ipcMain.handle('settings-window-set', (_event, patch) => {
        applySettingsPatch(patch);
        return settingsWindowState();
    });
    ipcMain.handle('settings-window-action', (_event, action, value) => {
        const allowed = new Set([
            ACTIONS.openGuide,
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
        handleMenuAction(action, value);
        return { ok: true };
    });
    ipcMain.handle('open-skins-folder', () => {
        const dir = ensureSkinDir(skinsDir());
        shell.openPath(dir);
        return { ok: true, dir };
    });

    ipcMain.handle('chat-log-list', () => loadChatLog());
    ipcMain.handle('chat-log-clear', () => {
        clearChatLog();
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
    return Boolean(hasToken && cfg.baseUrl);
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
    setupWin.loadFile('setup.html');
    setupWin.on('closed', () => {
        setupWin = null;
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
            error: status.error || ''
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
            setupCompleted: Boolean(settings.setupCompleted),
            tools: describeToolsForSetup(),
            configPath: resolveEditableConfigPath()
        };
    });

    // 向导「提示音」页：列出 7 个场景 + 当前选的音色（页面上点 🔊 试听）
    ipcMain.handle('setup-get-sounds', () => ({
        categories: listSoundCategories(),
        picks: settings.soundPicks || {},
        volume: settings.soundVolume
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
    ipcMain.handle('setup-save-config', (_event, payload) => {
        const targetPath = resolveEditableConfigPath();
        const baseUrl = normalizeBaseUrl(String(payload?.apiBaseUrl || '').trim());
        const apiKey = String(payload?.apiKey || '').trim();
        const apiModel = String(payload?.apiModel || '').trim();

        let data = {};
        if (fs.existsSync(targetPath)) {
            try {
                data = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
            } catch (error) {
                data = {};
            }
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            data = {};
        }

        data.apiBaseUrl = baseUrl;
        // 输入框里留空 = 保持已经保存的 Key（placeholder 也是这么写的），别把钥匙抹掉
        if (apiKey) data.apiKey = apiKey;
        data.apiModel = apiModel;

        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
        refreshTray();
        return { ok: true, configured: Boolean(apiKey && baseUrl) };
    });

    ipcMain.handle('setup-test-connection', async (_event, payload) => {
        const baseUrl = normalizeBaseUrl(String(payload?.apiBaseUrl || '').trim());
        let apiKey = String(payload?.apiKey || '').trim();
        const apiModel = String(payload?.apiModel || '').trim();

        // 留空就试着用已经保存的 Key
        if (!apiKey) {
            try {
                apiKey = String(JSON.parse(fs.readFileSync(resolveEditableConfigPath(), 'utf8')).apiKey || '').trim();
            } catch (error) {
                apiKey = '';
            }
        }

        if (!baseUrl || !apiKey || !apiModel) {
            return { ok: false, kind: 'notConfigured', message: '请先把地址、Key、模型都填上再测' };
        }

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
            const res = await fetchWithResponseTimeout(url, init, 15000);
            if (!res.ok) {
                const text = await res.text();
                const failure = new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
                failure.status = res.status;
                throw failure;
            }
            const payloadJson = await res.json();
            const reply = extractAssistantText(payloadJson);
            return { ok: true, reply: reply || '连接正常，但模型没有返回文字' };
        } catch (error) {
            const kind = classifyChatError(error);
            return { ok: false, kind, message: error?.message || String(error) };
        }
    });

    ipcMain.handle('setup-detect-tools', () => describeToolsForSetup());

    ipcMain.handle('setup-install-tool', (_event, tool) => {
        const hookPath = resolveHookScriptPath();
        try {
            const result = installHook(tool, { hookPath });
            return { ok: true, tool, label: result.label, backupPath: result.backupPath || '' };
        } catch (error) {
            return { ok: false, tool, error: error?.message || String(error) };
        }
    });

    ipcMain.handle('setup-finish', () => {
        settings = saveSettings({ setupCompleted: true });
        return { ok: true };
    });

    // 向导里点「查看完整使用指南」：不关闭向导，另开一个指南窗口
    ipcMain.handle('setup-open-guide', () => {
        openGuideWindow();
        return { ok: true };
    });
}

function focusWorkTool({ source = '' } = {}) {
    if (process.platform !== 'darwin') return;

    const normalized = String(source || '').toLowerCase();
    const candidates = [];
    if (normalized.includes('workbuddy')) candidates.push('WorkBuddy');
    if (normalized.includes('deepseek') || normalized.includes('terminal')) candidates.push('iTerm', 'Warp', 'Terminal');
    if (normalized.includes('codex') || normalized.includes('claude')) {
        candidates.push('Cursor', 'Visual Studio Code', 'iTerm', 'Warp', 'Terminal');
    } else {
        candidates.push('Cursor', 'Visual Studio Code', 'Terminal');
    }

    const unique = [...new Set(candidates)];
    const tryNext = (index) => {
        if (index >= unique.length) return;
        execFile('open', ['-a', unique[index]], (error) => {
            if (error) tryNext(index + 1);
        });
    };
    tryNext(0);
}

function notifySettingsChanged() {
    const payload = publicSettings(settings);
    sendToRenderer('settings-changed', payload);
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
    hiddenByDnd = false;
    standbyMode = false;
    const target = activeWindow() || createWindow();
    target.show();
    refreshTray();
}

function hidePet() {
    const target = activeWindow();
    if (!target) return;

    hiddenByDnd = false;
    standbyMode = false;
    target.hide();
    refreshTray();
}

function togglePetVisibility() {
    if (isPetVisible()) {
        hidePet();
    } else {
        showPet();
    }
}

// 窗口跟着缩放：保持底边（脚）和水平中心不动
function applyScale(previousScale) {
    const target = activeWindow();
    if (!target) return;

    const bounds = target.getBounds();
    const workArea = screen.getDisplayMatching(bounds).workArea;
    const width = Math.round(DEFAULT_WINDOW_WIDTH * settings.scale);
    const height = Math.round((bounds.height / previousScale) * settings.scale);
    const x = Math.round(bounds.x + bounds.width / 2 - width / 2);
    const y = Math.round(bounds.y + bounds.height - height);

    target.webContents.setZoomFactor(settings.scale);
    target.setBounds({
        x: Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - width),
        y: Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - height),
        width,
        height
    });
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
    if (!workStatusService) return;

    workDemoBypassUntil = Date.now() + 16000;
    clearTimeout(workDemoRevealTimer);

    const target = activeWindow();
    let revealedForDemo = false;
    if (isDndActive()) {
        if (target && !target.isVisible()) {
            target.show();
            revealedForDemo = true;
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

    workStatusService.runDemo();
    if (revealedForDemo) refreshTray();
}

function handleMenuAction(action, value) {
    switch (action) {
        case ACTIONS.toggleVisibility:
            togglePetVisibility();
            break;
        case ACTIONS.cycleForm:
            sendToRenderer('context-action', { action });
            break;
        case ACTIONS.toggleStandby:
            setStandbyMode(!standbyMode);
            break;
        case ACTIONS.toggleDoNotDisturb:
            settings = saveSettings({ doNotDisturb: !settings.doNotDisturb });
            syncDndVisibility();
            notifySettingsChanged();
            break;
        case ACTIONS.toggleHookInstall: {
            const hookPath = resolveHookScriptPath();
            try {
                const status = inspectHookStatus(value);
                if (status.installed) {
                    const result = uninstallHook(value);
                    showSystemNotification('蓝宝已移除接入', `已从 ${result.label} 移除蓝宝 Hook`);
                } else {
                    const result = installHook(value, { hookPath });
                    const backupHint = result.backupPath ? '（已自动备份原配置）' : '';
                    showSystemNotification('蓝宝已一键接入', `${result.label} 配置已更新${backupHint}`);
                }
            } catch (error) {
                console.error('一键接入工具失败:', error);
                showSystemNotification('蓝宝接入失败', error?.message || String(error));
            }
            refreshTray();
            break;
        }
        case ACTIONS.runWorkDemo:
            runWorkDemo();
            break;
        case ACTIONS.copyWorkStatusSetup:
            clipboard.writeText(workStatusService?.buildSetupText() || '');
            break;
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
        case ACTIONS.openSettings:
            openSettingsWindow();
            break;
        case ACTIONS.openChatLog:
            openChatLogWindow();
            break;
        case ACTIONS.checkUpdates:
            if (!updater?.checkNow()) {
                showSystemNotification(i18n.t('updater.unavailableTitle'), i18n.t('updater.unavailableBody'));
            }
            break;
        case ACTIONS.setDirectModel:
            updateDirectModel(value);
            break;
        case ACTIONS.quit:
            app.quit();
            break;
        default:
            break;
    }
}

function loadLocalConfig() {
    const candidatePaths = [
        path.join(__dirname, 'config.local.json')
    ];

    try {
        candidatePaths.unshift(path.join(app.getPath('userData'), 'config.local.json'));
    } catch (error) {
        // app 尚未 ready 时退回源码目录配置。
    }

    for (const configPath of candidatePaths) {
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

async function askOpenClawStream(messages, onPartial, options = {}) {
    const openclawConfig = getOpenClawConfig();
    const { url, init } = buildOpenClawChatRequest(openclawConfig, messages, {
        stream: true,
        ...options
    });
    const res = await fetchWithResponseTimeout(url, init, openclawConfig.requestTimeoutMs);

    if (!res.ok) {
        const responseText = await res.text();
        const failure = new Error(`OpenClaw 请求失败: ${res.status} ${responseText.slice(0, 300)}`);
        failure.status = res.status;
        throw failure;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (contentType.includes('application/json')) {
        const payload = await res.json();
        return extractAssistantText(payload);
    }

    if (!contentType.includes('text/event-stream') || !res.body) {
        const rawText = await res.text();
        const payload = parseJsonSafely(rawText);

        if (payload) {
            return extractAssistantText(payload);
        }

        throw new Error(`OpenClaw 返回了非预期内容: ${contentType || 'unknown'}`);
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let reply = '';

    for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');

        while (buffer.includes('\n\n')) {
            const boundaryIndex = buffer.indexOf('\n\n');
            const rawBlock = buffer.slice(0, boundaryIndex);
            buffer = buffer.slice(boundaryIndex + 2);

            const data = extractSseData(rawBlock);
            if (!data) continue;
            if (data === '[DONE]') return reply;

            const payload = parseJsonSafely(data);
            if (!payload) continue;

            const delta = payload?.choices?.[0]?.delta?.content;
            if (!delta) continue;

            reply += delta;
            onPartial?.(sanitizeAssistantReply(reply));
        }
    }

    return sanitizeAssistantReply(reply);
}

// ==========================
// ⭐ 核心：AI对话
// ==========================
// formId 是渲染层当前的形态，决定用哪套人设
async function produceChatResponse(_event, userText, chatHistory, formId) {
    if (typeof userText !== "string") {
        console.error("userText 类型错误:", userText);
        return "你在跟我玩什么抽象输入？";
    }

    const safeHistory = normalizeChatHistory(chatHistory);

    if (shouldForgetUserText(userText)) {
        const forgetTarget = extractForgetMemoryTarget(userText) || getForgetFallbackTarget(safeHistory);

        if (!forgetTarget) {
            return '你得告诉我想让我忘掉哪件事，不然我都不知道该删哪段工伤记忆。';
        }

        const removedEntries = forgetMemory(forgetTarget);
        if (!removedEntries.length) {
            return '这事我这边好像本来就没记住。';
        }

        if (removedEntries.length === 1) {
            return `行吧，我把“${removedEntries[0].content}”忘掉了。`;
        }

        return `行吧，相关的 ${removedEntries.length} 条记忆我都清掉了。`;
    }

    if (shouldPinUserText(userText)) {
        const pinTarget = extractPinMemoryTarget(userText) || getForgetFallbackTarget(safeHistory);

        if (!pinTarget) {
            return '你得告诉我想让我长期记住哪件事，不然我也不知道该把什么钉在脑门上。';
        }

        const pinnedEntry = pinMemory(pinTarget);
        if (!pinnedEntry) {
            return '这事我没钉住，你再说清楚一点。';
        }

        return `记住了，我会把“${pinnedEntry.content}”当长期记忆。`;
    }

    // 自动记住：符合身份/偏好/习惯/近况句式的消息会记一条（会过期）；「记住：xxx」则置顶长期记
    if (shouldRememberUserText(userText)) {
        addMemory(userText);
    }

    const persona = getPersona(formId || settings.petForm);
    const personalize = (text) => String(text || '').replaceAll('蓝宝', settings.petName);

    try {
        const memoryContext = normalizeMemoryContext(searchMemory(userText));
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

        const reply = await askOpenClawStream(requestMessages, (partialReply) => {
            _event.sender.send('chat-response-chunk', partialReply);
        });
        return personalize(reply) || personalize(persona.replies.brainDead);
    } catch (error) {
        // 失败分四类，回的话也不一样：没配 key、key 不对、超时、真连不上
        const kind = classifyChatError(error);
        console.error(`聊天失败（${kind}）:`, error?.message || String(error));
        const replyKey = {
            notConfigured: 'notConfigured',
            authFailed: 'authFailed',
            timeout: 'timeout',
            network: 'networkDown'
        }[kind] || 'networkDown';
        return personalize(persona.replies[replyKey] || persona.replies.networkDown);
    }
}

// 外层包一圈：不管回复是成功、兜底还是“记住了/忘掉了”这类指令，都记进聊天记录
ipcMain.handle("get-response", async (event, userText, chatHistory, formId) => {
    const reply = await produceChatResponse(event, userText, chatHistory, formId);
    try {
        appendChatExchange(userText, reply);
    } catch (error) {
        console.error('写聊天记录失败:', error?.message || String(error));
    }
    return reply;
});

ipcMain.on("set-ignore-mouse-events", (_event, ignore, options = {}) => {
    if (!win || win.isDestroyed()) return;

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

ipcMain.on('focus-work-tool', (_event, payload) => {
    focusWorkTool(payload || {});
});

ipcMain.handle('list-memories', () => listMemories());
ipcMain.handle('delete-memory-by-id', (_event, id) => deleteMemoryById(id));
ipcMain.handle('toggle-memory-pin', (_event, id) => toggleMemoryPinById(id));

// 渲染层量出来的高度是页面里的 CSS 像素，要乘上缩放才是真实的窗口高度
ipcMain.on('set-window-height', (_event, cssHeight) => {
    const target = activeWindow();
    if (!target) return;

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

ipcMain.handle('hidden-chip-restore', () => {
    restoreFromHiddenChip();
    return { ok: true, dnd: isDndActive() };
});

ipcMain.on('chip-pointer-down', () => {
    if (isStandbyChipActive()) beginChipDrag();
    else chipPressed = true;
});

ipcMain.on('chip-pointer-up', () => {
    if (chipDrag) {
        endChipDrag();
        return;
    }
    if (chipPressed) {
        chipPressed = false;
        restoreFromHiddenChip();
    }
});

ipcMain.handle('get-settings', () => publicSettings(settings));

// 页面重新加载后向主进程要一次当前的干活状态，工作牌才能接着显示
ipcMain.handle('get-work-status', () => workStatusService?.snapshot() ?? idleWorkSnapshot());

function startMemoryCleanupWatcher() {
    cleanupMemory();
    setInterval(() => {
        cleanupMemory();
    }, MEMORY_CLEANUP_INTERVAL_MS);
}

// ==========================
// 窗口
// ==========================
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
    created.loadFile('index.html');
    // Chromium 会按来源记住缩放，所以每次加载完都以设置为准
    created.webContents.on('did-finish-load', () => {
        if (!created.isDestroyed()) created.webContents.setZoomFactor(settings.scale);
    });
    created.on('closed', () => {
        if (win === created) win = null;
    });

    win = created;
    return created;
}

function startApp() {
    settings = loadSettings();
    i18n = createI18n({ locale: normalizeLocale(app.getLocale()) });
    registerSetupIpc();
    registerWindowIpc();

    // 有托盘之后默认不在程序坞和 ⌘Tab 里出现
    if (process.platform === 'darwin' && app.dock) {
        app.dock.hide();
    }

    // 开发模式下登记的会是 Electron 自己，所以只在打包后的 app 里同步开机自启
    if (app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: settings.openAtLogin });
    }

    createWindow();

    // 第一次运行（还没配置过 API、也没跳过向导）时，弹出桌宠向导；配好的老用户不打扰
    if (!settings.setupCompleted && !isApiConfigured()) {
        openSetupWindow();
    }

    windowMotion = createWindowMotion({
        getWindow: () => win,
        screen,
        notify: (payload) => sendToRenderer('drag-motion', payload),
        onSettled: (pos) => saveWindowPosition(pos)
    });

    presenceMonitor = createPresenceMonitor({
        powerMonitor,
        getSystemIdleTime: () => powerMonitor.getSystemIdleTime(),
        getSettings: () => settings,
        // 每个周期都发一次，渲染层靠它重试被打断的动作
        onPresence: (presence) => sendToRenderer('presence-changed', presence)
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
    // 启动时就是勿扰：直接把蓝宝藏好
    syncDndVisibility();

    // AI 干活状态联动：接收器只监听本机回环地址，状态变化和播报都转给渲染层去表演
    workStatusService = createWorkStatusService({
        dataDir: app.getPath('userData'),
        hookPath,
        onUpdate: (snapshot) => sendToRenderer('work-status', snapshot),
        onAnnouncement: (announcement) => {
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
            notify: (title, body, options) => showSystemNotification(title, body, options),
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
            port: normalizeStatusPort(getConfigValue('workStatusPort', 'LANBAO_STATUS_PORT', localConfig)),
            token: normalizeStatusToken(getConfigValue('workStatusToken', 'LANBAO_STATUS_TOKEN', localConfig))
        });
    } else {
        await workStatusService.stop();
    }
    refreshTray();
}

// 再开一次：把已有的蓝宝叫出来
app.on('second-instance', () => showPet());

app.on('will-quit', () => {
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
