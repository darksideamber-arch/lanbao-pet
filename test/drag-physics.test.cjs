const test = require('node:test');
const assert = require('node:assert/strict');
const physics = require('../drag-physics');

const WORK_AREA = { x: 0, y: 25, width: 1440, height: 1400 };

function rect(x, y, width = 300, height = 400) {
    return { x, y, width, height };
}

function boundsOf(workArea = WORK_AREA) {
    return physics.resolveBounds([workArea]);
}

test('bounds are the union of every display work area', () => {
    assert.deepEqual(
        physics.resolveBounds([
            { x: -1440, y: 0, width: 1440, height: 900 },
            { x: 0, y: 25, width: 2560, height: 1400 }
        ]),
        { left: -1440, top: 0, right: 2560, bottom: 1425 }
    );
    assert.equal(physics.resolveBounds([]), null);
    assert.equal(physics.resolveBounds(null), null);
});

test('velocity is estimated from the last 120ms of samples and ignores stale movement', () => {
    const still = [
        { t: 0, x: 0, y: 0 },
        { t: 100, x: 0, y: 0 }
    ];
    assert.deepEqual(physics.estimateVelocity(still), { x: 0, y: 0 });
    assert.deepEqual(physics.estimateVelocity([]), { x: 0, y: 0 });

    // 0–100ms 里动过，之后停住：松手时不应该被算成甩出去
    const stale = [
        { t: 0, x: 0, y: 0 },
        { t: 100, x: 300, y: 0 },
        { t: 400, x: 300, y: 0 },
        { t: 500, x: 300, y: 0 }
    ];
    assert.deepEqual(physics.estimateVelocity(stale), { x: 0, y: 0 });

    const moving = [
        { t: 1000, x: 0, y: 0 },
        { t: 1100, x: 100, y: -50 }
    ];
    assert.equal(physics.speedOf(physics.estimateVelocity(moving)), Math.hypot(1, -0.5));
});

test('a fling travels in the flung direction, slows down and comes to rest inside the bounds', () => {
    const fling = physics.createFling({ rect: rect(400, 600), velocity: { x: 1.5, y: 0 }, bounds: boundsOf() });
    const events = [];
    let last = null;

    for (let frame = 0; frame < 200 && !fling.done; frame += 1) {
        last = physics.stepFling(fling);
        events.push(last);
    }

    assert.equal(last.type, 'rest');
    assert.ok(last.x > 750 && last.x < 850, `松手速度 1.5 px/ms 应该滑出 400px 左右，实际停在 x=${last.x}`);
    assert.ok(last.x + 300 <= WORK_AREA.x + WORK_AREA.width);
    assert.equal(last.y, 600);
    assert.ok(events.length < 120, `不应该滑很久，实际 ${events.length} 帧`);
});

test('a fling into a wall bounces back with reduced speed', () => {
    const fling = physics.createFling({ rect: rect(1100, 600), velocity: { x: 2, y: 0 }, bounds: boundsOf() });
    const bounces = [];
    let last = null;

    for (let frame = 0; frame < 300 && !fling.done; frame += 1) {
        last = physics.stepFling(fling);
        if (last.type === 'bounce') bounces.push(last);
    }

    assert.equal(bounces.length, 1);
    assert.equal(bounces[0].side, 'right');
    assert.ok(bounces[0].speed < 2 && bounces[0].speed > 0.12, `撞墙后的速度 ${bounces[0].speed}`);
    assert.ok(last.x + 300 <= WORK_AREA.x + WORK_AREA.width, '反弹后不能穿出屏幕');
    assert.equal(last.type, 'rest');
});

test('hitting a wall too slowly just sticks to it instead of bouncing', () => {
    // 松手速度 0.3 px/ms 一共能滑 ~80px；离墙 64px 时撞上，那一刻的速度只剩 0.06，低于回弹门槛
    const slideDistance = 16 / (1 - physics.FRICTION_PER_FRAME);
    const distanceToWall = Math.round(slideDistance * (0.3 - 0.06));
    const startX = WORK_AREA.x + WORK_AREA.width - 300 - distanceToWall;
    const fling = physics.createFling({ rect: rect(startX, 600), velocity: { x: 0.3, y: 0 }, bounds: boundsOf() });
    const events = [];

    for (let frame = 0; frame < 200 && !fling.done; frame += 1) {
        events.push(physics.stepFling(fling));
    }

    assert.equal(events.some((event) => event.type === 'bounce'), false, JSON.stringify(events.filter((event) => event.type !== 'moving')));
    assert.equal(events.at(-1).x + 300, WORK_AREA.x + WORK_AREA.width);
});

test('after coming to rest the pet snaps to a nearby edge but stays put in the middle', () => {
    assert.deepEqual(physics.settleRect(rect(6, 500), boundsOf()), { rect: rect(0, 500), snapped: ['left'] });
    assert.deepEqual(physics.settleRect(rect(1132, 500), boundsOf()).snapped, ['right']);
    assert.deepEqual(physics.settleRect(rect(500, 27), boundsOf()).snapped, ['top']);
    assert.deepEqual(physics.settleRect(rect(500, 1018), boundsOf()).snapped, ['bottom']);
    assert.deepEqual(physics.settleRect(rect(500, 900), boundsOf()), { rect: rect(500, 900), snapped: [] });
});

test('a pet that ended up off screen is pulled back in', () => {
    const { rect: settled, snapped } = physics.settleRect(rect(-900, 2000), boundsOf());
    assert.equal(settled.x, 0);
    assert.equal(settled.y, WORK_AREA.y + WORK_AREA.height - 400);
    assert.deepEqual(snapped, ['left', 'bottom']);
});

test('while dragging most of the pet can go off screen, but never all of it', () => {
    const dragged = physics.clampDragRect(rect(-5000, -5000), boundsOf());
    assert.equal(dragged.x + 300, physics.MIN_VISIBLE);
    assert.equal(dragged.y + 400, WORK_AREA.y + physics.MIN_VISIBLE);

    const inside = physics.clampDragRect(rect(400, 300), boundsOf());
    assert.deepEqual(inside, rect(400, 300));
});
