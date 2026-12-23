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

test('所有模式下右键和托盘都直接列出 AI 工作日报，且位于设置之前', () => {
    for (const build of [buildTrayTemplate, buildContextMenuTemplate]) {
        for (const mode of ['normal', 'standby', 'dnd']) {
            const menu = build({...DEFAULT_SETTINGS, doNotDisturb:mode==='dnd'}, {standby:mode==='standby'});
            const index = menu.findIndex(item => item.label === 'AI 工作日报');
            assert.ok(index >= 0);
            assert.equal(menu[index].action, 'open-work-desk');
            assert.equal(menu[index+1].action, ACTIONS.openSettings);
        }
    }
});

test('托盘保留模式单选、工作日报、设置、退出', () => {
    const settings = { ...DEFAULT_SETTINGS, doNotDisturb: true };
    const items = byLabel(buildTrayTemplate(settings));

    assert.equal(items['勿扰模式'].type, 'radio');
    assert.equal(items['勿扰模式'].checked, true);
    assert.equal(items['勿扰模式'].action, ACTIONS.modeDnd);
    assert.equal(items['设置…'].action, ACTIONS.openSettings);
    assert.equal(items['退出蓝宝'].action, ACTIONS.quit);
    assert.equal(items['隐藏蓝宝'], undefined, '不再有单独的显示/隐藏菜单项');

    // 其余设置都搬去设置窗口，托盘里不再摊开一大串
    for (const label of ['大小', '离开后睡着', '跟随所有桌面', '自动勿扰',
        'AI 干活状态联动', '一键接入工具', '发送测试状态', '复制接入配置',
        '使用指南', '检查更新', '开机自启', '清空对话上下文', '聊天记录']) {
        assert.equal(items[label], undefined, `托盘里不该再有「${label}」`);
    }
});

test('三种模式互斥：正常 / 待命 / 勿扰 永远只勾一个', () => {
    const checked = (settings, options = {}) => {
        const items = byLabel(buildTrayTemplate(settings, options));
        return ['正常模式', '待命模式', '勿扰模式'].filter((label) => items[label].checked);
    };

    assert.deepEqual(checked({ ...DEFAULT_SETTINGS }), ['正常模式']);
    assert.deepEqual(checked({ ...DEFAULT_SETTINGS, doNotDisturb: true }), ['勿扰模式']);
    assert.deepEqual(checked({ ...DEFAULT_SETTINGS }, { standby: true }), ['待命模式']);
    assert.deepEqual(
        checked({ ...DEFAULT_SETTINGS, doNotDisturb: true }, { standby: true }),
        ['勿扰模式'],
        '万一两个状态同时开着，也只亮一个（勿扰优先）'
    );

    const items = byLabel(buildTrayTemplate(DEFAULT_SETTINGS));
    for (const label of ['正常模式', '待命模式', '勿扰模式']) {
        assert.equal(items[label].type, 'radio', `${label} 要用 radio（单选）`);
    }
});

test('开机自启搬到了设置窗口里（托盘里不再有）', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'settings.html'), 'utf8');
    assert.ok(html.includes('id="chk-openAtLogin"'), '设置窗口里要有开机自启开关');
    assert.equal(byLabel(buildTrayTemplate(DEFAULT_SETTINGS))['开机自启'], undefined);
});

test('右键菜单包含模式单选、工作日报、设置、退出', () => {
    const template = buildContextMenuTemplate(DEFAULT_SETTINGS);
    const items = byLabel(template);

    assert.equal(template[0].label, '正常模式');
    assert.equal(items['变身一次'], undefined);
    assert.equal(items['正常模式'].type, 'radio');
    assert.equal(items['正常模式'].checked, true);
    assert.equal(items['设置…'].action, ACTIONS.openSettings);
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
