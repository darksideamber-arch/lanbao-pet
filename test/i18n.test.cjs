const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createI18n, normalizeLocale } = require('../locales/i18n');

const DIR = path.join(__dirname, '..', 'locales');

test('系统语言决定用哪份文案，认不出就回退中文', () => {
    assert.equal(normalizeLocale('zh-Hans-CN'), 'zh-CN');
    assert.equal(normalizeLocale('zh-CN'), 'zh-CN');
    assert.equal(normalizeLocale('en-US'), 'en');
    assert.equal(normalizeLocale('en'), 'en');
    assert.equal(normalizeLocale('ja-JP'), 'zh-CN');
    assert.equal(normalizeLocale(''), 'zh-CN');
    assert.equal(normalizeLocale(undefined), 'zh-CN');
});

test('中英文案都能取到，并且支持占位符', () => {
    const zh = createI18n({ locale: 'zh-CN', dir: DIR });
    const en = createI18n({ locale: 'en', dir: DIR });

    assert.equal(zh.t('notify.workWaiting', { source: 'Codex' }), 'Codex 在等你确认');
    assert.equal(en.t('notify.workWaiting', { source: 'Codex' }), 'Codex is waiting for your approval');
    assert.equal(zh.t('app.trayTooltip'), '蓝宝桌宠');
    assert.equal(en.t('app.trayTooltip'), 'Lanbao Pet');
});

test('缺 key 时回退到中文，再缺就原样返回 key', () => {
    const fs = require('fs');
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-i18n-'));
    fs.writeFileSync(path.join(dir, 'zh-CN.json'), JSON.stringify({ only: { zh: '只有中文' } }));
    fs.writeFileSync(path.join(dir, 'en.json'), JSON.stringify({ only: {} }));
    try {
        const en = createI18n({ locale: 'en', dir });
        assert.equal(en.t('only.zh'), '只有中文', '英文缺这个 key 时回退中文');
        assert.equal(en.t('不存在.的key'), '不存在.的key', '两边都没有就返回 key');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('英文有自己文案时用英文，不会错拿中文', () => {
    const en = createI18n({ locale: 'en', dir: DIR });
    assert.equal(en.t('notify.workErrorHint'), 'Switch back to the tool to investigate');
});

test('占位符没有传值时保留原样，避免出现 undefined', () => {
    const zh = createI18n({ locale: 'zh-CN', dir: DIR });
    assert.match(zh.t('notify.workWaiting'), /\{source\}/);
});
