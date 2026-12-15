// 渲染层用得到的设置（主进程 settings.js 的子集）。改设置统一走主进程，这里只是接收和缓存。
import { state } from './state.mjs';
import { isFormId } from './forms.mjs';

// 主进程传来的东西不一定是可信形状，逐项收进来
export function applySettings(nextSettings) {
    const incoming = nextSettings && typeof nextSettings === 'object' ? nextSettings : {};

    // 手动勿扰或自动勿扰（全屏 / 游戏 / 锁屏）都会让渲染层进入“安静”状态
    state.settings.doNotDisturb = incoming.doNotDisturb === true || incoming.dndActive === true;

    const petName = typeof incoming.petName === 'string' ? incoming.petName.trim() : '';
    if (petName) {
        state.settings.petName = petName.slice(0, 12);
    }

    // 性格 = 初始形态；只在是合法形态时切换，避免脏数据把蓝宝切没了
    if (isFormId(incoming.petForm)) {
        state.currentForm = incoming.petForm;
    }

    // 提示音：开关、音量、每个类别选的音色
    state.settings.soundEnabled = incoming.soundEnabled !== false;
    const volume = Number(incoming.soundVolume);
    state.settings.soundVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.6;
    if (incoming.soundPicks && typeof incoming.soundPicks === 'object') {
        state.settings.soundPicks = { ...incoming.soundPicks };
    }

    return { ...state.settings };
}
