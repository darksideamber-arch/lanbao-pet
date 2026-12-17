// 可携带的加密备份。只导出白名单中的用户数据，不读取 API 配置、令牌和第三方工具配置。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const { writeFileAtomic } = require('./safe-write');
const { normalizeSettings, isBuiltinSkin } = require('./settings');
const { normalizeEntries } = require('./chat-log');
const { listSkins, SKIN_STATES } = require('./skins');
const { cleanName, readSkin, saveSkin, inspect } = require('./skin-library');
const { scheduleOf } = require('./important-dates');

const HEADER = Buffer.from('LANBAO01');
const MAX = 128 * 1024 * 1024;
const LOCAL = ['openAtLogin','windowPosition','standbyPosition','setupCompleted','setupStep'];
const FILES = ['settings.json','memory.json','chat-history.json'].flatMap(f => [f, f + '.bak']);
const JOURNAL = '.lanbao-restoring';
const fail = message => { throw Object.assign(new Error(message), { userMessage: message }); };
const invalid = () => fail('备份内容不完整或格式不受支持，原数据未更改。');
const isObject = o => o && typeof o === 'object' && !Array.isArray(o);
const privateWrite = (file, bytes) => writeFileAtomic(file, bytes, { mode:0o600 });

function portable(settings) {
    const prefs = normalizeSettings(settings);
    for (const key of LOCAL) delete prefs[key];
    return prefs;
}

async function captureSkins(root) {
    const dir = path.join(root,'skins');
    if (!fs.existsSync(dir)) return [];
    if (!fs.lstatSync(dir).isDirectory()) fail('请先检查皮肤目录。');
    fs.readdirSync(dir);
    let size = 0;
    const skins = [];
    for (const { id } of listSkins(dir)) {
        cleanName(id);
        const files = {};
        for (const [slot, bytes] of Object.entries(await readSkin(dir,id))) {
            size += bytes.length;
            if (size > 90 * 1024 * 1024) fail('皮肤图片合计超过 90 MB，请先分别导出大皮肤。');
            files[slot] = bytes.toString('base64');
        }
        skins.push({ id, files });
    }
    return skins;
}

function validate(data) {
    if (data?.version !== 1 || !isObject(data.settings) || !Array.isArray(data.skins)
        || !Array.isArray(data.memory) || data.memory.length > 200 || !Array.isArray(data.chat)
        || data.chat.length > 200 || !Number.isFinite(data.createdAt)) invalid();
    // 2.6.4 及更早的备份没有总开关，旧记忆也未逐条授权。
    if (!Object.hasOwn(data.settings, 'memoryCare')) data.settings.memoryCare = true;
    const settings = portable(data.settings);
    for (const key of Object.keys(settings)) {
        if (JSON.stringify(data.settings[key]) !== JSON.stringify(settings[key])) invalid();
    }
    const ids = new Set();
    for (const m of data.memory) {
        if (!isObject(m) || typeof m.id !== 'string' || !m.id || ids.has(m.id) ||
            typeof m.content !== 'string' || !m.content.trim() || typeof m.updatedAt !== 'string' ||
            !Number.isFinite(Date.parse(m.updatedAt)) || !Array.isArray(m.keywords) ||
            m.keywords.some(k => typeof k !== 'string')) invalid();
        ids.add(m.id);
        scheduleOf(m);
    }
    if (data.chat.some(c => !isObject(c) || typeof c.user !== 'string' ||
        typeof c.assistant !== 'string' || !Number.isFinite(c.at))) invalid();
    const names = new Set();
    for (const skin of data.skins) {
        if (!isObject(skin) || typeof skin.id !== 'string' || !isObject(skin.files) || !skin.files.idle) invalid();
        const key = cleanName(skin.id).toLowerCase();
        if (names.has(key)) invalid();
        names.add(key);
        let size = 0;
        for (const [slot, encoded] of Object.entries(skin.files)) {
            if (!SKIN_STATES.includes(slot) || typeof encoded !== 'string' || encoded.length > 11200000) invalid();
            const bytes = Buffer.from(encoded, 'base64');
            if (bytes.toString('base64') !== encoded) invalid();
            inspect(bytes);
            size += bytes.length;
        }
        if (size > 32 * 1024 * 1024) invalid();
    }
    return { ...data, settings, chat:normalizeEntries(data.chat) };
}

function snapshot(core, skins) {
    return validate({ version:1, createdAt:Date.now(), settings:portable(core.settings),
        memory:core.memory, chat:core.chat, skins });
}

async function keyFor(password, salt) {
    if (typeof password !== 'string' || password.trim().length < 8 || password.length > 256)
        fail('请输入 8 至 256 个字符的备份密码。');
    return scrypt(password, salt, 32, { N:32768, r:8, p:1, maxmem:64*1024*1024 });
}

async function prepareSeal(password) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = await keyFor(password, salt);
    let used = false;
    return data => {
        if (used) throw Error('备份加密器不能复用');
        used = true;
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        key.fill(0);
        cipher.setAAD(HEADER);
        const raw = Buffer.from(JSON.stringify(data));
        if (raw.length + 52 > MAX) fail('备份超过 128 MB，请先精简皮肤。');
        const content = cipher.update(raw);
        return Buffer.concat([HEADER, salt, iv, content, cipher.final(), cipher.getAuthTag()]);
    };
}

