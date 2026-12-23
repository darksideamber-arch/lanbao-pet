'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {normalizeSoundPicks} = require('./sounds');
const {SKIN_STATES, listSkins} = require('./skins');
const {writeFileAtomic} = require('./safe-write');

const forms = ['lanbao','caishen','niuma','zhenhuan'];
const maxBytes = 45 * 1024 * 1024;
const lineKeys = ['pet','talk','start','done','waiting','error'];
function lines(data) {
    const result = {};
    for (const key of lineKeys) {
        const value = data?.[key];
        if (typeof value === 'string' && value.trim()) result[key] = value.trim().slice(0,90);
    }
    return result;
}
function normalizeRole(raw) {
    const {cleanName} = require('./skin-library');
    if (!raw || !forms.includes(raw.petForm) || typeof raw.name !== 'string' ||
        typeof raw.chatPersona !== 'string' || raw.chatPersona.length > 6000) throw Error('请检查套装名称、性格和人格文本');
    let skinId = raw.skinId || '';
    if (skinId && !forms.some(id => skinId === 'builtin:' + id)) skinId = cleanName(skinId);
    return {name:cleanName(raw.name),petForm:raw.petForm,skinId,chatPersona:raw.chatPersona.trim().replace(/\r\n/g,'\n'),
        soundPicks:normalizeSoundPicks(raw.soundPicks), roleLines:lines(raw.roleLines)};
}
function rolePrefs(raw) {
    const prefs = {};
    const roles = [];
    if (Array.isArray(raw.roles)) for (const role of raw.roles.slice(0,100)) {
        try { roles.push(normalizeRole(role)); } catch { /* 跳过损坏的本地条目 */ }
    }
    if (roles.length) prefs.roles = roles;
    const active = lines(raw.roleLines);
    if (Object.keys(active).length) prefs.roleLines = active;
    return prefs;
}
async function encodePack(raw, root) {
    const {readSkin} = require('./skin-library');
    const role = normalizeRole(raw);
    const images = {};
    if (role.skinId && !role.skinId.startsWith('builtin:')) {
        const files = await readSkin(root,role.skinId);
        for (const [slot, bytes] of Object.entries(files)) images[slot] = bytes.toString('base64');
        role.skinId = '';
    }
    return JSON.stringify({format:'blumi-role',version:1,role,images});
}
function decodePack(text) {
    const {inspect} = require('./skin-library');
    if (Buffer.byteLength(text) > maxBytes) throw Error('套装文件不能超过 45 MB');
    let data;
    try { data = JSON.parse(text); } catch { throw Error('文件损坏，请重新下载 .blumi 套装'); }
    if (data?.format !== 'blumi-role' || data.version !== 1 || !data.images || typeof data.images !== 'object' || Array.isArray(data.images)) throw Error('不支持此套装格式');
    const role = normalizeRole(data.role);
    if (role.skinId && !role.skinId.startsWith('builtin:')) throw Error('套装不能引用本机皮肤路径');
    const files = {};
    let total = 0;
    for (const [slot, encoded] of Object.entries(data.images)) {
        if (!SKIN_STATES.includes(slot) || typeof encoded !== 'string' || encoded.length > 11200000) throw Error('套装图片不符合要求');
        const bytes = Buffer.from(encoded, 'base64');
        total += bytes.length;
        if (total > 32 * 1024 * 1024) throw Error('套装图片超过 32 MB');
        inspect(bytes);
        files[slot] = bytes;
    }
    if (total && (!files.idle || role.skinId)) throw Error('请检查待机图和皮肤设置');
    return {role,files};
}
function unique(base, names) {
    const taken = new Set(names.map(n => n.normalize('NFC').toLowerCase()));
    let name = base;
    for (let i=2; taken.has(name.toLowerCase()); i++) name = base.slice(0,56) + ' (' + i + ')';
    return name;
}
function registerStudio({ipcMain,dialog,owner,root,current,commit,aimir,takeFile}) {
    const {saveSkin} = require('./skin-library');
    let busy = false;
    ipcMain.handle('role-studio', async (event, action, input = {}) => {
        const win = owner();
        if (!win || win.webContents !== event.sender) throw Error('请从设置打开角色工坊');
        if (busy) throw Error('正在处理，请稍等');
        busy = true;
        const dir = root();
        try {
            const library = () => current().roles || [];
            const find = name => library().find(r => r.name === name);
            const check = role => {
                if (role.skinId && !role.skinId.startsWith('builtin:') && !listSkins(dir).some(s => s.id === role.skinId)) throw Error('皮肤已移除，请重新搭配');
            };
            if (action === 'default') {
                commit({petForm:'lanbao',skinId:'',chatPersona:'',roleLines:{},soundPicks:normalizeSoundPicks()});
                return '已换回蓝宝和默认音色';
            }
            if (action === 'remove') {
                commit({roles: library().filter(r => r.name !== input.name)});
                return '已移除套装，保留皮肤、人格和当前搭配';
            }
            if (action === 'use') {
                const role = find(input.name);
                if (!role) throw Error('未找到套装');
                check(role);
                commit(role);
                return '已换上「' + role.name + '」';
            }
            if (action === 'export') {
                const role = find(input.name);
                if (!role) throw Error('请选择已保存的套装');
                const {filePath,canceled} = await dialog.showSaveDialog(win, {title:'导出角色套装',defaultPath:role.name+'.blumi',
                    filters:[{name:'Blumi 角色套装',extensions:['blumi']}]});
                if (canceled) return;
                writeFileAtomic(filePath, await encodePack(role,dir),{mode:0o600});
                return '已导出「' + role.name + '」';
            }
            let role, files;
            if (action === 'import' || action === 'file') {
                let file = action === 'file' ? takeFile() : null;
                if (action === 'import') {
                    const selected = await dialog.showOpenDialog(win,{properties:['openFile'], filters:[{name:'Blumi 角色套装',extensions:['blumi']}]});
                    file = selected.filePaths[0];
                }
                if (!file) return;
                const stat = await fs.lstat(file);
                if (!stat.isFile() || stat.size > maxBytes || !/\.blumi$/i.test(file)) throw Error('请选择 45 MB 以内的 .blumi 文件');
                ({role,files} = decodePack(await fs.readFile(file,'utf8')));
                const result = await dialog.showMessageBox(win,{type:'question',message:'导入并启用「' + role.name + '」？',
                    detail:'会切换皮肤、性格、互动台词和提示音。聊天人格会随对话发给模型，仅导入你信任的套装。\n\n' +
                        (role.chatPersona || '使用内置性格') + '\n\n' + Object.values(role.roleLines).join('\n'),
                    buttons:['导入并启用','取消'],defaultId:1,cancelId:1});
                if (result.response !== 0) return;
            } else if (action === 'aimir') {
                role = normalizeRole({name:'艾米尔',petForm:'lanbao',chatPersona:aimir});
                files = {};
                for (const k of SKIN_STATES) files[k] = await fs.readFile(path.join(__dirname,'docs/aimir',k+'.webp'));
            } else if (action === 'save') {
                const previous = input.previous && find(input.previous);
                if (input.previous && !previous) throw Error('套装已变化，请重新打开工坊');
                role = normalizeRole({...input, soundPicks:previous?.soundPicks || current().soundPicks});
                check(role);
                if (previous) {
                    const roles = library().filter(r => r !== previous);
                    if (unique(role.name,roles.map(r => r.name)) !== role.name) throw Error('已有同名套装，请换一个名字');
                    commit({...role,roles:library().map(r => r === previous ? role : r)});
                    return '已更新并换上「' + role.name + '」';
                }
            } else throw Error('未知操作');
            if (library().length >= 100) throw Error('已保存 100 套，请先移除不用的套装');
            role.name = unique(role.name,library().map(r => r.name));
            let created;
            if (files?.idle) {
                const name = unique(role.name,listSkins(dir).map(s => s.id));
                created = role.skinId = await saveSkin(dir,{name,files});
            }
            try { commit({...role, roles:[...library(),role]}); }
            catch (error) {
                if (created) await fs.rm(path.join(dir,created),{recursive:true,force:true});
                throw error;
            }
            return '已保存并换上「' + role.name + '」';
        } finally { busy = false; }
    });
}
module.exports = { normalizeRole, rolePrefs, encodePack, decodePack, registerStudio };
