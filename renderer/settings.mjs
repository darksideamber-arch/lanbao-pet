// 渲染层用得到的设置（主进程 settings.js 的子集）。改设置统一走主进程，这里只是接收和缓存。
import { state } from './state.mjs';

const RENDERER_KEYS = ['voiceBlips', 'doNotDisturb'];

// 主进程传来的东西不一定是可信形状，逐项按布尔值收
export function applySettings(nextSettings) {
    const incoming = nextSettings && typeof nextSettings === 'object' ? nextSettings : {};

    RENDERER_KEYS.forEach((key) => {
        state.settings[key] = incoming[key] === true;
    });

    return { ...state.settings };
}
