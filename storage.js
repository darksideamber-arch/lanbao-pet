const fs = require('fs');
const path = require('path');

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

function ensureParentDir(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function readJsonFile(filePath, fallbackValue, fileName) {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
        console.error(`${fileName} 解析失败:`, error);
        return fallbackValue;
    }
}

function loadJson(fileName, fallbackValue) {
    const primaryPath = getPrimaryFilePath(fileName);
    const legacyPath = getLegacyFilePath(fileName);
    let sourcePath = null;

    if (fs.existsSync(primaryPath)) {
        sourcePath = primaryPath;
    } else if (!getDataDirOverride() && fs.existsSync(legacyPath)) {
        sourcePath = legacyPath;
    }

    if (!sourcePath) return fallbackValue;

    return readJsonFile(sourcePath, fallbackValue, fileName);
}

function saveJson(fileName, data) {
    const targetPath = getPrimaryFilePath(fileName);

    ensureParentDir(targetPath);
    fs.writeFileSync(targetPath, JSON.stringify(data, null, 2));
}

module.exports = {
    getPrimaryFilePath,
    getLegacyFilePath,
    loadJson,
    saveJson
};
