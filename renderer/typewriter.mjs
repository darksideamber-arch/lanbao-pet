// 回复逐字上屏的节奏控制：纯计算，不碰 DOM，可以直接在 Node 测试里 import。
// 之前是分片一到就整段刷新，半截的 Markdown 会露出星号和反引号；现在逐个字放出来。
// 速度有下限（默认每秒 45 字）；落后越多显示越快（渐近追赶，每 MAX_LAG_MS 欠账缩到约 37%）；
// 流一结束，剩下的字改成线性放完，必定在 MAX_LAG_MS 内全部显示。

export const DEFAULT_CHARS_PER_SECOND = 45;
export const MAX_LAG_MS = 2500;
export const TICK_MS = 30;

// 还剩这么多字没显示时的显示速度（字 / 秒）：欠账越多越快，保证落后不超过 MAX_LAG_MS
export function revealRate(remainingLength, charsPerSecond = DEFAULT_CHARS_PER_SECOND) {
    const remaining = Math.max(0, remainingLength);
    return Math.max(charsPerSecond, (remaining * 1000) / MAX_LAG_MS);
}

// 往前推进一小段时间后，累计“挣到”的字数（含小数，避免低速时每帧取整丢进度）。
// rate 不传就按当前欠账动态算；流结束后由调用方定死，这样剩下的字是线性放完的，一定能在期限内结束。
export function advanceReveal({ progress, targetLength, elapsedMs, charsPerSecond = DEFAULT_CHARS_PER_SECOND, rate = null }) {
    const target = Math.max(0, Math.floor(Number(targetLength) || 0));
    const current = Math.min(target, Math.max(0, Number(progress) || 0));
    const elapsed = Math.max(0, Number(elapsedMs) || 0);
    const effectiveRate = Number.isFinite(rate) && rate > 0
        ? rate
        : revealRate(target - current, charsPerSecond);

    const next = current + (elapsed * effectiveRate) / 1000;
    return target - next < 1e-6 ? target : Math.min(target, next);
}

// 只显示到一半时，把还没闭合的标记补上，免得露出 ** 或反引号
export function closeDanglingMarkdown(text) {
    const source = String(text ?? '');
    if (!source) return '';

    let insideFence = false;
    const lines = source.split('\n').map((line) => {
        if (/^\s*```/.test(line)) {
            insideFence = !insideFence;
            return line;
        }
        if (insideFence) return line;

        let closed = line;
        if (((closed.match(/\*\*/g) || []).length) % 2 === 1) closed += '**';
        if (((closed.match(/`/g) || []).length) % 2 === 1) closed += '`';
        return closed;
    });

    if (insideFence) lines.push('```');
    return lines.join('\n');
}

// 上屏是否还没结束：流没结束，或者字还没放完。
// 快照（getSnapshot）长什么样只有本模块知道，“还在不在打字”的判断也放在这里，调用方不要再自己读字段
export function isRevealPending(snapshot) {
    return Boolean(snapshot) && snapshot.targetLength > 0 && !snapshot.finished;
}

/**
 * 逐字上屏的控制器：调用方只需要 push（流式分片）和 finish（流结束），它负责按节奏调用 onReveal。
 * onReveal 收到的 done 表示“流已经结束，并且字已经全部显示完”，整个回复只会通知一次。
 * 定时器和时钟可注入，方便测试。
 */
export function createRevealController({
    onReveal,
    charsPerSecond = DEFAULT_CHARS_PER_SECOND,
    tickMs = TICK_MS,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    now = Date.now
} = {}) {
    let targetText = '';
    let progress = 0;
    let timer = null;
    let lastTickAt = 0;
    let ended = false;
    let doneEmitted = false;
    let finalRate = null;

    const isCaughtUp = () => Math.floor(progress) >= targetText.length;
    const isDone = () => ended && isCaughtUp();
    const emit = () => onReveal?.(targetText.slice(0, Math.floor(progress)), {
        done: isDone(),
        totalLength: targetText.length
    });

    const stopTimer = () => {
        if (timer === null) return;
        clearTimer(timer);
        timer = null;
    };

    const ensureTicking = () => {
        if (timer !== null || isCaughtUp()) return;

        lastTickAt = now();
        timer = setTimer(tick, tickMs);
    };

    function tick() {
        timer = null;
        const current = now();
        progress = advanceReveal({
            progress,
            targetLength: targetText.length,
            elapsedMs: current - lastTickAt,
            charsPerSecond,
            rate: finalRate
        });
        lastTickAt = current;
        emit();

        // 追上流就停表省电；之后再来新内容会重新走表
        if (!isCaughtUp()) {
            timer = setTimer(tick, tickMs);
            return;
        }

        if (isDone()) doneEmitted = true;
    }

    return {
        push(text) {
            targetText = String(text ?? '');
            ended = false;
            doneEmitted = false;
            finalRate = null;
            ensureTicking();
        },
        finish(text = targetText) {
            targetText = String(text ?? '');
            ended = true;
            // 剩下的字要在 MAX_LAG_MS 内放完：速度按此刻的欠账定下来，之后不再变化
            const remaining = targetText.length - progress;
            finalRate = remaining > 0 ? revealRate(remaining, charsPerSecond) : null;

            if (isCaughtUp()) {
                if (!doneEmitted) {
                    doneEmitted = true;
                    emit();
                }
            } else {
                ensureTicking();
            }
        },
        skip() {
            stopTimer();
            progress = targetText.length;
            if (isDone()) doneEmitted = true;
            emit();
        },
        reset() {
            stopTimer();
            targetText = '';
            progress = 0;
            ended = false;
            doneEmitted = false;
            finalRate = null;
        },
        getSnapshot() {
            return { targetLength: targetText.length, shownLength: Math.floor(progress), finished: isDone() };
        }
    };
}
