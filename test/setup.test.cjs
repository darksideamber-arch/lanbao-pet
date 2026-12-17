const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('设置里有 setupCompleted：默认 false，且能被 normalize 保留', () => {
    const { DEFAULT_SETTINGS, normalizeSettings } = require('../settings');
    assert.equal(DEFAULT_SETTINGS.setupCompleted, false);
    assert.equal(normalizeSettings({}).setupCompleted, false);
    assert.equal(normalizeSettings({ setupCompleted: true }).setupCompleted, true);
});

test('preload 暴露了桌宠向导的 IPC 通道', () => {
    const src = read('preload.js');
    for (const channel of ['setup-get-state', 'setup-get-sounds', 'setup-save-config', 'setup-save-profile',
                           'setup-test-connection', 'setup-detect-tools', 'setup-install-tool',
                           'setup-step', 'setup-finish']) {
        assert.ok(src.includes(`'${channel}'`), `缺少通道 ${channel}`);
    }
});

test('主进程注册了桌宠向导的 handler 和首次自动弹出', () => {
    const src = read('main.js');
    for (const channel of ['setup-get-state', 'setup-get-sounds', 'setup-save-config', 'setup-save-profile',
                           'setup-test-connection', 'setup-detect-tools', 'setup-install-tool',
                           'setup-step', 'setup-finish']) {
        assert.ok(src.includes(`ipcMain.handle('${channel}'`), `缺少 handler ${channel}`);
    }
    assert.ok(src.includes('function openSetupWindow()'), '要有打开向导的函数');
    const startup = src.slice(src.indexOf('function startApp()'), src.indexOf('function startPet()'));
    assert.doesNotMatch(startup, /isApiConfigured|createWindow\(/, '不能凭 API 配置跳过向导或提前创建桌宠');
    assert.match(startup, /if \(!settings\.setupCompleted\)\s*\{\s*openSetupWindow\(\);\s*return;\s*\}\s*startPet\(\);/);
});

test('设置窗口里有「桌宠向导」入口，主进程处理 openSetup', () => {
    const menus = read('menus.js');
    const main = read('main.js');
    const settingsHtml = read('settings.html');
    assert.ok(menus.includes('openSetup:'), '要有 openSetup action');
    assert.ok(settingsHtml.includes('data-action="open-setup"'), '设置窗口里要有桌宠向导入口');
    assert.ok(main.includes('case ACTIONS.openSetup:'), '主进程要处理 openSetup');
});

test('向导页面三件套存在，且都打进包里', () => {
    for (const file of ['setup.html', 'setup.css', 'setup.js']) {
        assert.ok(fs.existsSync(path.join(ROOT, file)), `缺文件 ${file}`);
    }
    const pkg = JSON.parse(read('package.json'));
    for (const file of ['setup.html', 'setup.css', 'setup.js']) {
        assert.ok(pkg.build.files.includes(file), `build.files 缺 ${file}`);
    }
});

test('向导首页有起名输入框和四种性格，主进程下发昵称与性格', () => {
    const html = read('setup.html');
    const js = read('setup.js');
    const main = read('main.js');

    assert.ok(html.includes('id="pet-name"'), '要有昵称输入框');
    assert.ok(html.includes('id="persona-list"'), '要有性格选择区');
    assert.ok(js.includes("setup-save-profile"), '向导要保存昵称与性格');
    assert.ok(js.includes('PERSONAS'), '要有性格选项数据');
    assert.ok(main.includes('petName: settings.petName'), 'get-state 要下发昵称');
    assert.ok(main.includes('petForm: settings.petForm'), 'get-state 要下发性格');
    assert.ok(main.includes("buildSystemPrompt(persona, undefined, settings.petName)"), '聊天人设要注入昵称');
});

test('渲染层按主进程下发的性格选初始形态，并把昵称存起来', () => {
    const settings = read('renderer/settings.mjs');
    const state = read('renderer/state.mjs');

    assert.ok(settings.includes('isFormId(incoming.petForm)'), '只在合法形态时切换');
    assert.ok(settings.includes('state.settings.petName'), '要存昵称');
    assert.ok(state.includes('personalize'), '要有昵称替换助手');
    assert.ok(state.includes("petName: '蓝宝'"), '渲染层昵称默认蓝宝');
});

test('内置使用指南：guide.html 存在并打进包，菜单与主进程都接上', () => {
    const html = fs.existsSync(path.join(ROOT, 'guide.html'));
    const menus = read('menus.js');
    const main = read('main.js');
    const pkg = JSON.parse(read('package.json'));

    assert.ok(html, '要有 guide.html');
    assert.ok(pkg.build.files.includes('guide.html'), 'guide.html 要打进包');
    assert.ok(menus.includes('openGuide:'), '要有 openGuide action');
    assert.ok(read('settings.html').includes('使用指南'), '设置窗口里要有「使用指南」入口');
    assert.ok(main.includes('function openGuideWindow()'), '主进程要能打开指南窗口');
    assert.ok(main.includes('case ACTIONS.openGuide:'), '主进程要处理 openGuide');
});

test('使用指南覆盖了新手最容易卡住的三件事', () => {
    const guide = read('guide.html');
    for (const keyword of ['无法验证开发者', '仍要打开', '测试连接', '/hooks', '一键接入', '网络坏掉了']) {
        assert.ok(guide.includes(keyword), `指南应提到「${keyword}」`);
    }
});

test('向导里带上了使用方法和说明', () => {
    const html = read('setup.html');
    for (const keyword of ['蓝宝怎么玩', '点一下它', '输入框', '按住拖', '右键', '工作牌', '确认中', '对应的 AI 工具', '记住：', '忘记：']) {
        assert.ok(html.includes(keyword), `向导里应出现「${keyword}」`);
    }
});

test('向导里能打开完整使用指南', () => {
    const preload = read('preload.js');
    const main = read('main.js');
    const js = read('setup.js');
    const html = read('setup.html');
    assert.ok(html.includes('id="btn-guide"'), '要有查看指南按钮');
    assert.ok(preload.includes("'setup-open-guide'"), 'preload 要放行 setup-open-guide');
    assert.ok(main.includes("ipcMain.handle('setup-open-guide'"), '主进程要处理 setup-open-guide');
    assert.ok(js.includes("'setup-open-guide'"), 'setup.js 要调用 setup-open-guide');
});

test('内置指南的 CSP 允许内联样式和本地图片（否则整页样式失效）', () => {
    const guide = read('guide.html');
    assert.match(guide, /style-src[^"]*'unsafe-inline'/,
        'guide.html 用了内联 <style>，CSP 必须放行 unsafe-inline');
    assert.match(guide, /img-src[^"]*(data:|file:)/, '图片走本地文件，CSP 要放行');
});

test('「蓝宝怎么玩」是向导里独立的一页，并配了右侧工作栏按钮的图标', () => {
    const html = read('setup.html');
    const js = read('setup.js');

    assert.ok(html.includes('id="step-play"'), '要有独立的一页');
    assert.ok(html.includes('蓝宝怎么玩'), '标题要有');
    for (const keyword of ['小憩', '干饭', 'AI 干活状态', '精力']) {
        assert.ok(html.includes(keyword), `应说明右侧按钮「${keyword}」`);
    }
    assert.doesNotMatch(html, /🎭|变身/);
    for (const emoji of ['💤', '🍱', '📋', '❤️']) {
        assert.ok(html.includes(emoji), `要配上按钮图标 ${emoji}`);
    }
    assert.ok(js.includes("document.getElementById('step-play')"), 'show() 要能切到这一页');
    assert.ok(js.includes("show('play')"), '下一步要进这一页');
    assert.ok(html.includes('id="btn-play-next"'), '要有这一页自己的下一步');
});

test('「设置窗口」在向导里单独一页，接在「蓝宝怎么玩」之后', () => {
    const html = read('setup.html');
    const js = read('setup.js');

    assert.ok(html.includes('id="step-settings"'), '要有独立的设置窗口页');
    assert.ok(html.includes('③ 设置窗口'), '设置页编号是 ③');
    for (const keyword of ['外观', '勿扰', '提示音', 'AI 对话', 'AI 干活状态', '工具']) {
        assert.ok(html.includes(`set-name">${keyword}`), `设置页里应列出「${keyword}」这一组`);
    }
    assert.ok(html.includes('btn-settings-back') && html.includes('btn-settings-next'), '要有自己的上一步 / 下一步');
    assert.ok(js.includes("show('settings')"), '要能切到设置这一页');
    assert.ok(js.includes("document.getElementById('step-settings')"), 'show() 要认这一页的 id');

    assert.ok(html.indexOf('id="step-play"') < html.indexOf('id="step-settings"'), '排在「蓝宝怎么玩」之后');
    assert.ok(html.indexOf('id="step-sounds"') < html.indexOf('id="step-settings"'), '排在「提示音」之后');
    assert.ok(html.indexOf('id="step-settings"') < html.indexOf('id="step-api"'), '排在「会聊天」之前');
    assert.ok(html.includes('④ 让蓝宝会聊天') && html.includes('⑤ 让蓝宝看着 AI 干活'), '后面的编号要顺延');
});

test('向导换页回到顶部，第二步起不显示大图 hero（否则内容放不下）', () => {
    const js = read('setup.js');
    const css = read('setup.css');

    assert.ok(js.includes('window.scrollTo(0, 0)'), '换页要拉回顶部');
    assert.ok(js.includes('document.documentElement.dataset.step = step'), '要标记当前在哪一步');
    assert.match(css, /html:not\(\[data-step="welcome"\]\) \.hero\s*\{[^}]*display:\s*none/, '非欢迎页隐藏 hero');
});

test('向导的 Key 留空不覆盖已保存的 Key；测试连接也用已存的 Key', () => {
    const main = read('main.js');

    assert.ok(main.includes('if (apiKey) data.apiKey = apiKey;'), '留空时不要覆盖 apiKey');
    assert.ok(!main.includes('        data.apiKey = apiKey;\n        data.apiModel = apiModel;'), '别再无脑把 apiKey 写成输入值');
    assert.ok(main.includes('留空就试着用已经保存的 Key'), '测试连接要能用已存的 Key');
});

test('选不同性格时，顶部蓝宝形象也跟着换（和桌宠同一套精灵图）', () => {
    const js = read('setup.js');
    const html = read('setup.html');

    assert.ok(js.includes('PERSONA_SPRITES'), '要有性格 → 精灵图的映射');
    assert.ok(js.includes('updateHeroPet'), '点性格卡片时要换图');
    assert.ok(js.includes('class="hero-pet"') || html.includes('class="hero-pet"'), '要有顶部那只蓝宝');

    for (const sprite of ['pet_idle.webp', 'pet_caishen.webp', 'horse_idle.webp', 'pet_zhenhuan.webp']) {
        assert.ok(js.includes(sprite), `映射里应有 ${sprite}`);
        assert.ok(fs.existsSync(path.join(ROOT, 'assets/sprites', sprite)), `缺精灵图 ${sprite}`);
    }
});

test('改设置不会把当前形态拨回「性格」；启动时先读设置再摆初始形态', () => {
    const settings = read('renderer/settings.mjs');
    const events = read('renderer/events.mjs');
    const switcher = read('renderer/form-switcher.mjs');

    assert.ok(settings.includes('initialFormSeeded'), 'petForm 只在启动加载时当一次初始形态');
    assert.ok(settings.includes('state.settings.petForm = incoming.petForm'), '要把性格记下来');
    assert.ok(events.includes('await loadInitialState()'), '先读完设置，再让 form-switcher 摆形态');
    assert.ok(events.includes('adoptFormSetting(state.settings.petForm)'), '设置里换了性格要跟着换形态');
    assert.ok(switcher.includes('export function adoptFormSetting'), '要有 adoptFormSetting');
});

test('「提示音」在向导里单独一页：7 个场景可试听', () => {
    const html = read('setup.html');
    const js = read('setup.js');
    const main = read('main.js');

    assert.ok(html.includes('id="step-sounds"'), '要有独立的提示音页');
    assert.ok(html.includes('② 提示音'), '提示音页编号是 ②');
    assert.ok(html.includes('sound-showcase'), '要有场景列表容器');
    assert.ok(html.includes('试听'), '要能试听');
    assert.ok(html.indexOf('id="step-play"') < html.indexOf('id="step-sounds"'), '排在「蓝宝怎么玩」之后');
    assert.ok(html.indexOf('id="step-sounds"') < html.indexOf('id="step-settings"'), '排在「设置窗口」之前');

    assert.ok(js.includes("show('sounds')"), '要能切到提示音这一页');
    assert.ok(js.includes('setup-get-sounds'), '要向主进程要提示音目录');
    assert.ok(js.includes('playSoundPreview'), '要能播放试听');
    assert.ok(main.includes("ipcMain.handle('setup-get-sounds'"), '主进程要提供 setup-get-sounds');
});

test('向导不能「先不用，只当桌宠」跳过', () => {
    const html = read('setup.html');
    const js = read('setup.js');

    assert.ok(!html.includes('btn-skip'), '跳过按钮要删掉');
    assert.ok(!html.includes('先不用，只当桌宠'), '不能再有跳过的文案');
    assert.ok(!js.includes('btn-skip'), '跳过按钮的监听也要删掉');
});

test('向导中途关闭能恢复当前页，已完成或无效进度回到首页', t => {
    const { saveSettings, loadSettings, SETUP_STEPS } = require('../settings');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lanbao-setup-'));
    const old = process.env.LANBAO_DATA_DIR;
    process.env.LANBAO_DATA_DIR = dir;
    t.after(() => {
        if (old === undefined) delete process.env.LANBAO_DATA_DIR;
        else process.env.LANBAO_DATA_DIR = old;
        fs.rmSync(dir, { recursive: true, force: true });
    });
    assert.equal(loadSettings().setupStep, 'welcome');
    assert.deepEqual(SETUP_STEPS, ['welcome', 'play', 'sounds', 'settings', 'api', 'hooks']);
    for (const setupStep of SETUP_STEPS) {
        saveSettings({ setupStep });
        assert.equal(loadSettings().setupStep, setupStep);
        assert.equal(loadSettings().setupCompleted, false);
    }
    assert.equal(saveSettings({ setupStep: 'invalid' }).setupStep, 'welcome');
    saveSettings({ setupStep: 'hooks', petName: '小米' });
    saveSettings({ setupCompleted: true });
    const saved = loadSettings();
    assert.equal(saved.setupCompleted, true);
    assert.equal(saved.setupStep, 'welcome');
    assert.equal(saved.petName, '小米');
});

test('向导必须逐页前进，只有本窗口的最后一步能启动桌宠，保存失败可重试', () => {
    // 使用实际 IPC 处理函数，在内存中替代 Electron 窗口和落盘操作。
    const { normalizeSettings, SETUP_STEPS } = require('../settings');
    const handlers = new Map();
    const state = {
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
        settings: normalizeSettings({}),
        setupWin: { webContents: {} },
        SETUP_STEPS,
        saveSettings(patch) { return normalizeSettings({ ...state.settings, ...patch }); },
        startPet() { state.starts++; },
        starts: 0
    };
    const src = read('main.js');
    const register = src.slice(src.indexOf('function registerSetupIpc()'), src.indexOf('function notifySettingsChanged()'));
    require('node:vm').runInNewContext(register + '\nregisterSetupIpc();', state);
    const event = { sender: state.setupWin.webContents };
    const step = handlers.get('setup-step');
    const finish = handlers.get('setup-finish');
    assert.throws(() => step(event, 'hooks'));
    assert.throws(() => finish(event));
    for (const page of SETUP_STEPS.slice(1)) step(event, page);
    assert.throws(() => finish({ sender: {} }));
    const save = state.saveSettings;
    state.saveSettings = () => { throw Error('write failed'); };
    assert.throws(() => finish(event), /write failed/);
    assert.equal(state.starts, 0);
    assert.equal(state.settings.setupCompleted, false);
    state.saveSettings = save;
    finish(event);
    finish(event);
    assert.equal(state.settings.setupCompleted, true);
    assert.equal(state.starts, 1);
});
