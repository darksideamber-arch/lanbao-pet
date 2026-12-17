// 主进程里的窗口移动控制器。
// 拖拽由主进程轮询光标位置驱动（渲染层只报告“按下 / 松开”），松手后交给 drag-physics 做惯性、回弹、贴边。
// 放在主进程的两个好处：不受页面节流影响；窗口缩放后坐标也不会错位。

const {
    MIN_FLING_SPEED,
    clampDragRect,
    createFling,
    estimateVelocity,
    resolveBounds,
    settleRect,
    speedOf,
    stepFling
} = require('./drag-physics');

const FRAME_MS = 16;
// 渲染层意外丢掉 mouseup 时的兜底：拖这么久还没松手就当作已经松开
const DRAG_TIMEOUT_MS = 60 * 1000;

// 以鼠标所在屏幕的可用区域为准，包括在主屏左侧、上方的负坐标屏幕。
function recoveryBounds(area, bounds) {
    const width = Math.min(bounds.width, area.width);
    const height = Math.min(bounds.height, area.height);
    return {
        x: Math.round(area.x + (area.width - width) / 2),
        y: Math.round(area.y + (area.height - height) / 2),
        width, height
    };
}

function createWindowMotion({
    getWindow,
    screen,
    notify = () => {},
    onSettled = () => {},
    setTimer = setInterval,
    clearTimer = clearInterval,
    now = Date.now
}) {
    let loop = null;
    let mode = 'idle';
    let grabOffset = { x: 0, y: 0 };
    let dragSize = { width: 0, height: 0 };
    let dragStartedAt = 0;
    let samples = [];
    let fling = null;
    let lastPosition = null;

    const activeWindow = () => {
        const win = getWindow();
        return win && !win.isDestroyed() ? win : null;
    };
    const workAreas = () => screen.getAllDisplays().map((display) => display.workArea);

    function stopLoop() {
        if (loop === null) return;
        clearTimer(loop);
        loop = null;
    }

    function runLoop(frame) {
        stopLoop();
        loop = setTimer(frame, FRAME_MS);
    }

    function moveTo(win, rect) {
        const next = { x: Math.round(rect.x), y: Math.round(rect.y) };
        if (lastPosition && lastPosition.x === next.x && lastPosition.y === next.y) return;

        lastPosition = next;
        win.setPosition(next.x, next.y);
    }

    function dragFrame() {
        const win = activeWindow();
        if (!win || now() - dragStartedAt > DRAG_TIMEOUT_MS) {
            stopDrag();
            return;
        }

        const cursor = screen.getCursorScreenPoint();
        samples.push({ t: now(), x: cursor.x, y: cursor.y });
        moveTo(win, clampDragRect(
            { x: cursor.x - grabOffset.x, y: cursor.y - grabOffset.y, ...dragSize },
            resolveBounds(workAreas())
        ));
    }

    function startDrag() {
        const win = activeWindow();
        if (!win || mode === 'drag') return false;

        const cursor = screen.getCursorScreenPoint();
        const bounds = win.getBounds();
        grabOffset = { x: cursor.x - bounds.x, y: cursor.y - bounds.y };
        dragSize = { width: bounds.width, height: bounds.height };
        dragStartedAt = now();
        samples = [{ t: dragStartedAt, x: cursor.x, y: cursor.y }];
        lastPosition = { x: bounds.x, y: bounds.y };

        mode = 'drag';
        notify({ phase: 'grab' });
        runLoop(dragFrame);
        return true;
    }

    // 收尾：离边很近就贴上去
    function settle() {
        const win = activeWindow();
        if (!win) return { snapped: [] };

        const { rect, snapped } = settleRect(win.getBounds(), resolveBounds(workAreas()));
        moveTo(win, rect);
        if (snapped.length) notify({ phase: 'snap', side: snapped[0] });
        onSettled({ x: Math.round(rect.x), y: Math.round(rect.y) });
        return { snapped };
    }

    function flingFrame() {
        const win = activeWindow();
        if (!win) {
            stopLoop();
            mode = 'idle';
            fling = null;
            return;
        }

        const event = stepFling(fling, FRAME_MS);
        moveTo(win, { x: event.x, y: event.y });
        if (event.type === 'bounce') notify({ phase: 'bounce', side: event.side, speed: event.speed });

        if (event.type === 'rest') {
            stopLoop();
            mode = 'idle';
            fling = null;
            settle();
        }
    }

    function stopDrag() {
        if (mode !== 'drag') return;
        stopLoop();
        mode = 'idle';

        const win = activeWindow();
        if (!win) return;

        const velocity = estimateVelocity(samples);
        if (speedOf(velocity) < MIN_FLING_SPEED) {
            settle();
            return;
        }

        fling = createFling({ rect: win.getBounds(), velocity, bounds: resolveBounds(workAreas()) });
        notify({
            phase: 'fling',
            speed: speedOf(velocity),
            horizontal: Math.abs(velocity.x) >= Math.abs(velocity.y)
        });
        lastPosition = null;
        mode = 'fling';
        runLoop(flingFrame);
    }

    function stop() {
        stopLoop();
        mode = 'idle';
        fling = null;
    }

    return { startDrag, stopDrag, settle, stop, getMode: () => mode };
}

module.exports = { DRAG_TIMEOUT_MS, FRAME_MS, createWindowMotion, recoveryBounds };
