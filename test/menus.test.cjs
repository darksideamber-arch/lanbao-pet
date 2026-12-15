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

test('AI work status lives in the context menu, and the setup can only be copied while the receiver is listening', () => {
    const settings = { ...DEFAULT_SETTINGS, workStatus: false };

    const off = byLabel(buildContextMenuTemplate(settings, { statusPort: 47931 }));
    assert.equal(off['AI 干活状态联动'].type, 'checkbox');
    assert.equal(off['AI 干活状态联动'].checked, false);
    assert.equal(off['AI 干活状态联动'].action, ACTIONS.toggleWorkStatus);
    assert.equal(off['等待/出错时系统通知'].enabled, false);
    assert.equal(off['发送测试状态'].enabled, false);
    assert.equal(off['复制接入配置'].enabled, false, '联动关着时没有可复制的接入配置');
    assert.equal(off['复制接入配置'].hint, '');

    const on = byLabel(buildContextMenuTemplate(DEFAULT_SETTINGS, {
        statusPort: 47931,
        hookStatuses: { codex: true, 'claude-code': false, workbuddy: false },
        hookAvailable: true
    }));
    assert.equal(on['AI 干活状态联动'].checked, true);
    assert.equal(on['等待/出错时系统通知'].enabled, true);
    assert.equal(on['等待/出错时系统通知'].checked, true);
    assert.equal(on['等待/出错时系统通知'].action, ACTIONS.toggleWorkNotify);
    assert.equal(on['发送测试状态'].enabled, true);
    assert.equal(on['发送测试状态'].action, ACTIONS.runWorkDemo);
    assert.equal(on['Codex'].checked, true);
    assert.equal(on['Codex'].enabled, true);
    assert.equal(on['Claude Code'].checked, false);
    assert.equal(on['复制接入配置'].enabled, true);
    assert.equal(on['复制接入配置'].hint, '127.0.0.1:47931', '地址跟着实际监听的端口走');
    assert.equal(on['复制接入配置'].action, ACTIONS.copyWorkStatusSetup);

    // 开关是开着的，但端口还没连上（比如正在启动）：同样复制不了
    const starting = byLabel(buildContextMenuTemplate(DEFAULT_SETTINGS, { statusPort: null }));
    assert.equal(starting['复制接入配置'].enabled, false);
    assert.equal(starting['发送测试状态'].enabled, false);

    const elsewhere = byLabel(buildContextMenuTemplate(DEFAULT_SETTINGS, { statusPort: 51234 }));
    assert.equal(elsewhere['复制接入配置'].hint, '127.0.0.1:51234', '换了端口，地址也跟着换');
});

test('the context menu exposes AI work status submenu, follow-spaces, chat/config actions and leaves out open at login', () => {
    const template = buildContextMenuTemplate(DEFAULT_SETTINGS, {
        visible: true,
        statusPort: 47931,
        directModel: 'deepseek-chat'
    });
    const items = byLabel(template);

    assert.equal(template[0].label, '变身一次');
    assert.equal(items['变身一次'].action, ACTIONS.cycleForm);
    assert.ok(items['大小'] && items['勿扰模式'] && items['跟随所有桌面'] && items['离开后睡着']);
    assert.ok(items['AI 干活状态'] && Array.isArray(items['AI 干活状态'].submenu));
    assert.ok(items['清空对话上下文'] && items['查看 / 管理记忆'] && items['打开配置文件']);
    assert.ok(items['切换模型'] && checkedValues(items['切换模型'])[0] === 'deepseek-chat');
    assert.ok(items['隐藏蓝宝'] && items['退出蓝宝']);
    assert.equal(items['念白音效'], undefined);
    assert.equal(items['开机自启'], undefined);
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
