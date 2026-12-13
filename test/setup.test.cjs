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

test('preload 暴露了首次配置的 IPC 通道', () => {
    const src = read('preload.js');
    for (const channel of ['setup-get-state', 'setup-save-config', 'setup-save-profile',
                           'setup-test-connection', 'setup-detect-tools', 'setup-install-tool',
                           'setup-finish']) {
        assert.ok(src.includes(`'${channel}'`), `缺少通道 ${channel}`);
    }
});

test('主进程注册了配置向导的 handler 和首次自动弹出', () => {
    const src = read('main.js');
    for (const channel of ['setup-get-state', 'setup-save-config', 'setup-save-profile',
                           'setup-test-connection', 'setup-detect-tools', 'setup-install-tool',
                           'setup-finish']) {
        assert.ok(src.includes(`ipcMain.handle('${channel}'`), `缺少 handler ${channel}`);
    }
    assert.ok(src.includes('function openSetupWindow()'), '要有打开向导的函数');
    assert.ok(src.includes('!settings.setupCompleted && !isApiConfigured()'), '首次运行要自动弹出');
});

test('菜单里有「重新配置」入口，主进程处理 openSetup', () => {
    const menus = read('menus.js');
    const main = read('main.js');
    assert.ok(menus.includes('openSetup:'), '要有 openSetup action');
    assert.ok(menus.includes('重新配置'), '菜单项要有「重新配置」');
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
    assert.ok(menus.includes('使用指南'), '菜单项要有「使用指南」');
    assert.ok(main.includes('function openGuideWindow()'), '主进程要能打开指南窗口');
    assert.ok(main.includes('case ACTIONS.openGuide:'), '主进程要处理 openGuide');
});

test('使用指南覆盖了新手最容易卡住的三件事', () => {
    const guide = read('guide.html');
    for (const keyword of ['无法验证开发者', '测试连接', 'Trust all', '一键接入', '网络坏掉了']) {
        assert.ok(guide.includes(keyword), `指南应提到「${keyword}」`);
    }
});
