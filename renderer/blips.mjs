// 念白音效：回复逐字上屏时，每几个字响一声很短的“音节”（动物森友会那种），不是真的朗读。
// 四种形态的音高、音色各不相同。默认关闭，在托盘菜单里打开。

const FORM_VOICES = Object.freeze({
    lanbao: Object.freeze({ pitch: 560, wave: 'triangle', volume: 0.05 }),
    caishen: Object.freeze({ pitch: 300, wave: 'sine', volume: 0.06 }),
    niuma: Object.freeze({ pitch: 210, wave: 'sawtooth', volume: 0.025 }),
    zhenhuan: Object.freeze({ pitch: 470, wave: 'sine', volume: 0.05 })
});

// 每个音节的时长（秒）、两个音节之间的最小间隔（秒）
const BLIP_SECONDS = 0.055;
const MIN_GAP_SECONDS = 0.06;
// 每显示几个字响一声
export const CHARS_PER_BLIP = 3;

let audioContext = null;
let lastBlipAt = -Infinity;
let blipCredit = 0;

function getAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;

    if (!audioContext) audioContext = new AudioContextClass();
    // 浏览器要求音频上下文由用户操作解锁；解锁失败就静默跳过
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});

    return audioContext;
}

export function resetBlips() {
    blipCredit = 0;
}

function playBlip(formId) {
    const voice = FORM_VOICES[formId] || FORM_VOICES.lanbao;

    try {
        const context = getAudioContext();
        if (!context || context.state !== 'running') return;

        const startAt = Math.max(context.currentTime, lastBlipAt + MIN_GAP_SECONDS);
        const oscillator = context.createOscillator();
        const gainNode = context.createGain();

        // 每一声的音高略有起伏，听起来像在“说话”
        oscillator.type = voice.wave;
        oscillator.frequency.setValueAtTime(voice.pitch * (0.92 + Math.random() * 0.2), startAt);
        gainNode.gain.setValueAtTime(0.0001, startAt);
        gainNode.gain.exponentialRampToValueAtTime(voice.volume, startAt + 0.008);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, startAt + BLIP_SECONDS);

        oscillator.connect(gainNode);
        gainNode.connect(context.destination);
        oscillator.start(startAt);
        oscillator.stop(startAt + BLIP_SECONDS + 0.01);
        lastBlipAt = startAt;
    } catch (_error) {
        // 没有音频设备或被系统拒绝时静默
    }
}

/**
 * 每次多显示出字时调用。标点和空白不算“字”，不会触发音节。
 */
export function notifyRevealedChars(addedText, formId) {
    let spoken = 0;
    for (const character of String(addedText ?? '')) {
        if (/[\s\p{P}\p{S}]/u.test(character)) continue;
        spoken += 1;
    }

    if (!spoken) return;
    blipCredit += spoken;
    while (blipCredit >= CHARS_PER_BLIP) {
        blipCredit -= CHARS_PER_BLIP;
        playBlip(formId);
    }
}
