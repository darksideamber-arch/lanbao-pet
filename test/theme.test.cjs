const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('node:url');

const theme = import(pathToFileURL(path.join(__dirname, '..', 'renderer/theme.mjs')).href);

test('每天 19:00 进深色、07:00 回浅色，边界要准', async () => {
    const { resolveTheme } = await theme;

    assert.equal(resolveTheme(18), 'light');
    assert.equal(resolveTheme(19), 'dark', '19 点整进入深色');
    assert.equal(resolveTheme(23), 'dark');
    assert.equal(resolveTheme(0), 'dark');
    assert.equal(resolveTheme(6), 'dark');
    assert.equal(resolveTheme(7), 'light', '7 点整回到浅色');
    assert.equal(resolveTheme(12), 'light');
    assert.equal(resolveTheme('21'), 'dark');
    assert.equal(resolveTheme(undefined), 'light');
});

test('启动时会立刻应用一次，之后每分钟检查并跨过时间点切换', async () => {
    const { startAutoTheme } = await theme;

    const root = { dataset: {}, style: {} };
    const scheduled = [];
    let hour = 18;
    const handle = startAutoTheme({
        now: () => ({ getHours: () => hour }),
        root,
        setTimer: (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; },
        clearTimer: () => {}
    });

    assert.equal(root.dataset.theme, 'light', '18 点启动是浅色');
    assert.equal(root.style.colorScheme, 'light');
    assert.equal(scheduled[0].ms, 60 * 1000, '每分钟检查一次');

    hour = 20;
    scheduled[0].fn();
    assert.equal(root.dataset.theme, 'dark', '到点自动切深色');
    assert.equal(root.style.colorScheme, 'dark');

    hour = 8;
    scheduled[0].fn();
    assert.equal(root.dataset.theme, 'light', '白天切回浅色');

    handle.stop();
});

test('renderer 入口真的启动了自动主题', () => {
    const fs = require('fs');
    const source = fs.readFileSync(path.join(__dirname, '..', 'renderer/app.mjs'), 'utf8');
    assert.ok(source.includes("from './theme.mjs'"), '入口要引入主题模块');
    assert.ok(source.includes('startAutoTheme()'), '入口要启动自动切换');
});
