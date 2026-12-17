const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { canAutoUpdate, createUpdateChecker } = require('../updater');
const { createI18n } = require('../locales/i18n');

const zh = createI18n({ locale: 'zh-CN', dir: path.join(__dirname, '..', 'locales') });

function fakeUpdater() {
    const handlers = new Map();
    return {
        autoDownload: false,
        checks: 0,
        on(event, fn) { handlers.set(event, fn); },
        emit(event, payload) { handlers.get(event)?.(payload); },
        checkForUpdates() { this.checks += 1; return Promise.resolve(); },
        quitAndInstall() { this.quit = true; }
    };
}

test('开发模式（未打包）不检查更新', () => {
    assert.equal(canAutoUpdate({ isPackaged: false, autoUpdater: {} }), false);
    assert.equal(canAutoUpdate({ isPackaged: true, autoUpdater: null }), false);
    assert.equal(canAutoUpdate({ isPackaged: true, autoUpdater: {} }), true);

    const checker = createUpdateChecker({ app: { isPackaged: false }, autoUpdater: fakeUpdater() });
    assert.equal(checker.start(), false);
    assert.equal(checker.checkNow(), false);
});

test('打包后会延迟检查、发现新版本会通知、下载完可点通知重启安装', async () => {
    const updater = fakeUpdater();
    const notices = [];
    let scheduled = null;
    const checker = createUpdateChecker({
        app: { isPackaged: true },
        autoUpdater: updater,
        notify: (title, body, options) => notices.push({ title, body, options }),
        t: zh.t,
        setTimer: (fn, ms) => { scheduled = { fn, ms }; return 1; },
        clearTimer: () => { scheduled = null; }
    });

    assert.equal(checker.start(), true);
    assert.ok(scheduled && scheduled.ms > 0, '启动后要排一次延迟检查');

    scheduled.fn();
    await Promise.resolve();
    assert.equal(updater.checks, 1, '到点真的去检查');
    assert.equal(updater.autoDownload, true, '后台自动下载');

    updater.emit('update-available', { version: '2.4.0' });
    assert.match(notices.at(-1).body, /2\.4\.0/);
    assert.equal(notices.at(-1).title, '发现新版本');

    updater.emit('update-downloaded', { version: '2.4.0' });
    assert.equal(notices.at(-1).title, '新版本已就绪');
    notices.at(-1).options.onClick();
    assert.equal(updater.quit, true, '点通知就重启安装');

    checker.stop();
    assert.equal(scheduled, null, 'stop 要把定时器清掉');
});

test('检查失败只记日志，不影响桌宠', () => {
    const logs = [];
    const updater = fakeUpdater();
    updater.checkForUpdates = () => Promise.reject(new Error('网络不通'));
    const checker = createUpdateChecker({
        app: { isPackaged: true },
        autoUpdater: updater,
        log: (message) => logs.push(message)
    });

    checker.checkNow();
    return new Promise((resolve) => setTimeout(resolve, 10)).then(() => {
        assert.ok(logs.join('').includes('网络不通'));
    });
});

test('本地签名和便携版提示手动下载，点击后才打开页面', async () => {
    const autoUpdater = fakeUpdater();
    let clicks = 0, notice;
    const checker = createUpdateChecker({
        app:{isPackaged:true}, autoUpdater, t:zh.t,
        notify:(title,body,options) => { notice = {title,body,options}; },
        openDownloads:() => clicks++
    });
    checker.checkNow();
    assert.equal(autoUpdater.autoDownload,false);
    autoUpdater.emit('update-available',{version:'3.0.0'});
    assert.match(notice.body,/3\.0\.0/);
    assert.equal(clicks,0);
    notice.options.onClick();
    assert.equal(clicks,1);
});
