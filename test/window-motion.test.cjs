const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowMotion } = require('../window-motion');
const { DRAG_TIMEOUT_MS } = require('../window-motion');

const WORK_AREA = { x: 0, y: 25, width: 1440, height: 1400 };

// 假的窗口和屏幕：位置、光标、时间都由测试控制
function createHarness({ bounds = { x: 400, y: 600, width: 300, height: 400 }, cursor = { x: 500, y: 700 } } = {}) {
    const win = {
        bounds: { ...bounds },
        moves: [],
        isDestroyed: () => false,
        getBounds() {
            return { ...this.bounds };
        },
        setPosition(x, y) {
            this.bounds.x = x;
            this.bounds.y = y;
            this.moves.push([x, y]);
        }
    };
    const screen = {
        cursor: { ...cursor },
        getAllDisplays: () => [{ workArea: WORK_AREA }],
        getCursorScreenPoint() {
            return { ...this.cursor };
        }
    };
    const clock = { value: 0 };
    const frames = [];
    const notes = [];

    const motion = createWindowMotion({
        getWindow: () => win,
        screen,
        notify: (payload) => notes.push(payload),
        setTimer: (frame) => {
            frames.push(frame);
            return frames.length;
        },
        clearTimer: () => {
            frames.length = 0;
        },
        now: () => clock.value
    });

    return {
        win,
        screen,
        clock,
        notes,
        motion,
        // 走一帧（16ms）
        tick() {
            clock.value += 16;
            frames.at(-1)?.();
        },
        isLooping: () => frames.length > 0
    };
}

test('the window follows the cursor during a drag and keeps the grab offset', () => {
    const h = createHarness();
    assert.equal(h.motion.startDrag(), true);
    assert.deepEqual(h.notes, [{ phase: 'grab' }]);

    h.screen.cursor = { x: 560, y: 740 };
    h.tick();
    h.screen.cursor = { x: 700, y: 760 };
    h.tick();

    assert.deepEqual(h.win.moves, [[460, 640], [600, 660]]);
    assert.equal(h.motion.getMode(), 'drag');
});

test('dragging can hide most of the pet off screen but leaves a visible corner', () => {
    const h = createHarness();
    h.motion.startDrag();
    h.screen.cursor = { x: -5000, y: -5000 };
    h.tick();

    assert.equal(h.win.bounds.x + 300, 60);
    assert.equal(h.win.bounds.y + 400, WORK_AREA.y + 60);
});

test('releasing without speed only settles: no inertia, snaps to a nearby edge', () => {
    const h = createHarness({ bounds: { x: 6, y: 600, width: 300, height: 400 }, cursor: { x: 100, y: 700 } });
    h.motion.startDrag();
    h.tick();
    h.motion.stopDrag();

    assert.equal(h.motion.getMode(), 'idle');
    assert.equal(h.isLooping(), false);
    assert.deepEqual(h.win.bounds, { x: 0, y: 600, width: 300, height: 400 });
    assert.equal(h.notes.some((note) => note.phase === 'fling'), false);
});

test('releasing after a fast move starts a fling that bounces and ends inside the screen', () => {
    const h = createHarness({ bounds: { x: 1050, y: 600, width: 300, height: 400 }, cursor: { x: 1150, y: 700 } });
    h.motion.startDrag();
    // 快速向右拖，一直拖到贴着右边缘
    for (let step = 1; step <= 5; step += 1) {
        h.screen.cursor = { x: 1150 + step * 20, y: 700 };
        h.tick();
    }
    h.motion.stopDrag();

    assert.equal(h.motion.getMode(), 'fling');
    const fling = h.notes.find((note) => note.phase === 'fling');
    assert.equal(fling.horizontal, true);
    assert.ok(fling.speed > 1);

    for (let frame = 0; frame < 600 && h.isLooping(); frame += 1) h.tick();

    assert.equal(h.motion.getMode(), 'idle');
    assert.ok(h.notes.some((note) => note.phase === 'bounce' && note.side === 'right'), JSON.stringify(h.notes));
    const final = h.win.getBounds();
    assert.ok(final.x >= 0 && final.x + final.width <= WORK_AREA.x + WORK_AREA.width);
    assert.ok(final.y >= WORK_AREA.y && final.y + final.height <= WORK_AREA.y + WORK_AREA.height);
});

test('a drag that never gets released is stopped as a safety net', () => {
    const h = createHarness();
    h.motion.startDrag();
    h.clock.value = DRAG_TIMEOUT_MS + 1;
    h.tick();

    assert.equal(h.motion.getMode(), 'idle');
    assert.equal(h.isLooping(), false);
});

test('a destroyed window stops the loop instead of throwing', () => {
    const h = createHarness();
    h.motion.startDrag();
    h.win.isDestroyed = () => true;
    assert.doesNotThrow(() => h.tick());
    assert.equal(h.motion.getMode(), 'idle');
});

test('settle pulls a pet that is partly off screen back to the edge', () => {
    const h = createHarness({ bounds: { x: -250, y: 600, width: 300, height: 400 } });
    const result = h.motion.settle();

    assert.deepEqual(result.snapped, ['left']);
    assert.equal(h.win.getBounds().x, 0);
});
