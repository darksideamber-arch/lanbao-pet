// 在场感知：只用系统提供的“空闲了多久”和锁屏事件，判断你还在不在电脑前。
// 不装键盘钩子，也不记录任何按键内容。
//
// 四种状态：
//   active  人在
//   away    空闲超过 90 秒：发呆，不再主动碎碎念
//   sleep   空闲超过设置阈值：睡着回血，回来再叫醒
//   locked  锁屏或合盖：全部停下

const PRESENCE_STATES = ['active', 'away', 'sleep', 'locked'];

const PRESENCE_TICK_MS = 10000;
const AWAY_IDLE_MS = 90 * 1000;
// 解锁后先按“人在”处理一小段时间：自动解锁（手表、手机）不产生输入，空闲时长不会立刻归零
const UNLOCK_GRACE_MS = 30 * 1000;

function minutesToMs(minutes) {
    const parsed = Number(minutes);
    return Number.isFinite(parsed) && parsed > 0 ? parsed * 60 * 1000 : 0;
}

function classifyPresence({ idleMs, locked = false, sleepAfterMs = 0 } = {}) {
    if (locked) return 'locked';

    const safeIdleMs = Math.max(0, Number(idleMs) || 0);
    if (sleepAfterMs > 0 && safeIdleMs >= sleepAfterMs) return 'sleep';
    if (safeIdleMs >= AWAY_IDLE_MS) return 'away';
    return 'active';
}

/**
 * 创建在场监测器。Electron 的对象由调用方注入，方便在纯 Node 下测试。
 * onPresence 每个周期都会被调用一次（状态没变也会调），渲染层靠它重试被打断的动作。
 */
function createPresenceMonitor({
    powerMonitor,
    getSystemIdleTime,
    getSettings,
    onPresence,
    now = Date.now,
    setTimer = setInterval,
    clearTimer = clearInterval
}) {
    let locked = false;
    let unlockGraceUntil = 0;
    let timer = null;
    const listeners = new Map();

    function readIdleMs() {
        try {
            const seconds = Number(getSystemIdleTime());
            return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
        } catch (_error) {
            return 0;
        }
    }

    function sample() {
        const inUnlockGrace = now() < unlockGraceUntil;
        const presence = classifyPresence({
            idleMs: inUnlockGrace ? 0 : readIdleMs(),
            locked,
            sleepAfterMs: minutesToMs(getSettings().idleSleepMinutes)
        });

        onPresence(presence);
        return presence;
    }

    function bind(eventName, handler) {
        powerMonitor.on(eventName, handler);
        listeners.set(eventName, handler);
    }

    function start() {
        if (timer !== null) return;

        if (powerMonitor && typeof powerMonitor.on === 'function') {
            bind('lock-screen', () => {
                locked = true;
                sample();
            });
            bind('unlock-screen', () => {
                locked = false;
                unlockGraceUntil = now() + UNLOCK_GRACE_MS;
                sample();
            });
            bind('suspend', () => {
                locked = true;
                sample();
            });
            bind('resume', () => {
                locked = false;
                unlockGraceUntil = now() + UNLOCK_GRACE_MS;
                sample();
            });
        }

        sample();
        timer = setTimer(sample, PRESENCE_TICK_MS);
    }

    function stop() {
        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }

        if (powerMonitor && typeof powerMonitor.removeListener === 'function') {
            listeners.forEach((handler, eventName) => powerMonitor.removeListener(eventName, handler));
        }
        listeners.clear();
    }

    return { start, stop, sample };
}

module.exports = {
    AWAY_IDLE_MS,
    PRESENCE_STATES,
    PRESENCE_TICK_MS,
    UNLOCK_GRACE_MS,
    classifyPresence,
    createPresenceMonitor
};
