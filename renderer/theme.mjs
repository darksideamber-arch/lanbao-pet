// 深浅色切换：不再跟随系统，而是按本机时间走——每天 19:00 进入深色，07:00 回到浅色。
// 纯函数 + 可注入的时钟与定时器，方便测试。
export const DARK_START_HOUR = 19;
export const DARK_END_HOUR = 7;

export function resolveTheme(hour) {
    const value = Number(hour);
    if (!Number.isFinite(value)) return 'light';
    return value >= DARK_START_HOUR || value < DARK_END_HOUR ? 'dark' : 'light';
}

export function applyTheme(theme, root = document.documentElement) {
    if (!root) return;
    root.dataset.theme = theme;
    // 让滚动条、输入框等原生控件也跟着变
    root.style.colorScheme = theme;
}

/**
 * 启动自动切换：立刻应用一次，之后每分钟检查一次（跨过 19:00 / 07:00 就切换）。
 * 返回 stop 便于测试和退出时清理。
 */
export function startAutoTheme({
    now = () => new Date(),
    setTimer = setInterval,
    clearTimer = clearInterval,
    root = document.documentElement,
    intervalMs = 60 * 1000
} = {}) {
    const tick = () => applyTheme(resolveTheme(now().getHours()), root);
    tick();
    const timer = setTimer(tick, intervalMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
    return {
        tick,
        stop: () => clearTimer(timer)
    };
}
