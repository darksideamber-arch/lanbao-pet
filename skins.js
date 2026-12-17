// 皮肤工坊：玩家在 userData/skins/<皮肤名>/ 里放图片，就能替换蓝宝的固定皮肤。
// 约定：idle / serve / coffee / eat / sleep 五个状态，文件名用 <状态>.<扩展名>（png / webp / jpg / gif 都行）。
// 只放 idle 也可以，其他状态会沿用 idle。
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const SKIN_STATES = ['idle', 'serve', 'coffee', 'eat', 'sleep'];
const SKIN_EXTS = ['webp', 'png', 'jpg', 'jpeg', 'gif'];

const SKIN_README = `蓝宝皮肤工坊
============

在这个文件夹里新建一个子文件夹（名字随便起，比如「我的蓝宝」），放进去这几张图：

  idle.png     待机（必须有）
  serve.png    互动 / 聊天
  coffee.png   咖啡时间
  eat.png      干饭
  sleep.png    睡觉

支持 png / webp / jpg / gif。只要放了 idle 就行，其他状态没放会沿用 idle。

然后回到 设置 → 外观 → 皮肤，点「刷新」再选上你的皮肤。
建议图片是方形、透明背景（640×640 以上更清晰）。
`;

function findImage(dir, base) {
    for (const ext of SKIN_EXTS) {
        const file = path.join(dir, `${base}.${ext}`);
        if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
    return '';
}

function listSkins(rootDir) {
    const skins = [];
    let entries = [];

    try {
        entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch (error) {
        return skins;
    }

    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const dir = path.join(rootDir, entry.name);
        const idle = findImage(dir, 'idle');
        if (!idle) continue; // 没有 idle 的文件夹不算皮肤

        const states = {};
        for (const state of SKIN_STATES) {
            states[state] = pathToFileURL(findImage(dir, state) || idle).href;
        }

        skins.push({ id: entry.name, name: entry.name, states });
    }

    return skins.sort((a, b) => a.name.localeCompare(b.name));
}

function ensureSkinDir(rootDir) {
    fs.mkdirSync(rootDir, { recursive: true });
    const readme = path.join(rootDir, 'README.txt');
    if (!fs.existsSync(readme)) {
        try { fs.writeFileSync(readme, SKIN_README, 'utf8'); } catch (error) {}
    }
    return rootDir;
}

module.exports = { SKIN_STATES, SKIN_README, listSkins, ensureSkinDir };
