// 最小可用的 i18n 骨架：按系统语言挑一份 JSON，缺 key 回退到中文。
// 目前覆盖主进程的托盘/通知/更新文案；renderer 里的台词体量大，后续再接。
const fs = require('fs');
const path = require('path');

const SUPPORTED = Object.freeze(['zh-CN', 'en']);
const FALLBACK = 'zh-CN';

function normalizeLocale(raw) {
    const value = String(raw || '').toLowerCase();
    if (!value) return FALLBACK;
    if (SUPPORTED.includes(raw)) return raw;
    if (value.startsWith('en')) return 'en';
    return FALLBACK;
}

function readLocale(locale, dir = __dirname) {
    try {
        return JSON.parse(fs.readFileSync(path.join(dir, `${locale}.json`), 'utf8'));
    } catch (_error) {
        return {};
    }
}

function lookup(table, key) {
    return key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), table);
}

function interpolate(text, vars) {
    return String(text).replace(/\{(\w+)\}/g, (_match, name) => (vars && name in vars ? String(vars[name]) : `{${name}}`));
}

function createI18n({ locale = FALLBACK, dir = __dirname } = {}) {
    const active = normalizeLocale(locale);
    const table = readLocale(active, dir);
    const fallbackTable = active === FALLBACK ? table : readLocale(FALLBACK, dir);

    function t(key, vars) {
        const value = lookup(table, key) ?? lookup(fallbackTable, key);
        if (typeof value !== 'string') return key;
        return interpolate(value, vars);
    }

    return { locale: active, t };
}

module.exports = { FALLBACK, SUPPORTED, createI18n, normalizeLocale };
