// 一键把蓝宝的旁听脚本（hooks/lanbao-hook.sh）写入 / 移除 Codex、Claude Code、WorkBuddy 的配置文件。
// 纯 Node 模块，不依赖 Electron；homeDir 与 hookPath 均可注入，方便在临时目录里跑单元测试。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { HOOK_RECIPES, TOOL_LABELS, buildHookConfig } = require('./work-status');
const { writeFileAtomic } = require('./safe-write');

const HOOK_TOOLS = Object.freeze(Object.keys(HOOK_RECIPES));
const HOOK_SCRIPT_MARKER = 'lanbao-hook.sh';

function assertKnownTool(tool) {
    if (!HOOK_RECIPES[tool]) {
        throw new Error(`不支持的工具: ${String(tool)}`);
    }
}

function resolveToolConfigPath(tool, homeDir = os.homedir()) {
    assertKnownTool(tool);
    const relative = HOOK_RECIPES[tool].configPath.replace(/^~(?=\/|$)/, '');
    return path.join(homeDir, relative);
}

function isLanbaoHookEntry(entry) {
    return Boolean(entry && typeof entry.command === 'string' && entry.command.includes(HOOK_SCRIPT_MARKER));
}

function isLanbaoHookGroup(group) {
    return Boolean(group && Array.isArray(group.hooks) && group.hooks.some(isLanbaoHookEntry));
}

function readJsonObject(filePath) {
    if (!fs.existsSync(filePath)) {
        return { exists: false, raw: '', data: {} };
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    const trimmed = raw.trim();
    if (!trimmed) {
        return { exists: true, raw, data: {} };
    }

    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    } catch (_error) {
        throw new Error(`配置文件不是合法 JSON，请先手动修复: ${filePath}`);
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`配置文件顶层必须是 JSON 对象: ${filePath}`);
    }

    return { exists: true, raw, data: parsed };
}

function hasLanbaoHook(data) {
    const hooks = data?.hooks;
    if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return false;

    return Object.values(hooks).some(
        (groups) => Array.isArray(groups) && groups.some(isLanbaoHookGroup)
    );
}

function hookProblem(data, tool) {
    if (!hasLanbaoHook(data)) return '';
    const required = tool === 'codex' ? HOOK_RECIPES.codex.events : ['UserPromptSubmit', 'PreToolUse', 'Stop'];
    for (const event of required) {
        const groups = data.hooks[event];
        if (!Array.isArray(groups) || !groups.some(isLanbaoHookGroup)) return '接入配置不完整，请重新接入';
        const valid = groups.filter(isLanbaoHookGroup).some(group => group.hooks.some(entry => {
            if (!isLanbaoHookEntry(entry)) return false;
            const parts = entry.command.match(/^\/bin\/sh '(.*)' ([\w-]+)$/);
            if (!parts || parts[2] !== tool) return false;
            const file = parts[1].replaceAll("'\\''", "'");
            try { return path.isAbsolute(file) && fs.statSync(file).isFile(); } catch { return false; }
        }));
        if (!valid) return '转发脚本路径无效，请重新接入';
    }
    return '';
}

function hookHealth(status, { enabled, running, lastAt }, now = Date.now()) {
    if (status.error) return { level: 'bad', text: '配置读取失败，请检查配置文件' };
    if (status.problem) return { level: 'bad', text: status.problem };
    if (!enabled) return { level: 'idle', text: '联动已关闭' };
    if (!running) return { level: 'bad', text: '接收器未启动，请重新开启联动' };
    if (!lastAt) {
        if (!status.installed) return { level: 'idle', text: '未接入' };
        const hint = status.tool === 'codex' ? '。执行任务后仍无响应？请在 Codex 命令行输入 /hooks，检查蓝宝脚本是否待审核。' : '';
        return { level: 'idle', text: '已配置，等待首次事件' + hint };
    }
    const age = Math.max(0, now - lastAt);
    const time = new Date(lastAt).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
    return { level: age < 180000 ? 'ok' : 'idle', text: (age < 180000 ? '连接正常' : '已收到过事件') + ' · 最近通信 ' + time };
}

