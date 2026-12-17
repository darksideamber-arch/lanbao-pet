const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PRIVATE_FILE_MODE, tightenFilePermissions, writeFileAtomic } = require('../safe-write');
const { loadJson, saveJson } = require('../storage');

const ROOT = path.join(__dirname, '..');
function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// Windows 上没有 POSIX 权限位，也没法随便建符号链接：这几条只在 macOS / Linux 上跑
const posixOnly = { skip: process.platform === 'win32' };

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-safe-write-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function tempLeftovers(dir) {
    return fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'));
}

function fileMode(filePath) {
    return fs.statSync(filePath).mode & 0o777;
}

// 模拟「写到一半崩溃」：往临时文件里只写了半截，然后抛错
function crashMidWrite(run) {
    const originalWrite = fs.writeFileSync;
    fs.writeFileSync = (file, data, options) => {
        if (String(file).endsWith('.tmp')) {
            originalWrite(file, String(data).slice(0, 9), options);
            throw new Error('模拟写到一半崩溃');
        }
        return originalWrite(file, data, options);
    };
    try {
        return run();
    } finally {
        fs.writeFileSync = originalWrite;
    }
}

test('新文件写入、覆盖写入：内容完整，不留临时文件', (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'settings.json');

    writeFileAtomic(file, '{"a":1}');
    writeFileAtomic(file, '{"a":2}');

    assert.equal(fs.readFileSync(file, 'utf8'), '{"a":2}');
    assert.deepEqual(tempLeftovers(dir), []);
});

test('父目录不存在时自动建；第三个参数可以像 writeFileSync 那样传 encoding', (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'nested', 'deeper', 'x.json');

    writeFileAtomic(file, '你好', 'utf8');

    assert.equal(fs.readFileSync(file, 'utf8'), '你好');
});

test('写到一半失败：正式文件还是上一份完整内容，不留临时文件', (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'memory.json');
    writeFileAtomic(file, '{"name":"蓝宝","love":80}');

    crashMidWrite(() => {
        assert.throws(() => writeFileAtomic(file, '{"name":"蓝宝","love":90,"new":true}'), /模拟写到一半崩溃/);
    });

    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { name: '蓝宝', love: 80 }, '半截文件不能顶掉原来的数据');
    assert.deepEqual(tempLeftovers(dir), []);
});

test('没指定权限时沿用正式文件现有权限；指定了就按指定的来', posixOnly, (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'config.local.json');
    fs.writeFileSync(file, '{}\n');
    fs.chmodSync(file, 0o640);

    writeFileAtomic(file, '{"apiKey":"sk-test-0123456789"}\n');
    assert.equal(fileMode(file), 0o640, '不传 mode 不能把原来的权限重置掉');

    writeFileAtomic(file, '{"apiKey":"sk-test-0123456789"}\n', { mode: PRIVATE_FILE_MODE });
    assert.equal(fileMode(file), PRIVATE_FILE_MODE, '传了 mode，覆盖后也是这个权限');
    assert.equal(PRIVATE_FILE_MODE, 0o600);

    // 新建的文件直接就是指定权限，不会被 umask 放宽
    const fresh = path.join(dir, 'workStatus.json');
    writeFileAtomic(fresh, '{}', { mode: 0o600 });
    assert.equal(fileMode(fresh), 0o600);
});

test('改名被系统拒绝时退回直接覆盖；别的错误照常报出来，正式文件不动', (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'settings.json');
    writeFileAtomic(file, '{"v":1}');

    const originalRename = fs.renameSync;
    t.after(() => {
        fs.renameSync = originalRename;
    });

    // Windows 上正式文件被别的程序占着时改名会这样失败
    fs.renameSync = () => {
        throw Object.assign(new Error('目标文件正被别的程序占用'), { code: 'EPERM' });
    };
    writeFileAtomic(file, '{"v":2}');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"v":2}', '退回直接覆盖也要写成功');
    assert.deepEqual(tempLeftovers(dir), []);

    fs.renameSync = () => {
        throw Object.assign(new Error('没有这个目录'), { code: 'ENOENT' });
    };
    assert.throws(() => writeFileAtomic(file, '{"v":3}'), /没有这个目录/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"v":2}', '不认识的错误不能动正式文件');
    assert.deepEqual(tempLeftovers(dir), []);
});

