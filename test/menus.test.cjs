const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
    ACTIONS,
    TOGGLE_VISIBILITY_ACCELERATOR,
    buildContextMenuTemplate,
    buildTrayTemplate
} = require('../menus');
const { DEFAULT_SETTINGS } = require('../settings');

function flatten(items) {
    return items
        .flatMap((item) => [item, ...flatten(item.submenu || [])])
        .filter((item) => item.type !== 'separator');
}

function byLabel(template) {
    return Object.fromEntries(flatten(template).map((item) => [item.label, item]));
}

function checkedValues(item) {
    return item.submenu.filter((option) => option.checked).map((option) => option.value);
}

test('托盘只留最常用的几项：显示/隐藏、勿扰、设置、退出', () => {
    const settings = { ...DEFAULT_SETTINGS, doNotDisturb: true };
    const items = byLabel(buildTrayTemplate(settings, { visible: false }));

    assert.equal(items['显示蓝宝'].action, ACTIONS.toggleVisibility, '隐藏着的时候菜单项应该是“显示”');
    assert.equal(items['隐藏蓝宝'], undefined);
    assert.equal(items['显示蓝宝'].hint, '⌘⇧9');

    assert.equal(items['勿扰模式'].type, 'checkbox');
    assert.equal(items['勿扰模式'].checked, true);
    assert.equal(items['勿扰模式'].action, ACTIONS.toggleDoNotDisturb);

    assert.equal(items['设置…'].action, ACTIONS.openSettings);
    assert.equal(items['退出蓝宝'].action, ACTIONS.quit);

    // 其余设置都搬去设置窗口，托盘里不再摊开一大串
    for (const label of ['大小', '离开后睡着', '跟随所有桌面', '自动勿扰',
        'AI 干活状态联动', '一键接入工具', '发送测试状态', '复制接入配置',
        '使用指南', '检查更新', '开机自启', '清空对话上下文', '聊天记录']) {
        assert.equal(items[label], undefined, `托盘里不该再有「${label}」`);
    }
});

test('the visibility label flips with visibility', () => {
    const visible = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { visible: true }));
    assert.equal(visible['隐藏蓝宝'].action, ACTIONS.toggleVisibility);
    assert.equal(visible['显示蓝宝'], undefined);
});

test('开机自启搬到了设置窗口里（托盘里不再有）', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
    assert.ok(html.includes('id="chk-openAtLogin"'), '设置窗口里要有开机自启开关');
    assert.equal(byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { visible: true }))['开机自启'], undefined);
});

test('右键菜单也瘦身了：变身、勿扰、设置、显示/隐藏、退出', () => {
    const template = buildContextMenuTemplate(DEFAULT_SETTINGS, { visible: true });
    const items = byLabel(template);

    assert.equal(template[0].label, '变身一次');
    assert.equal(items['变身一次'].action, ACTIONS.cycleForm);
    assert.equal(items['勿扰模式'].type, 'checkbox');
    assert.equal(items['勿扰模式'].checked, false);
    assert.equal(items['设置…'].action, ACTIONS.openSettings);
    assert.equal(items['隐藏蓝宝'].action, ACTIONS.toggleVisibility);
    assert.equal(items['退出蓝宝'].action, ACTIONS.quit);

    for (const label of ['大小', '离开后睡着', '跟随所有桌面', '自动勿扰', 'AI 干活状态',
        '一键接入工具', '清空对话上下文', '查看 / 管理记忆', '聊天记录', '切换模型',
        '打开配置文件', '使用指南', '重新配置 / 桌宠向导', '检查更新', '开机自启']) {
        assert.equal(items[label], undefined, `右键菜单里不该再有「${label}」`);
    }
});

test('every action is a known one and the templates are pure data', () => {
    const knownActions = Object.values(ACTIONS);

    [buildTrayTemplate(DEFAULT_SETTINGS), buildContextMenuTemplate(DEFAULT_SETTINGS)].forEach((template) => {
        flatten(template).forEach((item) => {
            if (item.action !== undefined) {
                assert.ok(knownActions.includes(item.action), `未知 action: ${item.action}`);
            }
            assert.equal(typeof item.click, 'undefined', '模板里不应该带函数');
        });
    });

    assert.equal(TOGGLE_VISIBILITY_ACCELERATOR, 'CommandOrControl+Shift+9');
});
