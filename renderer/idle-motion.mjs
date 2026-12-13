// 待机小动作的数据与规则：纯函数，不碰 DOM，可以直接在 Node 测试里 import。
// 设计原则是“动一阵、歇一阵”：每隔几秒做一个 1–2 秒的小动作，其余时间完全静止。
// 之前的整体浮动是无限循环动画，会让透明窗口一直重绘，是空闲占用偏高的主因之一。

// 两次小动作之间的等待时间
export const IDLE_MOTION_INTERVAL = Object.freeze({ minMs: 5000, maxMs: 12000 });

// 待机时随机做的小动作。幅度都是相对 220px 舞台的小幅位移
export const MOTIONS = Object.freeze({
    breathe: Object.freeze({
        durationMs: 1400,
        easing: 'ease-in-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(1.035, 1.035)', offset: 0.5 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    sway: Object.freeze({
        durationMs: 1600,
        easing: 'ease-in-out',
        keyframes: Object.freeze([
            { transform: 'rotate(0deg)', offset: 0 },
            { transform: 'rotate(-2.4deg)', offset: 0.3 },
            { transform: 'rotate(2.4deg)', offset: 0.7 },
            { transform: 'rotate(0deg)', offset: 1 }
        ])
    }),
    hop: Object.freeze({
        durationMs: 900,
        easing: 'cubic-bezier(.3, 1.5, .5, 1)',
        keyframes: Object.freeze([
            { transform: 'translateY(0) scale(1, 1)', offset: 0 },
            { transform: 'translateY(-9px) scale(1.02, 0.98)', offset: 0.35 },
            { transform: 'translateY(0) scale(1.04, 0.96)', offset: 0.7 },
            { transform: 'scale(0.98, 1.02)', offset: 0.85 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    tilt: Object.freeze({
        durationMs: 1200,
        easing: 'ease-in-out',
        keyframes: Object.freeze([
            { transform: 'rotate(0deg)', offset: 0 },
            { transform: 'rotate(-6deg)', offset: 0.35 },
            { transform: 'rotate(-6deg)', offset: 0.65 },
            { transform: 'rotate(0deg)', offset: 1 }
        ])
    })
});

// 有外力时的挤压拉伸（Q 弹）：摸头、甩出、撞边
export const IMPACT_MOTIONS = Object.freeze({
    pat: Object.freeze({
        durationMs: 340,
        easing: 'ease-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(1.07, 0.93)', offset: 0.3 },
            { transform: 'scale(0.97, 1.03)', offset: 0.65 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    flingX: Object.freeze({
        durationMs: 380,
        easing: 'ease-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(1.16, 0.86)', offset: 0.3 },
            { transform: 'scale(0.94, 1.06)', offset: 0.7 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    flingY: Object.freeze({
        durationMs: 380,
        easing: 'ease-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(0.86, 1.16)', offset: 0.3 },
            { transform: 'scale(1.06, 0.94)', offset: 0.7 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    bounceX: Object.freeze({
        durationMs: 340,
        easing: 'ease-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(0.82, 1.15)', offset: 0.25 },
            { transform: 'scale(1.07, 0.95)', offset: 0.65 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    bounceY: Object.freeze({
        durationMs: 340,
        easing: 'ease-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(1.15, 0.82)', offset: 0.25 },
            { transform: 'scale(0.95, 1.07)', offset: 0.65 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    })
});

// 为别的 AI 工具的干活状态说话时配的小动作，键是播报种类（见 renderer/work-status.mjs）
export const WORK_MOTIONS = Object.freeze({
    // 开工：轻轻点一下头
    start: Object.freeze({
        durationMs: 520,
        easing: 'ease-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'translateY(3px) scale(1.04, 0.96)', offset: 0.3 },
            { transform: 'translateY(-4px) scale(0.98, 1.02)', offset: 0.65 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    // 等人确认：着急地左右摇
    waiting: Object.freeze({
        durationMs: 640,
        easing: 'ease-in-out',
        keyframes: Object.freeze([
            { transform: 'rotate(0deg)', offset: 0 },
            { transform: 'rotate(-5deg)', offset: 0.2 },
            { transform: 'rotate(5deg)', offset: 0.4 },
            { transform: 'rotate(-4deg)', offset: 0.6 },
            { transform: 'rotate(3deg)', offset: 0.8 },
            { transform: 'rotate(0deg)', offset: 1 }
        ])
    }),
    // 干完了：跳起来庆祝一下
    done: Object.freeze({
        durationMs: 760,
        easing: 'cubic-bezier(.3, 1.5, .5, 1)',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(1.06, 0.94)', offset: 0.18 },
            { transform: 'translateY(-16px) scale(0.94, 1.08)', offset: 0.5 },
            { transform: 'translateY(-12px) rotate(-4deg)', offset: 0.68 },
            { transform: 'scale(1.08, 0.92)', offset: 0.86 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    }),
    // 出错了：泄了气一样蹲下去
    error: Object.freeze({
        durationMs: 640,
        easing: 'ease-in-out',
        keyframes: Object.freeze([
            { transform: 'scale(1, 1)', offset: 0 },
            { transform: 'scale(1.08, 0.86)', offset: 0.25 },
            { transform: 'scale(1.04, 0.9)', offset: 0.6 },
            { transform: 'scale(0.98, 1.02)', offset: 0.85 },
            { transform: 'scale(1, 1)', offset: 1 }
        ])
    })
});

// 某种播报配哪个动作；回来补报和轻点汇报不另外做动作，返回 null
export function workMotionName(kind) {
    return Object.prototype.hasOwnProperty.call(WORK_MOTIONS, kind) ? kind : null;
}

export function listIdleMotionNames() {
    return Object.keys(MOTIONS);
}

export function pickIdleMotion(random = Math.random) {
    const names = listIdleMotionNames();
    return names[Math.min(names.length - 1, Math.floor(random() * names.length))];
}

export function nextIdleDelayMs(random = Math.random, interval = IDLE_MOTION_INTERVAL) {
    const span = interval.maxMs - interval.minMs;
    return Math.round(interval.minMs + Math.min(span, Math.max(0, random() * span)));
}

// 拖拽过程中主进程报上来的事件 → 对应的挤压动作
export function impactMotionName({ phase, side, horizontal } = {}) {
    if (phase === 'fling') return horizontal ? 'flingX' : 'flingY';
    if (phase === 'bounce') return side === 'left' || side === 'right' ? 'bounceX' : 'bounceY';
    return null;
}

// 这些情况下不做待机小动作：睡着了、在想事情、被拖着、正在变身、人不在
export function canPlayIdleMotion(snapshot) {
    return !snapshot.isSleeping
        && !snapshot.isThinking
        && !snapshot.isDragging
        && !snapshot.isTransforming
        && snapshot.presence === 'active';
}