test('清掉上次崩溃留下的临时文件，刚建的不碰', (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'settings.json');
    const stale = path.join(dir, '.settings.json.99999.abcdef012345.tmp');
    const fresh = path.join(dir, '.settings.json.88888.012345abcdef.tmp');
    fs.writeFileSync(stale, '半截');
    fs.writeFileSync(fresh, '别人正在写');
    const twoMinutesAgo = new Date(Date.now() - 150 * 1000);
    fs.utimesSync(stale, twoMinutesAgo, twoMinutesAgo);

    writeFileAtomic(file, '{"a":1}');

    assert.equal(fs.existsSync(stale), false, '放了很久的临时文件要清掉');
    assert.equal(fs.existsSync(fresh), true, '刚开始写的可能是另一个蓝宝的，不能删');
    assert.deepEqual(tempLeftovers(dir), [path.basename(fresh)]);
});

test('正式文件是符号链接时，改的是它指向的那一份', posixOnly, (t) => {
    const dir = tempDir(t);
    const real = path.join(dir, 'real.json');
    const link = path.join(dir, 'link.json');
    fs.writeFileSync(real, '{"v":1}');
    fs.symlinkSync(real, link);

    writeFileAtomic(link, '{"v":2}');

    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, '链接本身要留着');
    assert.equal(fs.readFileSync(real, 'utf8'), '{"v":2}');
    assert.deepEqual(tempLeftovers(dir), []);
});

test('设置、记忆、聊天记录的落盘（storage.saveJson）走的是原子写', (t) => {
    const dir = tempDir(t);
    const previous = process.env.LANBAO_DATA_DIR;
    process.env.LANBAO_DATA_DIR = dir;
    t.after(() => {
        if (previous === undefined) delete process.env.LANBAO_DATA_DIR;
        else process.env.LANBAO_DATA_DIR = previous;
    });

    saveJson('settings.json', { petName: '蓝宝', petForm: 'lanbao' });
    assert.deepEqual(loadJson('settings.json', {}), { petName: '蓝宝', petForm: 'lanbao' });
    assert.deepEqual(tempLeftovers(dir), []);

    crashMidWrite(() => {
        assert.throws(() => saveJson('settings.json', { petName: '新名字' }), /模拟写到一半崩溃/);
    });
    assert.deepEqual(loadJson('settings.json', {}), { petName: '蓝宝', petForm: 'lanbao' }, '保存失败后读回来的还得是上一份完整设置');
});

test('tightenFilePermissions：把默认权限收紧成 600，已经收紧 / 不存在时什么都不做', posixOnly, (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'config.local.json');
    assert.equal(tightenFilePermissions(file), false, '文件不存在时不算改过');

    // 参照：同环境下默认建出来的文件权限（一般是 644，老版本蓝宝留下的就是它）
    const probe = path.join(dir, 'probe');
    fs.writeFileSync(probe, '');
    fs.writeFileSync(file, '{"apiKey":"x"}\n');
    assert.equal(fileMode(file), fileMode(probe));

    assert.equal(tightenFilePermissions(file), true);
    assert.equal(fileMode(file), 0o600);
    assert.equal(tightenFilePermissions(file), false, '已经收紧过就不再改');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"apiKey":"x"}\n', '只改权限，不动内容');
});

test('main.js：三处 API Key 落盘都带 600，启动时收紧老文件的权限，没有直接覆盖写了', () => {
    const main = read('main.js');

    // 「打开配置文件」时建文件、切换模型、向导保存，各一处
    assert.equal((main.match(/\{ mode: PRIVATE_FILE_MODE \}/g) || []).length, 3);
    assert.match(main, /function startApp\(\) \{\n\s+tightenConfigPermissions\(\);/, '启动时先收紧权限');
    assert.equal((main.match(/tightenFilePermissions\(configPath, PRIVATE_FILE_MODE\)/g) || []).length, 1);
    assert.ok(!main.includes('fs.writeFileSync('), 'main.js 不再直接覆盖写');
    assert.ok(!main.includes('fs.copyFileSync('), 'config.local.json 从建出来就是 600，不能再用默认权限复制');

    for (const file of ['storage.js', 'work-status-service.js', 'hook-installer.js']) {
        assert.ok(!/fs\.writeFileSync\(/.test(read(file)), `${file} 不能再有直接覆盖写`);
    }
});

test('两个新模块都进了打包清单和语法检查', () => {
    const pkg = JSON.parse(read('package.json'));

    for (const file of ['safe-write.js', 'navigation-guard.js', 'skins.js']) {
        assert.ok(pkg.build.files.includes(file), `build.files 缺 ${file}：不加的话打包后的 app 启动就崩`);
        assert.ok(pkg.scripts.check.includes(`node --check ${file}`), `npm run check 漏了 ${file}`);
    }
});
