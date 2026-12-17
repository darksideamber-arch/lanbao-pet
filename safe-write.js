// 安全落盘：蓝宝所有「整份覆盖」的文件写入都走这里（设置、记忆、聊天记录、API Key、工具接入配置……）。
//
// 以前是直接 writeFileSync 覆盖正式文件：写到一半崩溃、被强杀、磁盘满了，磁盘上就留下半截文件。
// JSON 读不回来时程序只能退回默认值，下一次保存再把默认值写回去——记忆、设置、聊天记录、API Key 就这么没了。
//
// 现在先在同一个目录里写一个临时文件（同一目录 = 同一文件系统，改名才是原子的），写完整了再改名成正式文件。
// 改名要么整个生效、要么不生效，正式文件随时都是完整的一份。
//
// 没做 fsync：macOS 上一次 fsync 是整盘刷写，拖一下蓝宝就要卡几十毫秒。进程崩溃、被强杀这一档已经保住了；
// 断电时最后几秒的写入不保证（和改造之前一样）。
//
// 纯 Node 模块，不依赖 Electron。

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// 只有当前用户能读写：放 API Key、访问令牌这类文件的权限
const PRIVATE_FILE_MODE = 0o600;

// 改名被系统拒绝的几种情况（Windows 上正式文件正被杀毒软件 / 编辑器占着时最常见）
const RENAME_FALLBACK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

// 上次没写完就退出的进程留下的临时文件，放了这么久就认为没人要了
const STALE_TEMP_FILE_MS = 60 * 1000;

// 临时文件和正式文件放在同一个目录，名字形如「.settings.json.<进程号>.<随机串>.tmp」
function tempPathFor(filePath) {
    const { dir, base } = path.parse(filePath);
    return path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
}

function tempFileMatcher(filePath) {
    const escaped = path.basename(filePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^\\.${escaped}\\.\\d+\\.[0-9a-f]{12}\\.tmp$`);
}

// 正式文件如果是个符号链接，写它指向的那一份（改名会把链接本身换成普通文件，改不到指向的内容）
function resolveWriteTarget(filePath) {
    try {
        return fs.lstatSync(filePath).isSymbolicLink() ? fs.realpathSync(filePath) : filePath;
    } catch (error) {
        // 文件还不存在，或者读不到：按原路径新建
        return filePath;
    }
}

// 没指定权限就沿用正式文件现有的权限：改名会把临时文件的权限一起带过去，
// 不沿用的话每次保存都会把权限重置成系统默认值
function currentMode(filePath) {
    try {
        return fs.statSync(filePath).mode & 0o777;
    } catch (error) {
        return undefined;
    }
}

function removeTempFile(tempPath) {
    try {
        fs.unlinkSync(tempPath);
    } catch (error) {
        // 没建成，或者已经被别的进程清掉了
    }
}

// 清掉上次崩溃留下的临时文件。刚建的可能是另一个蓝宝正在写，不动
function cleanupStaleTempFiles(dirPath, matcher) {
    let entries;
    try {
        entries = fs.readdirSync(dirPath);
    } catch (error) {
        return;
    }

    const staleBefore = Date.now() - STALE_TEMP_FILE_MS;
    for (const entry of entries) {
        if (!matcher.test(entry)) continue;

        const stalePath = path.join(dirPath, entry);
        try {
            if (fs.statSync(stalePath).mtimeMs >= staleBefore) continue;
            fs.unlinkSync(stalePath);
        } catch (error) {
            // 清不掉就留着，不影响这次写入
        }
    }
}

/**
 * 原子写文件，用法和 fs.writeFileSync 一致。
 *
 * options 可以是 encoding 字符串，或者：
 *   mode     文件的权限（给 0o600 这类完整值）。不传 = 沿用正式文件现有的权限，文件还不存在时按系统默认
 *   encoding 同 fs.writeFileSync
 *
 * 写失败时正式文件保持原样，不留临时文件。
 */
function writeFileAtomic(filePath, data, options) {
    const settings = typeof options === 'string' ? { encoding: options } : (options || {});
    const mode = Number.isInteger(settings.mode) ? settings.mode : currentMode(filePath);
    const targetPath = resolveWriteTarget(filePath);
    const dirPath = path.dirname(targetPath);
    const tempPath = tempPathFor(targetPath);

    fs.mkdirSync(dirPath, { recursive: true });

    try {
        // 独占创建：临时文件名万一撞上，宁可报错也不覆盖别人的
        fs.writeFileSync(tempPath, data, { flag: 'wx', mode, encoding: settings.encoding });
    } catch (error) {
        removeTempFile(tempPath);
        throw error;
    }

    try {
        fs.renameSync(tempPath, targetPath);
    } catch (error) {
        removeTempFile(tempPath);
        if (!RENAME_FALLBACK_CODES.has(error.code)) throw error;

        // 改名被系统拒绝：退回直接覆盖，功能不比改造之前差
        fs.writeFileSync(targetPath, data, settings.encoding);
        if (Number.isInteger(settings.mode)) {
            try {
                fs.chmodSync(targetPath, settings.mode);
            } catch (error) {
                // 保持原权限
            }
        }
    }

    cleanupStaleTempFiles(dirPath, tempFileMatcher(targetPath));
}

// 把已经存在的文件收紧成只有当前用户可读写；文件不存在或已经是这个权限就什么都不做。
// 返回是否改了权限。老版本蓝宝留下的 config.local.json 是 644，启动时顺手改掉。
function tightenFilePermissions(filePath, mode = PRIVATE_FILE_MODE) {
    // Windows 上没有 POSIX 权限位（靠的是用户目录的 ACL），chmod 没有意义
    if (process.platform === 'win32') return false;

    try {
        if ((fs.statSync(filePath).mode & 0o777) === mode) return false;
        fs.chmodSync(filePath, mode);
        return true;
    } catch (error) {
        // 文件不存在，或者系统不让改：都不影响运行
        return false;
    }
}

module.exports = {
    PRIVATE_FILE_MODE,
    tightenFilePermissions,
    writeFileAtomic
};
