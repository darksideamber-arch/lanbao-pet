const fs = require('node:fs');
const path = require('node:path');
const backup = require('./pet-backup');
const { getPrimaryFilePath } = require('./storage');

function registerBackup({ app, dialog, ipcMain, shell, getWindow, readCore, stopWrites }) {
    let busy = false;
    const filters = [{ name:'Blumi 加密备份', extensions:['lanbao'] }];
    ipcMain.handle('pet-backup', async (event, action, password) => {
        const win = getWindow();
        if (!win || win.isDestroyed() || event.sender !== win.webContents) return { error:'请从设置窗口操作。' };
        if (busy) return { error:'上次操作还在进行，请稍候。' };
        busy = true;
        let tmp;
        try {
            const root = app.getPath('userData');
            if (path.dirname(getPrimaryFilePath('settings.json')) !== root)
                return { error:'当前数据与皮肤目录不一致，无法安全迁移。' };
            const folder = path.join(root,'Backups');
            if (action === 'folder') {
                fs.mkdirSync(folder,{recursive:true,mode:0o700});
                return await shell.openPath(folder) ? { error:'无法打开备份文件夹。' } : { ok:true };
            }
            if (action === 'export') {
                const { canceled, filePath } = await dialog.showSaveDialog(win, {
                    title:'保存加密备份', defaultPath:'蓝宝备份-' + Date.now() + '.lanbao', filters
                });
                if (canceled) return { canceled:true };
                if (path.extname(filePath).toLowerCase() !== '.lanbao' || fs.lstatSync(filePath,{throwIfNoEntry:false})?.isSymbolicLink())
                    return { error:'请选择扩展名为 .lanbao 的普通文件。' };
                const seal = await backup.prepareSeal(password);
                const skins = await backup.captureSkins(root);
                const data = backup.snapshot(readCore(),skins);
                backup.privateWrite(filePath,seal(data));
                return { ok:true, message:'已加密备份 ' + data.memory.length + ' 条记忆、' + data.chat.length + ' 组对话和 ' + skins.length + ' 套皮肤。' };
            }
            if (action !== 'restore') return { error:'无法识别操作。' };
            const { canceled, filePaths } = await dialog.showOpenDialog(win, {
                title:'选择 Blumi 备份', properties:['openFile'], filters
            });
            if (canceled) return { canceled:true };
            const file = filePaths[0];
            const stat = fs.lstatSync(file);
            if (!stat.isFile() || stat.size > backup.MAX) return { error:'请选择不超过 128 MB 的 Blumi 备份。' };
            const data = await backup.decrypt(await fs.promises.readFile(file), password);
            const answer = await dialog.showMessageBox(win, {
                type:'warning', buttons:['取消','恢复并重启 Blumi'], defaultId:0, cancelId:0,
                message:'用这份备份替换当前设置、记忆和聊天记录？',
                detail:new Date(data.createdAt).toLocaleString('zh-CN') + ' · ' + data.memory.length + ' 条记忆、' +
                    data.chat.length + ' 组对话、' + data.skins.length + ' 套皮肤。\n\n保留已有皮肤，同名不同图另存。当前数据会先用本次密码加密保存到「恢复前备份」。Blumi 将重启，未发送的草稿不会保留。'
            });
            if (answer.response !== 1) return { canceled:true };
            const seal = await backup.prepareSeal(password);
            const skins = await backup.captureSkins(root);
            tmp = await backup.stage(root,data,skins,readCore().settings);
            if (win.isDestroyed()) return { canceled:true };
            // 从读取最新数据到退出不跨异步边界，避免旧缓存或在途聊天覆盖恢复后的文件。
            const before = backup.snapshot(readCore(),skins);
            fs.mkdirSync(folder,{recursive:true,mode:0o700});
            backup.privateWrite(path.join(folder,'恢复前-'+Date.now()+'.lanbao'),seal(before));
            backup.commit(root,tmp);
            tmp = null;
            stopWrites();
            app.relaunch();
            app.exit(0);
            return {ok:true};
        } catch (error) {
            return { error:error.userMessage || '操作未完成，请检查备份内容、皮肤文件、磁盘空间和读写权限。' };
        } finally {
            busy = false;
            if (tmp) fs.rmSync(tmp,{recursive:true,force:true});
        }
    });
}
module.exports = { registerBackup };
