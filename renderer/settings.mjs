import { syncPlayingVolume } from './sounds.mjs';
import { speech } from './speech.mjs';
// 渲染层用得到的设置（主进程 settings.js 的子集）。改设置统一走主进程，这里只是接收和缓存。
import { state, getActiveForm } from './state.mjs';
import { isFormId } from './forms.mjs';

// 首次加载时初始化性格，后续由设置变更事件处理。
let initialFormSeeded = false;

// 主进程传来的东西不一定是可信形状，逐项收进来
export function applySettings(nextSettings) {
    const incoming = nextSettings && typeof nextSettings === 'object' ? nextSettings : {};

    // 手动勿扰或自动勿扰（全屏 / 游戏 / 锁屏）都会让渲染层进入“安静”状态
    state.settings.doNotDisturb = incoming.doNotDisturb === true || incoming.dndActive === true;

    if (Number.isInteger(incoming.contextVersion)) state.contextVersion = incoming.contextVersion;
    state.settings.scale = Number(incoming.scale) || 1;
    state.settings.temporaryChat = incoming.temporaryChat === true;
    if ('workPersona' in incoming) state.settings.workPersona = incoming.workPersona;
    state.settings.roleLines = incoming.roleLines || {};
    state.settings.skipCoffee = incoming.skipCoffee === true;
    state.settings.talkFrequency = incoming.talkFrequency || 'normal';
    speech.configure(state.settings.talkFrequency);
    const field = document.getElementById('pet-input');
    if (field) field.placeholder = state.settings.temporaryChat ? '不保存记录' : getActiveForm().inputPlaceholder;
    document.getElementById('temporary-label').hidden = !state.settings.temporaryChat;
    const petName = typeof incoming.petName === 'string' ? incoming.petName.trim() : '';
    if (petName) {
        state.settings.petName = petName.slice(0, 12);
    }

    // 性格 = 初始形态：记下来；只有第一次（启动加载）才拿它当当前形态
    if (isFormId(incoming.petForm)) {
        state.settings.petForm = incoming.petForm;
        if (!initialFormSeeded) {
            initialFormSeeded = true;
            state.currentForm = incoming.petForm;
        }
    }

    // 皮肤工坊：自定义皮肤（主进程扫描 userData/skins/ 后传来各状态图片 URL）
    state.settings.skinId = typeof incoming.skinId === 'string' ? incoming.skinId : '';
    state.settings.skinUrl = incoming.skinStates?.idle || '';
    state.settings.skinStates = incoming.skinStates || null;

    // 提示音：开关、音量、每个类别选的音色
    state.settings.soundEnabled = incoming.soundEnabled !== false;
    const volume = Number(incoming.soundVolume);
    state.settings.soundVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.6;
    if (incoming.soundPicks && typeof incoming.soundPicks === 'object') {
        state.settings.soundPicks = { ...incoming.soundPicks };
    }

    syncPlayingVolume();
    return { ...state.settings };
}
