const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    inspectAllHookStatuses,
    inspectHookStatus,
    installHook,
    resolveToolConfigPath,
    uninstallHook
} = require('../hook-installer');

function withTempHome(run) {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-hooks-'));
    try {
        return run(homeDir);
    } finally {
        fs.rmSync(homeDir, { recursive: true, force: true });
    }
}

test('installHook creates missing config directories and writes valid hook JSON', () => {
    withTempHome((homeDir) => {
        const hookPath = '/tmp/lanbao/hooks/lanbao-hook.sh';
        assert.equal(inspectHookStatus('codex', { homeDir }).installed, false);

        const result = installHook('codex', { homeDir, hookPath });
        assert.equal(result.ok, true);
        assert.equal(result.backupPath, '');
        assert.equal(inspectHookStatus('codex', { homeDir }).installed, true);

        const written = JSON.parse(fs.readFileSync(resolveToolConfigPath('codex', homeDir), 'utf8'));
        assert.ok(Array.isArray(written.hooks.UserPromptSubmit));
        assert.ok(written.hooks.UserPromptSubmit[0].hooks[0].command.includes('lanbao-hook.sh'));
    });
});

test('installHook merges into existing settings, backs up the file and stays idempotent', () => {
    withTempHome((homeDir) => {
        const hookPath = '/tmp/lanbao/hooks/lanbao-hook.sh';
        const configPath = resolveToolConfigPath('claude-code', homeDir);
        fs.mkdirSync(path.dirname(configPath), { recursive: true });

        const original = {
            theme: 'dark',
            hooks: {
                Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/custom-stop.sh' }] }]
            }
        };
        fs.writeFileSync(configPath, JSON.stringify(original, null, 2), 'utf8');

        const first = installHook('claude-code', { homeDir, hookPath });
        assert.equal(first.backupPath, `${configPath}.lanbao.bak`);
        assert.equal(fs.existsSync(first.backupPath), true);

        // 重复安装不应追加重复条目
        installHook('claude-code', { homeDir, hookPath });
        const merged = JSON.parse(fs.readFileSync(configPath, 'utf8'));

        assert.equal(merged.theme, 'dark', '原有配置字段保持不变');
        assert.equal(merged.hooks.Stop.length, 2, '原有 Stop hook 和蓝宝 hook 并存且不重复');
        assert.equal(merged.hooks.Stop[0].hooks[0].command, '/usr/local/bin/custom-stop.sh');
        assert.equal(inspectAllHookStatuses({ homeDir })['claude-code'], true);
    });
});

test('uninstallHook removes only lanbao entries and keeps user settings intact', () => {
    withTempHome((homeDir) => {
        const hookPath = '/tmp/lanbao/hooks/lanbao-hook.sh';
        const configPath = resolveToolConfigPath('workbuddy', homeDir);
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, JSON.stringify({
            language: 'zh-CN',
            hooks: {
                Stop: [{ hooks: [{ type: 'command', command: '/bin/true' }] }]
            }
        }, null, 2), 'utf8');

        installHook('workbuddy', { homeDir, hookPath });
        const removed = uninstallHook('workbuddy', { homeDir });
        assert.equal(removed.removed, true);
        assert.equal(inspectHookStatus('workbuddy', { homeDir }).installed, false);

        const after = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        assert.equal(after.language, 'zh-CN');
        assert.equal(after.hooks.Stop.length, 1);
        assert.equal(after.hooks.Stop[0].hooks[0].command, '/bin/true');
        assert.equal(after.hooks.UserPromptSubmit, undefined);
    });
});

test('broken JSON config is never overwritten', () => {
    withTempHome((homeDir) => {
        const configPath = resolveToolConfigPath('codex', homeDir);
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, '{ broken json', 'utf8');

        const status = inspectHookStatus('codex', { homeDir });
        assert.equal(status.installed, false);
        assert.ok(status.error.length > 0);

        assert.throws(() => installHook('codex', { homeDir, hookPath: '/tmp/lanbao-hook.sh' }), /JSON/);
        assert.equal(fs.readFileSync(configPath, 'utf8'), '{ broken json');
    });
});

test('installHook and uninstallHook support DeepSeek Harness', () => {
    withTempHome((homeDir) => {
        const hookPath = '/tmp/lanbao/hooks/lanbao-hook.sh';

        installHook('deepseek-harness', { homeDir, hookPath });
        assert.equal(inspectHookStatus('deepseek-harness', { homeDir }).installed, true);
        uninstallHook('deepseek-harness', { homeDir });
        assert.equal(inspectHookStatus('deepseek-harness', { homeDir }).installed, false);
    });
});

test('重装不会把带 lanbao 条目的文件写成“原始备份”', () => {
    withTempHome((homeDir) => {
        const hookPath = '/tmp/lanbao/hooks/lanbao-hook.sh';
        const configPath = resolveToolConfigPath('workbuddy', homeDir);
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, JSON.stringify({ language: 'zh-CN' }, null, 2), 'utf8');

        const first = installHook('workbuddy', { homeDir, hookPath });
        assert.equal(first.backupPath, `${configPath}.lanbao.bak`);
        const pristineBackup = fs.readFileSync(first.backupPath, 'utf8');
        assert.equal(pristineBackup.includes('lanbao-hook.sh'), false, '首次备份里不该有蓝宝自己');

        // 第二次安装：这时配置文件里已经有蓝宝条目，它不配当备份
        const second = installHook('workbuddy', { homeDir, hookPath });
        assert.equal(second.backupPath, '', '没有可备份的原始配置时不该声称备份了');
        assert.equal(fs.readFileSync(first.backupPath, 'utf8'), pristineBackup, '原有备份必须原样保留');

        // 卸载后配置文件回到原样，此时再装一次，备份仍是干净的原配置
        uninstallHook('workbuddy', { homeDir });
        const third = installHook('workbuddy', { homeDir, hookPath });
        assert.equal(third.backupPath, `${configPath}.lanbao.bak`);
        assert.equal(fs.readFileSync(first.backupPath, 'utf8').includes('lanbao-hook.sh'), false);
    });
});
