// 将已有的 PNG 尺寸打包成 ICO。目录中的 0 代表宽或高为 256。
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
const sizes = [16, 24, 32, 48, 64, 128, 256];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
const images = sizes.map((size, i) => {
    const name = size === 24 || size === 48 ? `icon-${size}.png`
        : size === 64 ? 'icon.iconset/icon_32x32@2x.png' : `icon.iconset/icon_${size}x${size}.png`;
    const png = fs.readFileSync(path.join(dir, name));
    if (png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) throw Error('尺寸不符 ' + name);
    const entry = 6 + 16 * i;
    header[entry] = header[entry + 1] = size % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(png[25] === 6 ? 32 : 24, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
    return png;
});
fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([header, ...images]));
