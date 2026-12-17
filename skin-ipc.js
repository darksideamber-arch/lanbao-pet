const { dialog, shell, ipcMain } = require('electron');
const { writeFileAtomic } = require('./safe-write');
const { inspect, readSkin, saveSkin, editable, unpack, pack } = require('./skin-library');
const { isBuiltinSkin } = require('./settings');
const { ensureSkinDir, listSkins } = require('./skins');

function registerSkinIpc({ getWindow, root, current, apply, refresh }) {
    let busy = false;
    ipcMain.handle('skin-workshop', async (event, action, data = {}) => {
        const owner = getWindow();
        if (!owner || owner.webContents !== event.sender) throw Error('请从设置打开皮肤工坊');
        const dir = root();
        if (action === 'inspect') return inspect(data);
        if (action === 'unpack') return unpack(data);
        if (action === 'read') return readSkin(dir, data.id);
        if (busy) throw Error('正在处理皮肤，请稍后再试');
        busy = true;
        try {
            if (action === 'refresh') return refresh();
            if (action === 'apply') {
                if (data.id && !isBuiltinSkin(data.id) && !listSkins(dir).some(item => item.id === data.id)) throw Error('找不到这套皮肤');
                apply(data.id || '');
            } else if (action === 'save') {
                ensureSkinDir(dir);
                const id = await saveSkin(dir, data);
                if (data.use || (data.previous && current() === data.previous)) apply(id);
                else refresh();
            } else if (action === 'remove') {
                const folder = await editable(dir, data.id);
                await shell.trashItem(folder);
                if (current() === data.id) apply('');
                else refresh();
            } else if (action === 'export') {
                const buffer = await pack(await readSkin(dir, data.id));
                const result = await dialog.showSaveDialog(owner, {
                    title: '导出皮肤包', defaultPath: data.id + '.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }]
                });
                if (result.canceled) return false;
                writeFileAtomic(result.filePath, buffer);
            } else throw Error('未知操作');
            return true;
        } finally { busy = false; }
    });
}
module.exports = { registerSkinIpc };