function inspectHookStatus(tool, { homeDir = os.homedir() } = {}) {
    const configPath = resolveToolConfigPath(tool, homeDir);
    const label = TOOL_LABELS[tool] || tool;

    try {
        const { exists, data } = readJsonObject(configPath);
        const installed = hasLanbaoHook(data);
        const needsUpdate = installed && tool === 'codex' && HOOK_RECIPES.codex.events.some(
            event => !Array.isArray(data.hooks[event]) || !data.hooks[event].some(isLanbaoHookGroup));
        return { tool, label, configPath, exists, installed, needsUpdate, problem: hookProblem(data, tool), error: '' };
    } catch (error) {
        return { tool, label, configPath, exists: true, installed: false, error: error.message };
    }
}

function inspectAllHookStatuses({ homeDir = os.homedir() } = {}) {
    return Object.fromEntries(
        HOOK_TOOLS.map((tool) => [tool, inspectHookStatus(tool, { homeDir }).installed])
    );
}

function stripLanbaoHooks(hooksObj) {
    if (!hooksObj || typeof hooksObj !== 'object' || Array.isArray(hooksObj)) {
        return { hooks: {}, removed: false };
    }

    const next = {};
    let removed = false;

    for (const [eventName, groups] of Object.entries(hooksObj)) {
        if (!Array.isArray(groups)) {
            next[eventName] = groups;
            continue;
        }

        const kept = [];
        for (const group of groups) {
            if (!group || !Array.isArray(group.hooks)) {
                kept.push(group);
                continue;
            }

            const keptEntries = group.hooks.filter((entry) => !isLanbaoHookEntry(entry));
            if (keptEntries.length !== group.hooks.length) {
                removed = true;
            }
            if (keptEntries.length > 0) {
                kept.push({ ...group, hooks: keptEntries });
            }
        }

        if (kept.length > 0) {
            next[eventName] = kept;
        }
    }

    return { hooks: next, removed };
}

function installHook(tool, { homeDir = os.homedir(), hookPath = '' } = {}) {
    assertKnownTool(tool);
    if (!hookPath) {
        throw new Error('找不到转发脚本 hooks/lanbao-hook.sh');
    }

    const configPath = resolveToolConfigPath(tool, homeDir);
    const label = TOOL_LABELS[tool] || tool;
    const { exists, raw, data } = readJsonObject(configPath);
    const desired = buildHookConfig(tool, hookPath);

    let backupPath = '';
    // 只有“还没被蓝宝写过的文件”才配当原始备份。重装时读到的文件里已经带着上一次写入的
    // lanbao 条目，把它当备份写下去，就等于把回滚目标也污染了，所以这时保留旧备份不动。
    const alreadyInstalled = hasLanbaoHook(data);
    if (exists && raw.trim() && !alreadyInstalled) {
        backupPath = `${configPath}.lanbao.bak`;
        writeFileAtomic(backupPath, raw, 'utf8');
    }

    const { hooks: cleanedHooks } = stripLanbaoHooks(data.hooks);
    const mergedHooks = { ...cleanedHooks };

    for (const [eventName, groups] of Object.entries(desired.hooks)) {
        const existing = Array.isArray(mergedHooks[eventName]) ? mergedHooks[eventName] : [];
        mergedHooks[eventName] = [...existing, ...groups];
    }

    const nextData = { ...data, hooks: mergedHooks };
    // 原子写：这是工具自己的配置文件，写到一半失败不能把它弄坏
    writeFileAtomic(configPath, `${JSON.stringify(nextData, null, 2)}\n`, 'utf8');

    return { ok: true, tool, label, configPath, backupPath };
}

function uninstallHook(tool, { homeDir = os.homedir() } = {}) {
    assertKnownTool(tool);
    const configPath = resolveToolConfigPath(tool, homeDir);
    const label = TOOL_LABELS[tool] || tool;
    const { exists, data } = readJsonObject(configPath);

    if (!exists) {
        return { ok: true, removed: false, tool, label, configPath };
    }

    const { hooks: cleanedHooks, removed } = stripLanbaoHooks(data.hooks);
    if (!removed) {
        return { ok: true, removed: false, tool, label, configPath };
    }

    const nextData = { ...data };
    if (Object.keys(cleanedHooks).length > 0) {
        nextData.hooks = cleanedHooks;
    } else {
        delete nextData.hooks;
    }

    writeFileAtomic(configPath, `${JSON.stringify(nextData, null, 2)}\n`, 'utf8');
    return { ok: true, removed: true, tool, label, configPath };
}

module.exports = {
    hookHealth,
    HOOK_SCRIPT_MARKER,
    HOOK_TOOLS,
    inspectAllHookStatuses,
    inspectHookStatus,
    installHook,
    resolveToolConfigPath,
    uninstallHook
};
