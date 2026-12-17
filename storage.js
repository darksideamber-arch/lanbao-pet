const fs = require('fs');
const path = require('path');
const { writeFileAtomic, PRIVATE_FILE_MODE } = require('./safe-write');

function getDataDirOverride() {
    return String(process.env.LANBAO_DATA_DIR || '').trim();
}

function getPrimaryDataDir() {
    const overrideDir = getDataDirOverride();
    if (overrideDir) {
        return overrideDir;
    }

    try {
        const { app } = require('electron');

        if (app && app.isReady()) {
            return app.getPath('userData');
        }
    } catch (error) {
        // 非 Electron 上下文下退回源码目录，便于脚本测试。
    }

    return __dirname;
}

function getPrimaryFilePath(fileName) {
    return path.join(getPrimaryDataDir(), fileName);
}

function getLegacyFilePath(fileName) {
    return path.join(__dirname, fileName);
}

const privateOptions = { mode: PRIVATE_FILE_MODE };

function readSnapshot(file, fallback) {
    let raw;
    try {
        raw = fs.readFileSync(file, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    try {
        const value = JSON.parse(raw);
        if (value && typeof value === 'object' && Array.isArray(value) === Array.isArray(fallback)) {
            return { raw, value };
        }
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }
    return { raw, invalid: true };
}

function loadJson(fileName, fallbackValue) {
    const file = getPrimaryFilePath(fileName);
    const primary = readSnapshot(file, fallbackValue);
    if (primary && !primary.invalid) {
        // 从旧版本升级，首次读取时就建立保护，不必等到下一次修改。
        if (!fs.existsSync(file + '.bak')) {
            try {
                writeFileAtomic(file + '.bak', primary.raw, privateOptions);
            } catch (error) {
                console.warn(fileName + ' 初始备份失败', error.code);
            }
        }
        return primary.value;
    }
    const backup = readSnapshot(file + '.bak', fallbackValue);
    // 原件损坏时先隔离，禁止把空默认值直接覆盖到唯一副本上。
    if (primary) {
        writeFileAtomic(file + '.corrupt', primary.raw, privateOptions);
        console.warn(fileName + ' 数据损坏，已保留原件');
    }
    if (backup && !backup.invalid) {
        try {
            writeFileAtomic(file, backup.raw, privateOptions);
        } catch (error) {
            console.warn(fileName + ' 恢复写入失败，暂用备份', error.code);
        }
        return backup.value;
    }
    if (backup?.invalid) writeFileAtomic(file + '.bak.corrupt', backup.raw, privateOptions);
    if (!primary && !backup && !getDataDirOverride() && getLegacyFilePath(fileName) !== file) {
        return readSnapshot(getLegacyFilePath(fileName), fallbackValue)?.value ?? fallbackValue;
    }
    return fallbackValue;
}

// 备份同步最新状态，防止回滚时重新出现已经删除的聊天或记忆。
function saveJson(fileName, data, { purgeCorrupt = false } = {}) {
    const file = getPrimaryFilePath(fileName);
    const raw = JSON.stringify(data, null, 2);
    writeFileAtomic(file, raw, privateOptions);
    try {
        writeFileAtomic(file + '.bak', raw, privateOptions);
    } catch (error) {
        fs.rmSync(file + '.bak', { force: true });
        console.warn(fileName + ' 备份失败', error.code);
    }
    if (purgeCorrupt) {
        for (const suffix of ['.corrupt', '.bak.corrupt']) {
            fs.rmSync(file + suffix, { force: true });
        }
    }
}

module.exports = {
    getPrimaryFilePath,
    getLegacyFilePath,
    loadJson,
    saveJson
};
