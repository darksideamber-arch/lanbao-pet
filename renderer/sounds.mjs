// 提示音：AI 状态变化 / 回复完 / 互动时，按设置里选好的音色响一声。
// 勿扰（手动或自动）和睡觉时不响；同一类别 800ms 内不重复响。
import { state } from './state.mjs';

export const SOUND_DEBOUNCE_MS = 800;

const lastPlayedAt = new Map();

export function soundFilePath(kind, file) {
    return `assets/sounds/${kind}/${encodeURIComponent(file)}`;
}

export function soundFileFor(kind) {
    const picks = state.settings.soundPicks;
    if (!picks || typeof picks !== 'object') return '';
    return typeof picks[kind] === 'string' ? picks[kind] : '';
}

// 返回是否真的放了。now 是为了测试时能传时钟。
export function playSound(kind, now = Date.now()) {
    const settings = state.settings;

    if (settings.soundEnabled === false) return false;
    if (settings.doNotDisturb) return false;
    if (state.isSleeping) return false;

    const file = soundFileFor(kind);
    if (!file) return false;

    const previous = lastPlayedAt.get(kind) || 0;
    if (now - previous < SOUND_DEBOUNCE_MS) return false;
    lastPlayedAt.set(kind, now);

    try {
        const audio = new Audio(soundFilePath(kind, file));
        const volume = Number(settings.soundVolume);
        audio.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.6;
        const played = audio.play();
        if (played && typeof played.catch === 'function') played.catch(() => {});
    } catch (error) {
        console.error('提示音播放失败:', error);
    }

    return true;
}
