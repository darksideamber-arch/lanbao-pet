const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('喝水和活动只显示 Blumi 文字横幅，气泡也没有旧名', async () => {
    const html = read('renderer/reminder.html');
    assert.match(html, /<strong>Blumi<\/strong>/);
    assert.doesNotMatch(html, /蓝宝|<(?:img|svg|script)\b|url\(/i);
    for (const kind of ['water', 'sit', 'both']) assert.ok(html.includes('id="' + kind + '"'));
    const { FORM_ORDER, getForm } = await import('../renderer/forms.mjs');
    for (const id of FORM_ORDER) {
        const { remindWater, remindSit } = getForm(id).lines;
        for (const line of [...(remindWater || []), ...(remindSit || [])]) assert.doesNotMatch(line, /蓝宝/);
    }
});

test('喝水与久坐同时到点只弹一个横幅，保留两种气泡，勿扰或关闭时不弹', () => {
    const main = read('main.js');
    const watcher = main.slice(main.indexOf('function startReminderWatcher()'), main.indexOf('function currentDirectModel()'));
    let tick, now = 0, quiet = false;
    const banners = [], speech = [];
    const settings = { reminderEnabled:true, waterIntervalMinutes:60, sitIntervalMinutes:45 };
    require('node:vm').runInNewContext(watcher + '\nstartReminderWatcher();', {
        settings, reminderLast: {}, Date: { now: () => now }, isDndActive: () => quiet,
        setInterval: fn => { tick = fn; },
        showReminderBanner: kind => banners.push(kind),
        sendToRenderer: (channel, { kind }) => {
            assert.equal(channel, 'pet-reminder');
            speech.push(kind);
        }
    });
    for (const minute of [45, 60, 90, 120, 135, 180]) {
        now = minute * 60000;
        tick();
    }
    quiet = true;
    now += 60 * 60000;
    tick();
    quiet = false;
    settings.reminderEnabled = false;
    tick();
    assert.deepEqual(banners, ['sit', 'water', 'sit', 'water', 'sit', 'both']);
    assert.deepEqual(speech, ['sit', 'water', 'sit', 'water', 'sit', 'water', 'sit']);
});

test('设置窗口三件套存在，并打进包里', () => {
    for (const file of ['settings.html', 'settings.css', 'settings-window.js']) {
        assert.ok(fs.existsSync(path.join(ROOT, file)), `缺文件 ${file}`);
    }
    const pkg = JSON.parse(read('package.json'));
    for (const file of ['settings.html', 'settings.css', 'settings-window.js']) {
        assert.ok(pkg.build.files.includes(file), `build.files 缺 ${file}`);
    }
    assert.match(read('settings.html'), /<script src="settings-window\.js">/, '页面要加载设置窗口脚本');
});

test('设置窗口的 IPC 通道和菜单入口都接上了', () => {
    const preload = read('preload.js');
    const main = read('main.js');
    const menus = read('menus.js');

    for (const channel of ['settings-window-state', 'settings-window-set', 'settings-window-action']) {
        assert.ok(preload.includes(`'${channel}'`), `preload 缺通道 ${channel}`);
        assert.ok(main.includes(`ipcMain.handle('${channel}'`), `主进程缺 handler ${channel}`);
    }
    assert.ok(main.includes('function openSettingsWindow()'), '要有开设置窗口的函数');
    assert.ok(main.includes('case ACTIONS.openSettings:'), '主进程要处理 openSettings');
    assert.ok(menus.includes('openSettings:'), '要有 openSettings action');
    assert.ok(menus.includes("label: '设置…'"), '菜单里要有「设置…」入口');
});

test('聊天记录窗口：页面、落盘、IPC 都在', () => {
    for (const file of ['chat-history.html', 'chat-history.css', 'chat-history.js', 'chat-log.js']) {
        assert.ok(fs.existsSync(path.join(ROOT, file)), `缺文件 ${file}`);
    }
    const pkg = JSON.parse(read('package.json'));
    for (const file of ['chat-history.html', 'chat-history.css', 'chat-history.js', 'chat-log.js']) {
        assert.ok(pkg.build.files.includes(file), `build.files 缺 ${file}`);
    }

    const main = read('main.js');
    const preload = read('preload.js');
    assert.ok(main.includes("ipcMain.handle('chat-log-list'"), '要有 chat-log-list');
    assert.ok(main.includes("ipcMain.handle('chat-log-clear'"), '要有 chat-log-clear');
    assert.ok(preload.includes("'chat-log-list'") && preload.includes("'chat-log-clear'"), 'preload 要放行聊天记录通道');
    assert.ok(main.includes('appendChatExchange('), '聊天回复要写进聊天记录');
    assert.ok(main.includes('function openChatLogWindow()'), '要有聊天记录窗口');
    assert.ok(main.includes('case ACTIONS.openChatLog:'), '主进程要处理 openChatLog');
});

test('勿扰 = 整个隐藏；自动勿扰接上全屏 / 游戏 / 锁屏', () => {
    const main = read('main.js');

    assert.ok(main.includes('function isDndActive()'), '要有一个“现在是不是勿扰”的判断');
    assert.ok(main.includes('function syncDndVisibility()'), '要有勿扰时隐藏 / 恢复的逻辑');
    assert.ok(main.includes('if (target.isVisible()) {\n            hiddenByDnd = true;'), '进入勿扰要藏起来并记住');
    assert.ok(main.includes('function createAutoDndMonitor(') || main.includes("require('./auto-dnd')"), '要接自动勿扰模块');
    assert.ok(main.includes("powerMonitor.on('lock-screen'"), '锁屏要能进自动勿扰');
    assert.ok(main.includes("powerMonitor.on('unlock-screen'"), '解锁要能退出自动勿扰');
    assert.ok(main.includes('autoDndMonitor.start()'), '要启动自动勿扰监控');
    assert.ok(main.includes('autoDoNotDisturb'), '要有自动勿扰开关');

    const settingsHtml = read('settings.html');
    assert.ok(settingsHtml.includes('id="chk-autoDoNotDisturb"'), '自动勿扰开关在设置窗口里');

    const onChangeBlock = main.slice(main.indexOf('autoDndMonitor = createAutoDndMonitor'), main.indexOf('autoDndMonitor.start()'));
    assert.ok(onChangeBlock.includes('notifySettingsChanged()'), '自动勿扰状态变化要通知渲染层，不然 doNotDisturb 会一直卡在 true');
});

test('勿扰时给「发送测试状态」开例外', () => {
    const main = read('main.js');
    assert.ok(main.includes('workDemoBypassUntil'), '要有测试例外的时间窗');
    assert.ok(main.includes('function runWorkDemo()'), '要有测试状态入口');
    assert.match(main, /function maybeNotifyWorkAnnouncement[\s\S]*?isDndActive\(\) && Date\.now\(\) > workDemoBypassUntil/,
        '勿扰要静音通知，但测试例外放行');
});

test('浅色模式卡片描边加深；工作牌多任务清单限高可滚动', () => {
    const html = read('index.html');
    const lightBlock = html.slice(html.indexOf(':root {'), html.indexOf('@media (prefers-color-scheme: dark)'));
    assert.match(lightBlock, /--card-edge:\s*rgba\(29, 29, 31, 0\.2\d?\)/, '浅色描边要比原来的 0.12 深');

    const multiList = html.match(/\.work-badge\.is-multi \.work-badge-list\s*\{[^}]*\}/)[0];
    assert.match(multiList, /max-height:\s*\d+px/, '多任务清单要限高');
    assert.match(multiList, /overflow-y:\s*auto/, '多任务清单要能滚');
});

