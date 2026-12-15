// 提示音：目录与可选音色来自 assets/sounds/manifest.json（用户选好的 35 个音效）。
// 这里只有纯数据，不碰 Electron；设置窗口和渲染层都从同一份目录取值。

const manifest = require('./assets/sounds/manifest.json');

const SOUND_CATEGORY_IDS = Object.freeze(manifest.categories.map((category) => category.id));

// 给界面用的完整目录（id / label / hint / default / files:[{ file, name }]）
function listSoundCategories() {
    return manifest.categories.map((category) => ({
        id: category.id,
        label: category.label,
        hint: category.hint || '',
        default: category.default,
        files: category.files.map((entry) => ({ file: entry.file, name: entry.name || entry.file }))
    }));
}

// 把设置里存的 soundPicks 修成一份完整的“类别 → 文件”映射：
// 未知的类别丢掉；文件不在这个类别的目录里就回到该类别的默认音。
// 空字符串 = 用户给这一类选了「静音」，要原样保留，不能当成没填。
function normalizeSoundPicks(rawPicks) {
    const raw = rawPicks && typeof rawPicks === 'object' && !Array.isArray(rawPicks) ? rawPicks : {};
    const picks = {};

    for (const category of manifest.categories) {
        const candidate = typeof raw[category.id] === 'string' ? raw[category.id] : null;
        if (candidate === '') {
            picks[category.id] = '';
            continue;
        }
        const known = category.files.some((entry) => entry.file === candidate);
        picks[category.id] = known ? candidate : category.default;
    }

    return picks;
}

module.exports = { SOUND_CATEGORY_IDS, listSoundCategories, normalizeSoundPicks };
