// 工坊只读写已知状态的图片。ZIP 内部路径不参与任何文件系统操作。
const fs = require('node:fs/promises');
const path = require('node:path');
const { imageSize } = require('image-size');
const { fromBufferPromise } = require('yauzl');
const { ZipFile } = require('yazl');
const crc = require('buffer-crc32');
const { SKIN_STATES, listSkins } = require('./skins');

const MAX_FILE = 8 * 1024 * 1024;
const MAX_PACK = 32 * 1024 * 1024;
const part = /^(idle|serve|coffee|eat|sleep)\.(png|gif|webp|jpe?g)$/i;

function cleanName(value) {
    const name = String(value || '').trim().normalize('NFC');
    if (!name || name.length > 64 || /^[.]|[.]$|[\x00-\x1f<>:"/\\|?*]/.test(name) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) throw Error('请使用 1–64 个字的名称，不含路径或特殊符号');
    return name;
}

function inspect(bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_FILE) throw Error('每张图片须在 8 MB 以内');
    let info;
    try { info = imageSize(bytes); } catch { throw Error('无法识别图片，请重新选择'); }
    if (!['png','jpg','webp','gif'].includes(info.type)) throw Error('仅支持 PNG、JPEG、WebP 和 GIF');
    if (!info.width || !info.height || info.width > 4096 || info.height > 4096 ||
        info.width * info.height > 12000000) throw Error('图片过大或尺寸无效，请缩小到 4096 像素、1200 万像素以内');
    return info.type;
}

function validated(files) {
    if (!files?.idle) throw Error('请添加一张待机图片');
    let size = 0;
    const result = {};
    for (const key of SKIN_STATES) {
        if (!files[key]) continue;
        const type = inspect(files[key]);
        size += files[key].length;
        if (size > MAX_PACK) throw Error('一套皮肤最多 32 MB');
        result[key] = { type, bytes: Buffer.from(files[key]) };
    }
    return result;
}

async function unpack(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length > MAX_PACK) throw Error('ZIP 文件不能超过 32 MB');
    const zip = await fromBufferPromise(Buffer.from(bytes), { strictFileNames: true });
    const files = {};
    let total = 0;
    try {
        if (zip.entryCount > 60) throw Error('压缩包内文件过多');
        for await (const entry of zip.eachEntry()) {
            const name = entry.fileName;
            if (entry.isEncrypted() || ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) {
                throw Error('不支持加密文件或符号链接');
            }
            if (name.endsWith('/') || name.startsWith('__MACOSX/') || path.posix.basename(name).startsWith('.')) continue;
            const match = path.posix.basename(name).match(part);
            if (!match) continue;
            const key = match[1].toLowerCase();
            if (files[key]) throw Error('同一状态有多张图片，请每次导入一套');
            total += entry.uncompressedSize;
            if (entry.uncompressedSize > MAX_FILE || total > MAX_PACK) throw Error('解压后图片过大');
            const stream = await zip.openReadStreamPromise(entry);
            const chunks = [];
            let length = 0;
            for await (const data of stream) {
                length += data.length;
                if (length > MAX_FILE) throw Error('解压后图片过大');
                chunks.push(data);
            }
            const image = Buffer.concat(chunks);
            if (crc.unsigned(image) !== entry.crc32) throw Error('压缩包校验失败');
            files[key] = image;
        }
        if (!files.idle) throw Error('包内需要 idle.png、idle.jpg、idle.webp 或 idle.gif');
        validated(files);
        return files;
    } finally { zip.close(); }
}

async function pack(files) {
    const zip = new ZipFile();
    for (const [key, file] of Object.entries(validated(files))) {
        zip.addBuffer(file.bytes, key + '.' + file.type, { compress: false });
    }
    zip.end();
    const chunks = [];
    for await (const chunk of zip.outputStream) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    if (buffer.length > MAX_PACK) throw Error('导出包超过 32 MB，请减小图片');
    return buffer;
}

function existing(root, id) {
    if (!listSkins(root).some(item => item.id === id)) throw Error('皮肤不存在，请刷新后重试');
    return path.join(root, id);
}

async function readSkin(root, id) {
    const dir = existing(root, id);
    const files = {};
    for (const name of await fs.readdir(dir)) {
        const match = name.match(part);
        if (!match) continue;
        const file = path.join(dir, name);
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size > MAX_FILE) throw Error('图片无效或超过 8 MB');
        files[match[1].toLowerCase()] = await fs.readFile(file);
    }
    validated(files);
    return files;
}

// 保留手动放进皮肤目录的其他文件。遇到不认识的文件时只允许另存为新皮肤。
async function editable(root, id) {
    const dir = existing(root, id);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const slots = entries.map(e => e.name.match(part)?.[1].toLowerCase()).filter(Boolean);
    if (new Set(slots).size !== slots.length) throw Error('同一状态有多张图片，请先在皮肤文件夹中整理');
    if (entries.some(e => !e.isFile() || (!part.test(e.name) && e.name !== '.DS_Store'))) {
        throw Error('文件夹内还有其他文件，请先在皮肤文件夹中整理');
    }
    return dir;
}

async function saveSkin(root, { name, previous, files }) {
    const id = cleanName(name);
    const data = validated(files);
    await fs.mkdir(root, { recursive: true });
    const old = previous ? await editable(root, previous) : null;
    const dest = path.join(root, id);
    const names = await fs.readdir(root);
    if (names.some(n => n !== previous && n.normalize('NFC').toLowerCase() === id.toLowerCase())) {
        throw Error('已有同名皮肤，请换一个名字');
    }
    const tmp = await fs.mkdtemp(path.join(root, '.import-'));
    const backup = tmp + '-previous';
    try {
        for (const [key, file] of Object.entries(data)) {
            await fs.writeFile(path.join(tmp, key + '.' + file.type), file.bytes, { flag: 'wx' });
        }
        if (old) await fs.rename(old, backup);
        try { await fs.rename(tmp, dest); }
        catch (error) {
            if (old) await fs.rename(backup, old);
            throw error;
        }
    } finally { await fs.rm(tmp, { recursive: true, force: true }); }
    if (old) await fs.rm(backup, { recursive: true, force: true });
    return id;
}

module.exports = { inspect, readSkin, saveSkin, editable, unpack, pack, cleanName };