test('原来在托盘里的设置都搬进了设置窗口', () => {
    const html = read('settings.html');
    const js = read('settings-window.js');
    const main = read('main.js');

    for (const id of ['sel-directModel', 'hook-list', 'btn-copy-setup', 'btn-clear-chat',
        'chk-openAtLogin', 'sel-idleSleep', 'chk-doNotDisturb', 'chk-autoDoNotDisturb',
        'chk-followSpaces', 'chk-workStatus', 'chk-workNotify']) {
        assert.ok(html.includes(`id="${id}"`), `设置窗口里缺 ${id}`);
    }
    for (const action of ['set-direct-model', 'toggle-hook-install', 'copy-work-status-setup', 'clear-chat']) {
        assert.ok(js.includes(action), `设置窗口要能触发 ${action}`);
    }

    assert.ok(main.includes('hookTools:'), 'settingsWindowState 要下发工具接入状态');
    assert.ok(main.includes('directModel: currentDirectModel()'), '要下发当前模型');
    assert.match(main, /ipcMain\.handle\('settings-window-action', \(_event, action, value\)/, '设置窗口动作要能带 value');
});

test('设置窗口有「提示音」：总开关、音量、每类音色可选可试听', () => {
    const html = read('settings.html');
    const js = read('settings-window.js');
    const main = read('main.js');

    for (const id of ['chk-soundEnabled', 'rng-soundVolume', 'sound-volume-value', 'sound-list']) {
        assert.ok(html.includes(`id="${id}"`), `设置窗口里缺 ${id}`);
    }
    assert.ok(js.includes('renderSoundList'), '要渲染每个类别的音色列表');
    assert.ok(js.includes('静音'), '每一类的下拉里要有「静音」选项');
    assert.ok(js.includes('试听'), '每个类别要有试听按钮');
    assert.ok(js.includes("soundPicks: { [category.id]: select.value }"), '选音色要能写回设置');
    assert.ok(main.includes('sounds: listSoundCategories()'), 'settingsWindowState 要下发提示音目录');
    assert.ok(main.includes('soundPicks: { ...soundPicks }'), 'publicSettings 要把音色选择送给渲染层');
});

test('提示音在 AI 状态 / 回复完 / 互动时响，勿扰和睡觉不响', () => {
    const work = read('renderer/work-status.mjs');
    const chat = read('renderer/chat-actions.mjs');
    const pet = read('renderer/pet-actions.mjs');
    const sounds = read('renderer/sounds.mjs');

    assert.ok(work.includes('WORK_SOUND_KINDS'), '要有播报种类 → 音效类别的映射');
    for (const pair of ["start: 'start'", "waiting: 'confirm'", "done: 'done'", "error: 'error'"]) {
        assert.ok(work.includes(pair), `映射里缺 ${pair}`);
    }
    assert.ok(work.includes("playSound(WORK_SOUND_KINDS[kind] || '', Date.now(), scope)"), '收到播报就立刻响，不跟气泡/打字排队');
    assert.ok(work.includes("const scope = kind === 'start'"), '开工音效按 job 分开防抖（多个 AI 同时开工各自能响）');
    assert.ok(!work.includes("pick.kind === 'start'"), '不要在 flush 的说话时机才响');
    assert.ok(chat.includes("playSound('reply')"), '回复上屏完要响');
    assert.equal((pet.match(/playSound\('action'\)/g) || []).length, 2, '只剩吃饭和睡觉两处');
    const tapBlock = pet.slice(pet.indexOf('export function handlePetTap'), pet.indexOf('export function startSpiritLoop'));
    const heartBlock = pet.slice(pet.indexOf('export function handleHeartClick'), pet.indexOf('// 轻点身体 = 摸头'));
    assert.ok(tapBlock.includes("playSound('tap')"), '点一下蓝宝要响 tap 音效');
    assert.ok(!heartBlock.includes('playSound'), '点爱心不响');
    assert.ok(sounds.includes('settings.doNotDisturb'), '勿扰不响');
    assert.ok(sounds.includes('state.isSleeping'), '睡觉不响');
    assert.ok(sounds.includes('soundEnabled === false'), '总开关关掉不响');

    const pkg = JSON.parse(read('package.json'));
    assert.ok(pkg.build.files.includes('sounds.js'));
    assert.ok(pkg.build.files.includes('assets/sounds/**/*'));
});

test('设置窗口能换「性格」：和形态绑定，换完形态也换', () => {
    const html = read('settings.html');
    const js = read('settings-window.js');
    const main = read('main.js');
    const switcher = read('renderer/form-switcher.mjs');

    assert.ok(html.includes('id="sel-petForm"'), '设置窗口里要有性格下拉');
    assert.ok(js.includes('PERSONA_OPTIONS'), '要有四种性格选项');
    assert.ok(js.includes("petForm: els.petForm.value, chatPersona: ''"), '选性格要写回设置');
    assert.ok(main.includes("'petForm' in patch"), 'settings-window-set 要处理 petForm');
    assert.ok(main.includes('settings = saveSettings(next)'));

    assert.ok(switcher.includes('export function adoptFormSetting'), '换性格要把形态也换过去');
    assert.ok(read('renderer/events.mjs').includes('adoptFormSetting(state.settings.petForm)'), '设置变化时 adopt');
});

test('只从设置更改性格和外观', () => {
    const switcher = read('renderer/form-switcher.mjs');
    const formSource = read('renderer/forms.mjs');
    const stateSource = read('renderer/state.mjs');

    assert.ok(!switcher.includes('scheduleNextAutoStep'), '不能有自动换形态的调度');
    assert.ok(!switcher.includes('runAutoSwitch'), '不能有自动换形态的定时器');
    assert.ok(!formSource.includes('AUTO_FORM_SWITCH'), '自动切换的节奏配置也清掉');
    assert.ok(!stateSource.includes('formPinned'), '手动固定的状态不再需要');

    assert.doesNotMatch(switcher, /cycleForm|formButton/);
    assert.doesNotMatch(read('index.html'), /form-btn|🎭/);
    assert.doesNotMatch(read('renderer/ui-shell-events.mjs'), /onCycleForm|formButton/);
    assert.ok(switcher.includes('export function adoptFormSetting'), '设置里改性格还是能换形态');
});

test('回复逐字上屏要追加进最后一个块，别把第一个字挤到单独一行', () => {
    const ui = read('renderer/ui.mjs');

    assert.ok(ui.includes('function appendTypedDelta'), '要有把增量追加进块内的辅助函数');
    assert.ok(ui.includes('appendTypedDelta(delta)'), 'showBubble 的增量要走这个函数');
    assert.ok(!ui.includes('bubbleContent.appendChild(document.createTextNode(delta))'), '不能再直接把文本节点挂到 #bubble-content 下（会换行）');
    assert.ok(ui.includes("target.tagName === 'PRE'") && ui.includes("target.tagName === 'UL'"), '要处理 pre / 列表这类块级容器');
});

test('菜单栏托盘图标是蓝宝的脸（不用月亮了）', () => {
    const tray = read('tray.js');
    assert.ok(tray.includes('trayFace.png'), '用蓝宝脸图标');
    assert.ok(!tray.includes('setTitle'), '不再用 setTitle 的月亮');
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/tray/trayFace.png')));
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/tray/trayFace@2x.png')));
});

test('待命模式：横版手账插画在 100×100 主窗口内居中显示', () => {
    const main = read('main.js');
    const preload = read('preload.js');
    const events = read('renderer/events.mjs');
    const html = read('index.html');

    assert.ok(main.includes('const STANDBY_SIZE = 100'), '待命窗口 100×100（打包版里 <100 的窗口透明会失效，实测 56 白底）');
    assert.ok(main.includes('function setStandbyMode'), '要有待命模式');
    assert.ok(main.includes("sendToRenderer('standby-changed'"), '要通知渲染层切换小头像视图');
    assert.ok(main.includes("ipcMain.on('standby-restore'"), '点小头像要能恢复');
    assert.ok(main.includes('standbyPosition'), '拖动后的位置要记住');
    assert.ok(!main.includes('syncHiddenChip'), '不再另开隐藏小窗');
    assert.ok(!main.includes('hiddenChipWin = new BrowserWindow'), '不再创建透明小窗');

    assert.ok(preload.includes("'standby-changed'"), 'preload on 白名单');
    assert.ok(preload.includes("'standby-restore'"), 'preload 发送白名单');
    assert.ok(events.includes("ipcRenderer.on('standby-changed'"), '渲染层要处理 standby-changed');
    assert.ok(events.includes("send('standby-restore')"), '点小头像发 standby-restore');
    assert.match(html, /id="standby-avatar" src="assets\/sprites\/pet_avatar\.webp"/);
    const avatarStyle = html.match(/body\.standby #standby-avatar\s*\{([^}]*)\}/)[1];
    assert.match(avatarStyle, /width:\s*100%/);
    assert.match(avatarStyle, /height:\s*auto/);
    assert.match(avatarStyle, /object-fit:\s*contain/);
    const source = fs.readFileSync(path.join(ROOT, 'assets/source/pet_avatar.png'));
    assert.equal(source.readUInt32BE(16) * 2, source.readUInt32BE(20) * 3, '原图为横向 3:2');
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/sprites/pet_avatar.webp')));
    assert.ok(html.includes('body.standby #pet-container'), '待命时隐藏大蓝宝');
    assert.ok(read('renderer/state.mjs').includes('standby: false'), 'state 里要有 standby');
});

test('追鼠标/趴窗口：光标驱动脸朝向，贴边有靠边反馈', () => {
    const main = read('main.js');
    const preload = read('preload.js');
    const events = read('renderer/events.mjs');
    const drag = read('renderer/window-drag.mjs');
    const html = read('index.html');

    assert.ok(main.includes("sendToRenderer('mouse-cursor'"), '主进程要报光标位置');
    assert.ok(preload.includes("'mouse-cursor'"), 'preload 白名单要有 mouse-cursor');
    assert.ok(events.includes("ipcRenderer.on('mouse-cursor'"), '渲染层要处理光标事件');
    assert.ok(drag.includes('edge-lean-left') && drag.includes('edge-lean-right'), '贴边要向左/右靠');
    assert.ok(html.includes('edge-lean-right'), '要有靠边动画');
});

test('待命头像主动取消鼠标穿透，过期的离开请求不再穿透头像', () => {
    const main = read('main.js');
    const mode = main.slice(main.indexOf('function setStandbyMode'),main.indexOf('function showNotice'));
    assert.match(mode, /target\.setIgnoreMouseEvents\(false\)[\s\S]*standby-changed/);
    assert.match(main, /ipcMain\.on\("set-ignore-mouse-events"[^}]+\}[\s\S]{0,130}if \(standbyMode\) return;/);
    assert.match(read('renderer/events.mjs'), /'standby-changed'[\s\S]{0,80}clearTimeout\(state.leaveTimer\)/);
});

test('AI 确认和出错使用无图标横幅，保留各自的任务跳转和勿扰开关', () => {
    const main = read('main.js');
    assert.doesNotMatch(main, /new Notification\s*\(/);
    const notices = [], jumps = [];
    const settings = { workNotify: true };
    let quiet = false;
    const ctx = {
        settings, i18n: require('../locales/i18n').createI18n({locale:'zh-CN'}),
        isDndActive: () => quiet, workDemoBypassUntil: 0,
        showBanner: (kind, options) => notices.push({kind, ...options}),
        desk: { jump: job => jumps.push(job.id) }
    };
    require('node:vm').runInNewContext(main.slice(main.indexOf('function showNotice('),
        main.indexOf('function dismissBanners(')), ctx);
    const pending = { kind:'waiting', job:{ id:'A', source:'Codex', detail:'批准操作' } };
    ctx.maybeNotifyWorkAnnouncement(pending);
    ctx.maybeNotifyWorkAnnouncement({ kind:'error', job:{ id:'B', source:'WorkBuddy' } });
    ctx.maybeNotifyWorkAnnouncement({ kind:'done' });
    quiet = true;
    ctx.maybeNotifyWorkAnnouncement(pending);
    quiet = false;
    settings.workNotify = false;
    ctx.maybeNotifyWorkAnnouncement(pending);
    assert.deepEqual(notices.map(n => [n.kind,n.group,n.title]), [
        ['notice','work','Codex 在等你确认'], ['notice','work','WorkBuddy 出错了']
    ]);
    assert.equal(notices[0].body, '批准操作');
    notices[1].onClick();
    notices[0].onClick();
    assert.deepEqual(jumps, ['B','A']);
});

test('桌面横幅只把消息当文本展示，两个语言的更新提示都使用 Blumi', () => {
    const preload = read('renderer/reminder-preload.js');
    assert.doesNotMatch(preload, /innerHTML|insertAdjacentHTML/);
    assert.match(preload, /textContent = body/);
    for (const locale of ['zh-CN', 'en']) {
        const copy = JSON.parse(read('locales/' + locale + '.json')).updater;
        for (const key of ['manualBody','availableBody','readyBody']) {
            assert.match(copy[key], /Blumi/);
            assert.doesNotMatch(copy[key], /蓝宝|Lanbao/i);
        }
    }
});
