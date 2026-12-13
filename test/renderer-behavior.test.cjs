const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.resolve(__dirname, '..');

// idle-motion.mjs 和 typewriter.mjs 都是不依赖 DOM 的纯模块，可以直接动态 import
const idleMotion = import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/idle-motion.mjs')).href);
const typewriter = import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/typewriter.mjs')).href);

const IDENTITY_TRANSFORMS = new Set(['scale(1, 1)', 'translateY(0) scale(1, 1)', 'rotate(0deg)']);

// 假的定时器和时钟：手动推进时间，验证上屏节奏
function createClock() {
    const queue = [];
    const clock = {
        value: 0,
        setTimer: (callback) => {
            queue.push(callback);
            return queue.length;
        },
        clearTimer: () => {
            queue.length = 0;
        },
        // 推进 elapsed 毫秒，期间每 30ms 触发一次 tick
        advance(elapsed, tickMs = 30) {
            for (let gone = 0; gone < elapsed; gone += tickMs) {
                clock.value += tickMs;
                queue.shift()?.();
            }
        },
        pending: () => queue.length
    };
    return clock;
}

test('every motion starts and ends at rest and is short', async () => {
    const { MOTIONS, IMPACT_MOTIONS, WORK_MOTIONS } = await idleMotion;

    Object.entries({ ...MOTIONS, ...IMPACT_MOTIONS, ...WORK_MOTIONS }).forEach(([name, motion]) => {
        const { keyframes } = motion;

        assert.ok(motion.durationMs > 0 && motion.durationMs <= 2000, `${name} 的时长应在一两秒内`);
        assert.ok(keyframes.length >= 3, `${name} 至少三帧`);
        assert.equal(keyframes[0].offset, 0, `${name} 第一帧 offset 为 0`);
        assert.equal(keyframes.at(-1).offset, 1, `${name} 最后一帧 offset 为 1`);
        assert.ok(IDENTITY_TRANSFORMS.has(keyframes[0].transform), `${name} 起始应是原样`);
        assert.ok(IDENTITY_TRANSFORMS.has(keyframes.at(-1).transform), `${name} 结束应回到原样`);
        keyframes.forEach((keyframe, index) => {
            assert.ok(typeof keyframe.transform === 'string' && keyframe.transform, `${name} 每一帧都要有 transform`);
            if (index > 0) assert.ok(keyframe.offset > keyframes[index - 1].offset, `${name} 的 offset 应递增`);
        });
    });
});

test('idle motions wait for no one: sleeping, thinking, dragging, transforming or away all pause them', async () => {
    const { canPlayIdleMotion } = await idleMotion;
    const awake = {
        isSleeping: false,
        isThinking: false,
        isDragging: false,
        isTransforming: false,
        presence: 'active'
    };

    assert.equal(canPlayIdleMotion(awake), true);
    Object.keys(awake).forEach((key) => {
        const value = key === 'presence' ? 'away' : true;
        assert.equal(canPlayIdleMotion({ ...awake, [key]: value }), false, `${key} 不满足时不该做待机动作`);
    });
});

test('idle timing stays inside the configured interval and drag events map to a squash', async () => {
    const { IDLE_MOTION_INTERVAL, impactMotionName, nextIdleDelayMs, pickIdleMotion, listIdleMotionNames } = await idleMotion;

    assert.equal(nextIdleDelayMs(() => 0), IDLE_MOTION_INTERVAL.minMs);
    assert.equal(nextIdleDelayMs(() => 1), IDLE_MOTION_INTERVAL.maxMs);
    assert.equal(nextIdleDelayMs(() => 0.5, { minMs: 0, maxMs: 10 }), 5);
    assert.ok(listIdleMotionNames().includes(pickIdleMotion(() => 0.99)));

    assert.equal(impactMotionName({ phase: 'fling', horizontal: true }), 'flingX');
    assert.equal(impactMotionName({ phase: 'fling', horizontal: false }), 'flingY');
    assert.equal(impactMotionName({ phase: 'bounce', side: 'left' }), 'bounceX');
    assert.equal(impactMotionName({ phase: 'bounce', side: 'bottom' }), 'bounceY');
    assert.equal(impactMotionName({ phase: 'snap', side: 'left' }), null);
    assert.equal(impactMotionName(undefined), null);
});

