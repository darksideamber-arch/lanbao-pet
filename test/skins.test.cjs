const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listSkins, ensureSkinDir, SKIN_STATES } = require('../skins');

test('皮肤工坊：扫 userData/skins 里带 idle 图片的文件夹，各状态按约定找图', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-skins-'));

    try {
        fs.mkdirSync(path.join(root, '我的皮肤'));
        fs.writeFileSync(path.join(root, '我的皮肤', 'idle.png'), 'x');
        fs.writeFileSync(path.join(root, '我的皮肤', 'sleep.webp'), 'x');
        fs.mkdirSync(path.join(root, '空文件夹'));

        const skins = listSkins(root);
        assert.equal(skins.length, 1, '没有 idle 的文件夹不算皮肤');
        assert.equal(skins[0].id, '我的皮肤');
        assert.ok(skins[0].states.idle.startsWith('file://'));
        assert.ok(skins[0].states.sleep.endsWith('sleep.webp'));
        assert.equal(skins[0].states.serve, skins[0].states.idle, '没放的状态沿用 idle');

        assert.deepEqual(Object.keys(skins[0].states), SKIN_STATES);

        const dir = ensureSkinDir(path.join(root, '新目录'));
        assert.ok(fs.existsSync(path.join(dir, 'README.txt')), '要生成一份说明');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('皮肤工坊：设置窗口能选皮肤并打开皮肤文件夹，skins.js 打进包里', () => {
    const fs2 = fs;
    const read = (f) => fs2.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const html = read('settings.html');
    const js = read('settings-window.js');
    const main = read('main.js');
    const pkg = JSON.parse(read('package.json'));

    assert.ok(html.includes('id="sel-skin"'));
    assert.ok(js.includes('patch({ skinId: els.skin.value })'));
    assert.ok(main.includes("ipcMain.handle('open-skins-folder'"));
    assert.ok(pkg.build.files.includes('skins.js'));
});
