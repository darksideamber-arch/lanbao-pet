// 自动更新：打包后的 app 才检查更新，开发模式（npm start）一律跳过。
// 依赖 electron-updater，事件和定时器都可注入，方便在 Node 里测。

const DEFAULT_CHECK_DELAY_MS = 15 * 1000;
const RETRY_MS = 6 * 60 * 60 * 1000;

function canAutoUpdate({ isPackaged, autoUpdater }) {
    return Boolean(isPackaged) && Boolean(autoUpdater);
}

/**
 * 创建一个更新检查器。
 * notify(title, body, options) 由调用方提供（主进程显示桌面横幅）。
 * setTimer / clearTimer 可注入，测试时不真的等 15 秒。
 */
function createUpdateChecker({
    app,
    autoUpdater,
    openDownloads,
    notify = () => {},
    t = (key, vars) => (vars ? `${key}` : key),
    log = () => {},
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    checkDelayMs = DEFAULT_CHECK_DELAY_MS
} = {}) {
    let timer = null;
    let wired = false;

    function wire() {
        if (wired || !autoUpdater) return;
        wired = true;

        // 本地签名的 Mac 版和 Windows 便携版需要用户手动替换。
        autoUpdater.autoDownload = !openDownloads;
        autoUpdater.on('update-available', (info) => {
            if (openDownloads) {
                notify(t('updater.availableTitle'), t('updater.manualBody', { version: info.version }), { onClick: openDownloads });
                return;
            }
            notify(
                t('updater.availableTitle'),
                t('updater.availableBody', { version: info?.version || '' }).trim()
            );
        });
        autoUpdater.on('update-downloaded', () => {
            notify(t('updater.readyTitle'), t('updater.readyBody'), {
                onClick: () => autoUpdater.quitAndInstall()
            });
        });
        autoUpdater.on('error', (error) => {
            log(`[updater] 检查更新失败: ${error?.message || error}`);
        });
    }

    function checkNow() {
        if (!canAutoUpdate({ isPackaged: app?.isPackaged, autoUpdater })) return false;
        wire();

        Promise.resolve()
            .then(() => autoUpdater.checkForUpdates())
            .catch((error) => log(`[updater] 检查更新失败: ${error?.message || error}`));
        return true;
    }

    function start() {
        if (!canAutoUpdate({ isPackaged: app?.isPackaged, autoUpdater })) return false;
        wire();
        timer = setTimer(() => {
            timer = null;
            checkNow();
            // 检查失败或用户长时间不重启时，隔一阵再试一次
            timer = setTimer(start, RETRY_MS);
        }, checkDelayMs);
        if (timer && typeof timer.unref === 'function') timer.unref();
        return true;
    }

    function stop() {
        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }
    }

    return { start, stop, checkNow };
}

module.exports = {
    DEFAULT_CHECK_DELAY_MS,
    RETRY_MS,
    canAutoUpdate,
    createUpdateChecker
};
