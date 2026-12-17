// 从实际产物重建清单，避免不同架构的同名 latest*.yml 互相覆盖。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { version } = require('../package.json');

function prepare(dir) {
    const hashes = new Map();
    const windows = [], mac = [];
    function read(name) {
        const file = path.join(dir,name);
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || !stat.size) throw Error('缺少有效产物 ' + name);
        const data = fs.readFileSync(file);
        hashes.set(name,createHash('sha256').update(data).digest('hex'));
        return { url:name, sha512:createHash('sha512').update(data).digest('base64'), size:stat.size };
    }
    for (const arch of ['x64','arm64']) {
        const base = 'lanbao-pet-' + version + '-' + arch;
        windows.push(read(base + '-setup.exe'));
        read(base + '-setup.exe.blockmap');
        read(base + '.exe');
        for (const ext of ['zip','dmg']) {
            mac.push(read(base + '.' + ext));
            read(base + '.' + ext + '.blockmap');
        }
    }
    const releaseDate = new Date().toISOString();
    for (const [name,files] of [['latest.yml',windows],['latest-mac.yml',mac]]) {
        const rows = ['version: ' + version,'files:'];
        for (const f of files) rows.push('  - url: ' + f.url,'    sha512: ' + f.sha512,'    size: ' + f.size);
        rows.push('path: ' + files[0].url, 'sha512: ' + files[0].sha512, "releaseDate: '" + releaseDate + "'");
        fs.writeFileSync(path.join(dir,name),rows.join('\n')+'\n');
        read(name);
    }
    fs.writeFileSync(path.join(dir,'SHA256SUMS'),Array.from(hashes,([file,hash])=>hash+'  '+file+'\n').join(''));
    return [...hashes.keys(),'SHA256SUMS'];
}
if (require.main === module) {
    if (!process.argv[2]) throw Error('请提供构建产物目录');
    console.log(prepare(process.argv[2]).join('\n'));
}
module.exports = { prepare };
