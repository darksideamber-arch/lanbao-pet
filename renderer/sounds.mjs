// 提示音：AI 状态变化 / 回复完 / 互动时，按设置里选好的音色响一声。
// 勿扰（手动或自动）和睡觉时不响；同一类别 800ms 内不重复响（可以带 scope 按来源分别防抖）。
import { state } from './state.mjs';

export const SOUND_DEBOUNCE_MS = 800;

// 每次确认可能有独立编号，只保留最近的防抖记录。
const MAX_SOUND_SCOPES = 128;
const lastPlayedAt = new Map();

// 正在播放的 Audio 必须有人继续引用着：Chromium 的 GC 会在播放途中把它回收，
// 声音就会被拦腰掐断（长音效尤其明显）。播完 / 出错再从 Map 里移除。
const playingAudio = new Map();

function keepAlive(audio, kind) {
    playingAudio.set(audio, kind);
    const release = () => playingAudio.delete(audio);
    if (typeof audio.addEventListener === 'function') {
        audio.addEventListener('ended', release, { once: true });
        audio.addEventListener('error', release, { once: true });
    }
    return release;
}

export function soundFilePath(kind, file) {
    // 有的类别（比如「开工」）直接借用别的类别的音效，file 里会带目录：confirm/xxx.mp3
    if (String(file).includes('/')) {
        return `assets/sounds/${String(file).split('/').map(encodeURIComponent).join('/')}`;
    }
    return `assets/sounds/${kind}/${encodeURIComponent(file)}`;
}

export function soundFileFor(kind) {
    const picks = state.settings.soundPicks;
    if (!picks || typeof picks !== 'object') return '';
    return typeof picks[kind] === 'string' ? picks[kind] : '';
}

export function syncPlayingVolume() {
    const { soundVolume, soundEnabled, doNotDisturb } = state.settings;
    for (const [audio, kind] of playingAudio) {
        audio.volume = soundVolume;
        if (!soundEnabled || !soundVolume || doNotDisturb || !soundFileFor(kind)) {
            audio.pause();
            playingAudio.delete(audio);
        }
    }
}

// 返回是否真的放了。now 是为了测试时能传时钟。
// scope（可选）：同一类别里再按它分开防抖——比如「开工」按 job 分开，两个 AI 同时开工各自都要响。
export function playSound(kind, now = Date.now(), scope = '') {
    const settings = state.settings;

    if (settings.soundEnabled === false || settings.soundVolume === 0) return false;
    if (settings.doNotDisturb) return false;
    if (state.isSleeping) return false;

    const file = soundFileFor(kind);
    if (!file) return false;

    const key = scope ? `${kind}:${scope}` : kind;
    const previous = lastPlayedAt.get(key);
    if (previous !== undefined && now - previous < SOUND_DEBOUNCE_MS) return false;
    lastPlayedAt.delete(key);
    lastPlayedAt.set(key, now);
    if (lastPlayedAt.size > MAX_SOUND_SCOPES) lastPlayedAt.delete(lastPlayedAt.keys().next().value);

    try {
        // 最多同时留 6 个；再多就把最老的停掉，免得一直攒
        if (playingAudio.size >= 6) {
            const oldest = playingAudio.keys().next().value;
            try { oldest.pause(); } catch {}
            playingAudio.delete(oldest);
        }

        const audio = new Audio(soundFilePath(kind, file));
        const volume = Number(settings.soundVolume);
        audio.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.6;
        keepAlive(audio, kind);
        const played = audio.play();
        if (played && typeof played.catch === 'function') {
            played.catch(() => { playingAudio.delete(audio); });
        }
    } catch (error) {
        console.error('提示音播放失败:', error);
    }

    return true;
}
