const test = require('node:test');
const assert = require('node:assert/strict');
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

test('the tray template reflects the current settings', () => {
    const settings = {
        ...DEFAULT_SETTINGS,
        scale: 1.25,
        doNotDisturb: true,
        idleSleepMinutes: 0,
        openAtLogin: true
    };
    const template = buildTrayTemplate(settings, { packaged: true, visible: false });
    const items = byLabel(template);

    assert.equal(items['显示蓝宝'].action, ACTIONS.toggleVisibility, '隐藏着的时候菜单项应该是“显示”');
    assert.equal(items['隐藏蓝宝'], undefined);
    assert.equal(items['显示蓝宝'].hint, '⌘⇧9');

    assert.deepEqual(checkedValues(items['大小']), [1.25]);
    assert.equal(items['大小'].submenu.length, 4);
    assert.ok(items['大小'].submenu.every((option) => option.type === 'radio' && option.action === ACTIONS.setScale));

    assert.equal(items['勿扰模式'].type, 'checkbox');
    assert.equal(items['勿扰模式'].checked, true);
    assert.equal(items['念白音效'].checked, false);
    assert.deepEqual(checkedValues(items['离开后睡着']), [0]);
    assert.equal(items['离开后睡着'].submenu.at(-1).label, '从不');

    assert.equal(items['开机自启'].enabled, true);
    assert.equal(items['开机自启'].checked, true);
    assert.equal(items['退出蓝宝'].action, ACTIONS.quit);
});

test('the visibility label flips with visibility', () => {
    const visible = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { visible: true }));
    assert.equal(visible['隐藏蓝宝'].action, ACTIONS.toggleVisibility);
    assert.equal(visible['显示蓝宝'], undefined);
});

test('open at login is disabled when running from source', () => {
    const fromSource = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { packaged: false }));
    const packaged = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { packaged: true }));

    assert.equal(fromSource['开机自启'].enabled, false);
    assert.equal(packaged['开机自启'].enabled, true);
    assert.equal(packaged['开机自启'].checked, DEFAULT_SETTINGS.openAtLogin);
});

test('AI work status linking is a checkbox in the tray, and the setup can only be copied while the receiver is listening', () => {
    const settings = { ...DEFAULT_SETTINGS, workStatus: false };

    const off = byLabel(buildTrayTemplate(settings, { statusPort: 47931 }));
    assert.equal(off['AI 干活状态联动'].type, 'checkbox');
    assert.equal(off['AI 干活状态联动'].checked, false);
    assert.equal(off['AI 干活状态联动'].action, ACTIONS.toggleWorkStatus);
    assert.equal(off['复制接入配置'].enabled, false, '联动关着时没有可复制的接入配置');
    assert.equal(off['复制接入配置'].hint, '');

    const on = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { statusPort: 47931 }));
    assert.equal(on['AI 干活状态联动'].checked, true);
    assert.equal(on['复制接入配置'].enabled, true);
    assert.equal(on['复制接入配置'].hint, '127.0.0.1:47931', '地址跟着实际监听的端口走');
    assert.equal(on['复制接入配置'].action, ACTIONS.copyWorkStatusSetup);

    // 开关是开着的，但端口还没连上（比如正在启动）：同样复制不了
    const starting = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { statusPort: null }));
    assert.equal(starting['复制接入配置'].enabled, false);

    const elsewhere = byLabel(buildTrayTemplate(DEFAULT_SETTINGS, { statusPort: 51234 }));
    assert.equal(elsewhere['复制接入配置'].hint, '127.0.0.1:51234', '换了端口，地址也跟着换');
});

test('the work status items stay out of the right-click menu', () => {
    const items = byLabel(buildContextMenuTemplate(DEFAULT_SETTINGS, { visible: true }));

    assert.equal(items['AI 干活状态联动'], undefined);
    assert.equal(items['复制接入配置'], undefined);
});

test('the context menu has the everyday items and leaves out open at login', () => {
    const template = buildContextMenuTemplate(DEFAULT_SETTINGS, { visible: true });
    const items = byLabel(template);

    assert.equal(template[0].label, '变身一次');
    assert.equal(items['变身一次'].action, ACTIONS.cycleForm);
    assert.ok(items['大小'] && items['勿扰模式'] && items['念白音效'] && items['离开后睡着'] && items['隐藏蓝宝'] && items['退出蓝宝']);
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
