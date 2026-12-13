// 拖拽物理：松手后的惯性、撞边回弹、贴边吸附。纯计算，不碰 Electron。
// 坐标一律用屏幕坐标（DIP），矩形为 { x, y, width, height }，速度单位是 px/ms。

const FRAME_MS = 16;

// 每 16ms 保留的速度比例：0.94 时松手速度 1.5 px/ms（约 1500 px/s）能滑出 400px，一秒多一点停下
const FRICTION_PER_FRAME = 0.94;
// 低于这个速度（px/ms）视为停下
const MIN_SPEED = 0.02;
// 松手时低于这个速度不产生惯性，只做贴边
const MIN_FLING_SPEED = 0.25;
// 撞边时法向速度低于它就直接贴住，否则反弹
const BOUNCE_MIN_SPEED = 0.12;
// 撞边后法向速度保留的比例
const RESTITUTION = 0.55;
// 离边不超过这个距离（px）就吸附
const SNAP_DISTANCE = 10;
// 拖拽时窗口至少留在屏幕内的尺寸（px）
const MIN_VISIBLE = 60;

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function isValidRect(rect) {
    return Boolean(rect)
        && Number.isFinite(rect.x) && Number.isFinite(rect.y)
        && Number.isFinite(rect.width) && Number.isFinite(rect.height)
        && rect.width > 0 && rect.height > 0;
}

function roundPosition(rect) {
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: rect.width, height: rect.height };
}

// 多显示器：取所有工作区的外包矩形，桌宠可以跨屏，但出不了整个桌面的边
function resolveBounds(workAreas) {
    const areas = (Array.isArray(workAreas) ? workAreas : []).filter(isValidRect);
    if (!areas.length) return null;

    return areas.reduce((bounds, area) => ({
        left: Math.min(bounds.left, area.x),
        top: Math.min(bounds.top, area.y),
        right: Math.max(bounds.right, area.x + area.width),
        bottom: Math.max(bounds.bottom, area.y + area.height)
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
}

// samples 为按时间升序的 [{ t, x, y }]，取最后 windowMs 内的首尾算速度
function estimateVelocity(samples, windowMs = 120) {
    const valid = (Array.isArray(samples) ? samples : []).filter((sample) => (
        Number.isFinite(sample.t) && Number.isFinite(sample.x) && Number.isFinite(sample.y)
    ));
    if (valid.length < 2) return { x: 0, y: 0 };

    const last = valid[valid.length - 1];
    const cutoff = last.t - windowMs;
    const first = valid.find((sample) => sample.t >= cutoff) || valid[0];
    const elapsed = last.t - first.t;
    if (elapsed <= 0) return { x: 0, y: 0 };

    return { x: (last.x - first.x) / elapsed, y: (last.y - first.y) / elapsed };
}

function speedOf(velocity) {
    return Math.hypot(velocity?.x || 0, velocity?.y || 0);
}

function createFling({ rect, velocity, bounds }) {
    return {
        rect: roundPosition(rect),
        bounds: bounds || null,
        vx: Number(velocity?.x) || 0,
        vy: Number(velocity?.y) || 0,
        done: false
    };
}

// 推进一帧。返回 { type: 'moving' | 'rest' | 'bounce', x, y, side?, speed? }
function stepFling(fling, dtMs = FRAME_MS) {
    if (!fling || fling.done) {
        return { type: 'rest', x: fling?.rect.x ?? 0, y: fling?.rect.y ?? 0 };
    }

    const keep = Math.pow(FRICTION_PER_FRAME, dtMs / FRAME_MS);
    fling.vx *= keep;
    fling.vy *= keep;
    fling.rect.x += fling.vx * dtMs;
    fling.rect.y += fling.vy * dtMs;

    if (Math.abs(fling.vx) < MIN_SPEED) fling.vx = 0;
    if (Math.abs(fling.vy) < MIN_SPEED) fling.vy = 0;

    const { rect, bounds } = fling;
    let bounce = null;

    if (bounds) {
        const hitEdge = (side, normalSpeed, reverse, stop) => {
            if (normalSpeed >= BOUNCE_MIN_SPEED) {
                reverse();
                bounce = { type: 'bounce', side, speed: normalSpeed };
            } else {
                stop();
            }
        };

        if (rect.x < bounds.left) {
            rect.x = bounds.left;
            hitEdge('left', Math.abs(fling.vx), () => { fling.vx = -fling.vx * RESTITUTION; }, () => { fling.vx = 0; });
        }
        if (rect.x + rect.width > bounds.right) {
            rect.x = bounds.right - rect.width;
            hitEdge('right', Math.abs(fling.vx), () => { fling.vx = -fling.vx * RESTITUTION; }, () => { fling.vx = 0; });
        }
        if (rect.y < bounds.top) {
            rect.y = bounds.top;
            hitEdge('top', Math.abs(fling.vy), () => { fling.vy = -fling.vy * RESTITUTION; }, () => { fling.vy = 0; });
        }
        if (rect.y + rect.height > bounds.bottom) {
            rect.y = bounds.bottom - rect.height;
            hitEdge('bottom', Math.abs(fling.vy), () => { fling.vy = -fling.vy * RESTITUTION; }, () => { fling.vy = 0; });
        }
    }

    if (fling.vx === 0 && fling.vy === 0) {
        fling.done = true;
        return { type: 'rest', x: Math.round(rect.x), y: Math.round(rect.y) };
    }

    if (bounce) {
        return { ...bounce, x: Math.round(rect.x), y: Math.round(rect.y) };
    }

    return { type: 'moving', x: Math.round(rect.x), y: Math.round(rect.y) };
}

// 静止后的收尾：离边很近就贴上去；整体跑出屏幕就拉回来。返回 { rect, snapped: [] }
function settleRect(rect, bounds, snapDistance = SNAP_DISTANCE) {
    const next = roundPosition(rect);
    const snapped = [];
    if (!bounds) return { rect: next, snapped };

    if (next.x - bounds.left <= snapDistance) {
        next.x = bounds.left;
        snapped.push('left');
    } else if (bounds.right - (next.x + next.width) <= snapDistance) {
        next.x = bounds.right - next.width;
        snapped.push('right');
    }

    if (next.y - bounds.top <= snapDistance) {
        next.y = bounds.top;
        snapped.push('top');
    } else if (bounds.bottom - (next.y + next.height) <= snapDistance) {
        next.y = bounds.bottom - next.height;
        snapped.push('bottom');
    }

    next.x = clamp(next.x, bounds.left, bounds.right - next.width);
    next.y = clamp(next.y, bounds.top, bounds.bottom - next.height);
    return { rect: next, snapped };
}

// 拖拽过程中允许把窗口大部分拖出屏幕，但始终留一小块在屏幕内，免得找不回来
function clampDragRect(rect, bounds, minVisible = MIN_VISIBLE) {
    if (!bounds) return roundPosition(rect);

    return {
        ...roundPosition(rect),
        x: Math.round(clamp(rect.x, bounds.left - rect.width + minVisible, bounds.right - minVisible)),
        y: Math.round(clamp(rect.y, bounds.top - rect.height + minVisible, bounds.bottom - minVisible))
    };
}

module.exports = {
    BOUNCE_MIN_SPEED,
    FRICTION_PER_FRAME,
    MIN_FLING_SPEED,
    MIN_SPEED,
    MIN_VISIBLE,
    RESTITUTION,
    SNAP_DISTANCE,
    clampDragRect,
    createFling,
    estimateVelocity,
    resolveBounds,
    settleRect,
    speedOf,
    stepFling
};