test('each work announcement has its own short motion, and the two kinds that only report have none', async () => {
    const { WORK_MOTIONS, workMotionName } = await idleMotion;

    assert.deepEqual(Object.keys(WORK_MOTIONS).sort(), ['done', 'error', 'start', 'waiting']);
    ['start', 'waiting', 'done', 'error'].forEach((kind) => {
        assert.equal(workMotionName(kind), kind);
    });
    assert.equal(workMotionName('back'), null, '回来补报不另外做动作');
    assert.equal(workMotionName('tap'), null, '轻点汇报已经有摸头的动作');
    assert.equal(workMotionName('constructor'), null, '不认识的种类不能借到原型上的属性');
    assert.equal(workMotionName(undefined), null);
});

test('reveal speed has a floor but speeds up so the text never lags more than 2.5s behind the stream', async () => {
    const { DEFAULT_CHARS_PER_SECOND, MAX_LAG_MS, advanceReveal, revealRate } = await typewriter;

    assert.equal(revealRate(10), DEFAULT_CHARS_PER_SECOND);
    assert.equal(revealRate(500), (500 * 1000) / MAX_LAG_MS);

    assert.equal(advanceReveal({ progress: 0, targetLength: 100, elapsedMs: 1000 }), DEFAULT_CHARS_PER_SECOND);
    assert.equal(advanceReveal({ progress: 90, targetLength: 100, elapsedMs: 60000 }), 100, '不能超过目标长度');
    assert.equal(advanceReveal({ progress: 50, targetLength: 100, elapsedMs: 0 }), 50, '时间为零时不动');
    assert.equal(advanceReveal({ progress: 50, targetLength: 40, elapsedMs: 1000 }), 40, '目标变短时收回去');
});

test('half-received markdown gets its dangling marks closed for display only', async () => {
    const { closeDanglingMarkdown } = await typewriter;

    assert.equal(closeDanglingMarkdown(''), '');
    assert.equal(closeDanglingMarkdown('已经闭合的 **粗体** 和 `代码`'), '已经闭合的 **粗体** 和 `代码`');
    assert.equal(closeDanglingMarkdown('还没写完的 **粗'), '还没写完的 **粗**');
    assert.equal(closeDanglingMarkdown('代码还没闭合 `cons'), '代码还没闭合 `cons`');
    assert.equal(closeDanglingMarkdown('```js\nconsole.log(1)'), '```js\nconsole.log(1)\n```');
    assert.equal(closeDanglingMarkdown('```js\n**不在围栏里闭合\n```'), '```js\n**不在围栏里闭合\n```');
    assert.equal(closeDanglingMarkdown(null), '');
});

test('the reply is revealed character by character and reports completion exactly once', async () => {
    const { createRevealController } = await typewriter;
    const clock = createClock();
    const revealed = [];

    const controller = createRevealController({
        onReveal: (text, { done }) => revealed.push({ text, done }),
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });

    controller.push('蓝宝上线喵');
    assert.equal(clock.pending(), 1, '收到分片后开始走表');
    clock.advance(1000);

    assert.equal(revealed.at(-1).text, '蓝宝上线喵', '5 个字一秒内放完');
    assert.equal(revealed.at(-1).done, false, '流还没结束，追上流也不算完成');
    assert.equal(clock.pending(), 0, '追上流之后停表');
    assert.deepEqual(controller.getSnapshot(), { targetLength: 5, shownLength: 5, finished: false });

    controller.finish('蓝宝上线喵');
    assert.equal(revealed.filter((entry) => entry.done).length, 1, '完成只通知一次');
    assert.deepEqual(controller.getSnapshot(), { targetLength: 5, shownLength: 5, finished: true });

    // 没走流式的直接回复：finish 之后从头逐字放完，完成也只通知一次
    const immediate = [];
    const direct = createRevealController({
        onReveal: (text, { done }) => immediate.push({ text, done }),
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });
    direct.finish('直接返回的结果');
    assert.equal(immediate.length, 0, 'finish 不会同步显示任何内容');
    clock.advance(5000);

    assert.equal(immediate.filter((entry) => entry.done).length, 1);
    assert.equal(immediate.at(-1).text, '直接返回的结果');
    assert.equal(direct.getSnapshot().finished, true);
});

test('a long final chunk is still fully shown within 2.5 seconds', async () => {
    const { createRevealController } = await typewriter;
    const clock = createClock();
    let latest = '';

    const controller = createRevealController({
        onReveal: (text) => { latest = text; },
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });

    const longReply = '好'.repeat(600);
    controller.finish(longReply);
    clock.advance(2510);

    assert.equal(latest.length, longReply.length, `2.5 秒后应该全部显示，实际显示了 ${latest.length} / ${longReply.length} 字`);
    assert.equal(controller.getSnapshot().finished, true);
    assert.equal(clock.pending(), 0, '显示完就停表');
});

