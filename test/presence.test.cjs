const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
    AWAY_IDLE_MS,
    PRESENCE_STATES,
    PRESENCE_TICK_MS,
    UNLOCK_GRACE_MS,
    classifyPresence,
    createPresenceMonitor
} = require('../presence');

const MINUTE = 60 * 1000;

// 假的 powerMonitor、时钟和定时器：空闲时长和系统事件都由测试控制
function createHarness({ idleMs = 0, settings = { idleSleepMinutes: 5 } } = {}) {
    const powerMonitor = new EventEmitter();
    const clock = { value: 1000 };
    const timers = [];
    const reported = [];

    const monitor = createPresenceMonitor({
        powerMonitor,
        getSystemIdleTime: () => clock.idleSeconds,
        getSettings: () => settings,
        onPresence: (presence) => reported.push(presence),
        now: () => clock.value,
        setTimer: (callback, delayMs) => {
            timers.push({ callback, delayMs });
            return timers.length;
        },
        clearTimer: () => {
            timers.length = 0;
        }
    });

    return {
        powerMonitor,
        clock,
        timers,
        reported,
        monitor,
        setIdle(ms) {
            clock.idleSeconds = ms / 1000;
        },
        tick() {
            timers.at(-1)?.callback();
        }
    };
}

test('presence is classified by idle time, with lock winning over everything', () => {
    assert.equal(classifyPresence({ idleMs: 0 }), 'active');
    assert.equal(classifyPresence({ idleMs: AWAY_IDLE_MS - 1 }), 'active');
    assert.equal(classifyPresence({ idleMs: AWAY_IDLE_MS }), 'away');
    assert.equal(classifyPresence({ idleMs: 4 * MINUTE, sleepAfterMs: 5 * MINUTE }), 'away');
    assert.equal(classifyPresence({ idleMs: 5 * MINUTE, sleepAfterMs: 5 * MINUTE }), 'sleep');
    assert.equal(classifyPresence({ idleMs: 30 * MINUTE }), 'away', '没设阈值时最多只算发呆');
    assert.equal(classifyPresence({ idleMs: 0, locked: true }), 'locked');
    assert.equal(classifyPresence({ idleMs: 30 * MINUTE, locked: true, sleepAfterMs: 3 * MINUTE }), 'locked');
    assert.equal(classifyPresence({}), 'active');
    assert.deepEqual(PRESENCE_STATES, ['active', 'away', 'sleep', 'locked']);
});

test('the monitor samples right away, then on a 10 second timer', () => {
    const harness = createHarness();
    harness.monitor.start();

    assert.deepEqual(harness.reported, ['active']);
    assert.equal(harness.timers.length, 1);
    assert.equal(harness.timers[0].delayMs, PRESENCE_TICK_MS);

    harness.setIdle(2 * AWAY_IDLE_MS);
    harness.tick();
    assert.equal(harness.reported.at(-1), 'away');

    harness.setIdle(6 * MINUTE);
    harness.tick();
    assert.equal(harness.reported.at(-1), 'sleep');
});

test('the sleep threshold comes from settings, and 0 means never', () => {
    const harness = createHarness({ settings: { idleSleepMinutes: 0 } });
    harness.monitor.start();
    harness.setIdle(60 * MINUTE);
    harness.tick();

    assert.equal(harness.reported.at(-1), 'away');
});

test('locking reports locked immediately, and unlocking counts as present for a grace period', () => {
    const harness = createHarness();
    harness.monitor.start();

    harness.powerMonitor.emit('lock-screen');
    assert.equal(harness.reported.at(-1), 'locked');

    // 自动解锁不产生输入，空闲时长还很大
    harness.setIdle(20 * MINUTE);
    harness.powerMonitor.emit('unlock-screen');
    assert.equal(harness.reported.at(-1), 'active');

    // 宽限期里如果一直没有动，就重新判定为睡着
    harness.clock.value += UNLOCK_GRACE_MS + 1;
    harness.tick();
    assert.equal(harness.reported.at(-1), 'sleep');
});

test('suspend and resume are treated like lock and unlock', () => {
    const harness = createHarness();
    harness.monitor.start();

    harness.powerMonitor.emit('suspend');
    assert.equal(harness.reported.at(-1), 'locked');
    harness.powerMonitor.emit('resume');
    assert.equal(harness.reported.at(-1), 'active');
});

test('stop removes the timer and the powerMonitor listeners', () => {
    const harness = createHarness();
    harness.monitor.start();
    harness.monitor.stop();

    assert.equal(harness.timers.length, 0);
    assert.equal(harness.powerMonitor.listenerCount('lock-screen'), 0);
    assert.equal(harness.powerMonitor.listenerCount('unlock-screen'), 0);
    assert.equal(harness.powerMonitor.listenerCount('suspend'), 0);
    assert.equal(harness.powerMonitor.listenerCount('resume'), 0);
});

test('start is idempotent and a missing powerMonitor is tolerated', () => {
    const harness = createHarness();
    harness.monitor.start();
    harness.monitor.start();
    assert.equal(harness.timers.length, 1);

    const reported = [];
    const monitor = createPresenceMonitor({
        powerMonitor: undefined,
        getSystemIdleTime: () => 0,
        getSettings: () => ({}),
        onPresence: (presence) => reported.push(presence),
        setTimer: () => 1,
        clearTimer: () => {}
    });
    monitor.start();
    assert.deepEqual(reported, ['active']);
});