async function decrypt(bytes, password) {
    if (bytes.length <= 52 || bytes.length > MAX || !bytes.subarray(0,8).equals(HEADER)) invalid();
    const key = await keyFor(password, bytes.subarray(8,24));
    try {
        const cipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(24,36));
        cipher.setAAD(HEADER);
        cipher.setAuthTag(bytes.subarray(-16));
        const raw = Buffer.concat([cipher.update(bytes.subarray(36,-16)), cipher.final()]);
        return validate(JSON.parse(raw.toString('utf8')));
    } catch { fail('密码不正确或备份已损坏，原数据未更改。'); }
    finally { key.fill(0); }
}

// 恢复只新增皮肤。同名同图复用，同名不同图另存，绝不覆盖用户手工放入的文件。
async function stage(root, data, current, local) {
    const tmp = fs.mkdtempSync(path.join(root,'.lanbao-stage-'));
    try {
        const target = path.join(root,'skins');
        const prefs = normalizeSettings({ ...data.settings, ...Object.fromEntries(LOCAL.map(k=>[k, local[k]])) });
        const existing = new Map(current.map(s => [cleanName(s.id).toLowerCase(), s]));
        const taken = new Set(fs.existsSync(target) ? fs.readdirSync(target).map(n => n.normalize('NFC').toLowerCase()) : []);
        const added = [];
        for (const { id, files } of data.skins) {
            const base = cleanName(id);
            let name = base;
            let reuse = false;
            for (let n=2; taken.has(name.toLowerCase()); n++) {
                const previous = existing.get(name.toLowerCase());
                if (previous && SKIN_STATES.every(key => previous.files[key] === files[key])) {
                    name = previous.id;
                    reuse = true;
                    break;
                }
                name = base.slice(0,54).trim() + ' (' + n + ')';
            }
            if (!reuse) {
                await saveSkin(path.join(tmp,'skins'), { name, files:Object.fromEntries(
                    Object.entries(files).map(([slot,raw]) => [slot, Buffer.from(raw,'base64')])) });
                taken.add(name.toLowerCase());
                added.push(name);
            }
            if (data.settings.skinId === id) prefs.skinId = name;
        }
        if (!isBuiltinSkin(data.settings.skinId) && !data.skins.some(s => s.id === data.settings.skinId)) prefs.skinId = '';
        for (const [file, value] of [['settings.json', prefs], ['memory.json',data.memory], ['chat-history.json',data.chat]]) {
            const raw = JSON.stringify(value,null,2);
            privateWrite(path.join(tmp,file),raw);
            privateWrite(path.join(tmp,file+'.bak'),raw);
        }
        privateWrite(path.join(tmp,'added.json'), JSON.stringify(added));
        return tmp;
    } catch (error) {
        fs.rmSync(tmp,{recursive:true,force:true});
        throw error;
    }
}

function discard(dir) {
    const retired = dir + '-finished-' + crypto.randomUUID();
    fs.renameSync(dir, retired);
    try { fs.rmSync(retired,{recursive:true,force:true}); } catch { /* 已提交，清理失败不回滚 */ }
}

// 中途断电则下次读取设置之前回滚。每一步都可以再次执行。
function recover(root) {
    const tx = path.join(root,JOURNAL);
    if (!fs.existsSync(tx)) return;
    const added = JSON.parse(fs.readFileSync(path.join(tx,'added.json'),'utf8'));
    for (const name of added) {
        if (cleanName(name) !== name) invalid();
        const src = path.join(tx,'skins',name);
        const dest = path.join(root,'skins',name);
        if (!fs.existsSync(src) && fs.existsSync(dest)) fs.renameSync(dest,src);
    }
    for (const file of FILES) {
        const old = path.join(tx,'old-'+file);
        const live = path.join(root,file);
        const next = path.join(tx,file);
        if (!fs.existsSync(next) && fs.existsSync(live)) fs.renameSync(live,next);
        if (fs.existsSync(old)) fs.renameSync(old,live);
    }
    discard(tx);
}

function commit(root, tmp) {
    const tx = path.join(root,JOURNAL);
    const skins = path.join(root,'skins');
    fs.mkdirSync(skins,{recursive:true});
    if (!fs.lstatSync(skins).isDirectory() || fs.existsSync(tx)) invalid();
    const added = JSON.parse(fs.readFileSync(path.join(tmp,'added.json'),'utf8'));
    if (added.some(name => fs.existsSync(path.join(skins,name)))) fail('皮肤已变化，请重试。');
    fs.renameSync(tmp,tx);
    try {
        for (const file of FILES) {
            const live = path.join(root,file);
            if (fs.existsSync(live)) {
                if (!fs.lstatSync(live).isFile()) invalid();
                fs.renameSync(live,path.join(tx,'old-'+file));
            }
            fs.renameSync(path.join(tx,file),live);
        }
        for (const name of added) fs.renameSync(path.join(tx,'skins',name),path.join(skins,name));
        discard(tx);
    } catch (error) {
        recover(root);
        throw error;
    }
}

module.exports = { MAX, prepareSeal, decrypt, captureSkins, snapshot, stage, commit, recover, privateWrite };