test('a long reply is never more than 2.5 seconds behind while the stream is still going', async () => {
    const { createRevealController, MAX_LAG_MS } = await typewriter;
    const clock = createClock();
    const lags = [];

    const controller = createRevealController({
        onReveal: (text, { totalLength }) => lags.push(totalLength - text.length),
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });

    controller.push('长'.repeat(400));
    clock.advance(1000);
    // 欠账越多显示越快：按每秒 45 字的基础速度，1 秒只能放出 45 字；这里 1 秒放出了 130 多字
    assert.ok(lags.at(-1) <= 270, `1 秒后欠账应该明显减少，实际还欠 ${lags.at(-1)} 字`);

    clock.advance(MAX_LAG_MS);
    // 流还在进行时是渐近追赶（每 2.5 秒欠账缩到约 37%），真正的“2.5 秒内放完”由流结束后的 finish 保证
    assert.ok(lags.at(-1) <= 150, `3.5 秒后欠账应不到四成，实际还欠 ${lags.at(-1)} 字`);
    assert.equal(controller.getSnapshot().finished, false, '流没结束就不算完成');
});

test('text grows gradually while streaming, and skip shows everything at once', async () => {
    const { createRevealController } = await typewriter;
    const clock = createClock();
    const lengths = [];
    const doneCount = { value: 0 };

    const controller = createRevealController({
        onReveal: (text, { done }) => {
            lengths.push(text.length);
            if (done) doneCount.value += 1;
        },
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });

    controller.push('一二三四五六七八九十');
    clock.advance(200);

    assert.ok(lengths.length >= 4, '应该是逐步放出来的');
    assert.deepEqual([...new Set(lengths)], lengths, '已显示长度只增不减');
    assert.ok(lengths.at(-1) < 10, '不该一下子全出来');

    controller.skip();
    assert.equal(controller.getSnapshot().shownLength, 10);
    assert.equal(controller.getSnapshot().finished, false, '流还没结束，跳过只是先把已有的字全部显示');
    assert.equal(clock.pending(), 0);

    controller.finish('一二三四五六七八九十');
    assert.equal(controller.getSnapshot().finished, true);
    assert.equal(doneCount.value, 1);
});

test('"still typing" is decided from the controller snapshot, so callers never read field names themselves', async () => {
    const { createRevealController, isRevealPending } = await typewriter;
    const clock = createClock();
    const controller = createRevealController({
        onReveal: () => {},
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });

    // 这里以前是调用方自己去读快照里并不存在的字段，“还在打字”永远判成 false，点气泡跳过从来没生效过
    assert.equal(isRevealPending(controller.getSnapshot()), false, '还没收到任何内容');
    assert.equal(isRevealPending(null), false);

    controller.finish('字'.repeat(300));
    clock.advance(500);
    assert.equal(controller.getSnapshot().shownLength < 300, true);
    assert.equal(isRevealPending(controller.getSnapshot()), true, '字还没放完，算还在打字');

    // 调用方据此跳过：跳过后已有的字全部显示，快照和判断保持一致
    if (isRevealPending(controller.getSnapshot())) controller.skip();
    assert.equal(controller.getSnapshot().shownLength, 300);
    assert.equal(isRevealPending(controller.getSnapshot()), false, '流已结束、字已放完，不再算打字');

    // 流没结束时，即使暂时追上了流，也仍然算还在打字（后面还会有分片）
    const streamClock = createClock();
    const streaming = createRevealController({
        onReveal: () => {},
        setTimer: streamClock.setTimer,
        clearTimer: streamClock.clearTimer,
        now: () => streamClock.value
    });
    streaming.push('流式');
    streamClock.advance(500);
    assert.equal(streaming.getSnapshot().shownLength, 2, '已经追上流');
    assert.equal(isRevealPending(streaming.getSnapshot()), true, '流没结束就不算打完');
});

test('the frame meta and the snapshot agree on whether the reply is finished', async () => {
    const { createRevealController } = await typewriter;
    const clock = createClock();
    let lastMeta = null;

    const controller = createRevealController({
        onReveal: (_text, meta) => { lastMeta = meta; },
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        now: () => clock.value
    });

    controller.push('流式回复');
    clock.advance(2000);
    assert.deepEqual(Object.keys(lastMeta).sort(), ['done', 'totalLength'], '回调给的字段只有 done 和 totalLength');
    assert.equal(lastMeta.done, false);
    assert.equal(lastMeta.totalLength, controller.getSnapshot().targetLength);

    controller.finish('流式回复');
    assert.equal(lastMeta.done, true);
    assert.equal(lastMeta.done, controller.getSnapshot().finished, '回调里的 done 和快照里的 finished 是同一件事');
});
