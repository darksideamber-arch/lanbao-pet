// AI 干活状态联动在渲染层的落地。主进程每收到一次上报，就送来两样东西：
//   work-status        最新的干活状态（每次上报之后都会送一次）
//   work-announcement  一件值得让蓝宝开口的事（开工、等人确认、干完、出错）
// 这个文件把它们接到界面上，一共做三件事：
//   1. 把状态画到蓝宝头顶的工作牌上
//   2. 在合适的时候替别的工具说一句话，并配一个小动作；不方便说的时候先攒着，稍后再补
//   3. 你轻点蓝宝时，如果有活在进行，这次轻点改为汇报进度
// 文案和取舍规则都在 work-lines.mjs（纯函数，可以直接测试），这个文件只负责接到界面上。
//
// 蓝宝只收不发：这里不会反过来调用任何工具，上报上来的任务内容只在屏幕上给人看，不会进入对话。

import { isTyping } from './chat-actions.mjs';
import { playSound } from './sounds.mjs';
import {
    bubble,
    input,
    ipcRenderer,
    workBadge,
    workBadgeAgentsEl,
    workBadgeDetail,
    workBadgeElapsed,
    workBadgeIcon,
    workBadgeList,
    workBadgePulse,
    workBadgeSource,
    workBadgeStatus,
    workButton
} from './dom.mjs';
import { playMotion } from './motion.mjs';
import { getActiveForm, state } from './state.mjs';
import { hideBubbleNow, showBubble, syncWindowHeight } from './ui.mjs';
import {
    WORK_BUBBLE_MS,
    QUIET_WARN_MS,
    WORK_KINDS,
    buildWorkLine,
    canAnnounceWork,
    leadWorkJob,
    isCurrentCompletion,
    latestWorkResult,
    nextWorkAnnouncement,
    workBadgeAgents,
    workBadgeJobList,
    workBadgeModel,
    shouldShowSnoozedBadge,
    workBadgeTtl
} from './work-lines.mjs';
import { workMotionName } from './idle-motion.mjs';

// 气泡里别的话说了多久之内不被干活播报打断
const BUBBLE_GRACE_MS = 6000;
// 现在不方便开口时，每隔这么久再看一次。人不在电脑前或开了勿扰时，这些状态一停就是好一阵，不用盯得那么紧
const RETRY_MS = 1000;
const RETRY_WHEN_AWAY_MS = 5000;
// 工作牌到点收起时多等的一点点余量
const BADGE_TTL_SLACK_MS = 50;
// 有进行中的活时，每隔这么久刷新一次工作牌上的耗时标签
const ELAPSED_REFRESH_MS = 1000;

// 主进程送来的最新状态
let latest = null;
// 攒下来还没说的播报（种类见 work-lines.mjs 的 WORK_KINDS）
const pending = new Set();
let pendingCompletion = null;
// 你刚回到电脑前：下一句先用“你不在的时候……”的说法
let justReturned = false;
let retryTimer = null;
let badgeTimer = null;
let elapsedTimer = null;
let elapsedTimerInterval = 0;
// 上一句干活播报是什么时候、说了哪一种（它有自己的停留时间，说完了才轮到下一句）
let lastBubble = { at: 0, kind: '' };
// 工作牌上一次画的内容。没变就不重画，也不重新量窗口高度
let badgeSignature = '';
// 点过 ×「暂时收起」之后，记下当时有哪些活；出现新任务才重新露头
let snoozedKeys = null;
let snoozeHintShown = false;
// 侧栏按钮控制是否显示工作牌和干活播报（持久化到本地，默认开启）
const WORK_DISPLAY_STORAGE_KEY = 'lanbao_work_display';
let workDisplayEnabled = localStorage.getItem(WORK_DISPLAY_STORAGE_KEY) !== 'false';

function syncWorkDisplayButton() {
    if (!workButton) return;

    workButton.classList.toggle('is-off', !workDisplayEnabled);
    workButton.setAttribute('aria-pressed', String(workDisplayEnabled));
    workButton.title = workDisplayEnabled
        ? 'AI 干活状态：点击播报进度，右键隐藏'
        : 'AI 干活状态：已隐藏（点击显示并播报）';
}

export function initWorkDisplayButton() {
    syncWorkDisplayButton();
}

function isAwayOrDisturbed() {
    return state.presence !== 'active' || state.settings.doNotDisturb;
}

// 气泡里还显示着不该被打断的话
function isBubbleBusy(now) {
    if (bubble.style.display === 'none') return false;
    if (bubble.dataset.locked === 'true') return true;

    const age = now - state.bubbleShownAt;
    if (['care', 'chat', 'reminder'].includes(state.bubbleSource)) return true;
    // 上一句干活播报还没到它自己的停留时间
    if (lastBubble.kind && now - lastBubble.at < WORK_BUBBLE_MS[lastBubble.kind]) return true;
    return age < BUBBLE_GRACE_MS;
}

function canSpeak(now) {
    if (state.standby || snoozedKeys || state.checkingCare) return false;
    return canAnnounceWork({
        presence: state.presence,
        doNotDisturb: state.settings.doNotDisturb,
        isSleeping: state.isSleeping,
        isThinking: state.isThinking,
        isTyping: isTyping(),
        isEating: state.isEating,
        isTransforming: state.isTransforming,
        isDragging: state.isDragging,
        isInputFocused: document.activeElement === input,
        bubbleBusy: isBubbleBusy(now)
    });
}

function clearRetryTimer() {
    clearTimeout(retryTimer);
    retryTimer = null;
}

// 现在说不了，过一会儿再看
function retryLater() {
    clearRetryTimer();
    retryTimer = setTimeout(flushWorkAnnouncements, isAwayOrDisturbed() ? RETRY_WHEN_AWAY_MS : RETRY_MS);
}

// 把攒下的播报挑一句说出来；现在不方便说就先等着。返回这次有没有开口
function flushWorkAnnouncements(now = Date.now()) {
    clearRetryTimer();
    if (!workDisplayEnabled) return false;

    // 还没收到过状态（比如页面刚重新加载）：等主进程把当前状态送过来再说。
    // 没有攒着的事时不要重试，否则这里会一直空转
    if (!latest) {
        if (pending.size > 0) retryLater();
        return false;
    }

    if (pending.has('done') && !isCurrentCompletion(latest, pendingCompletion)) {
        pending.delete('done');
        pendingCompletion = null;
    }
    const pick = nextWorkAnnouncement(pending, latest, { returned: justReturned });
    if (!pick) {
        // 攒下的播报已经对不上任何一件活（比如那一轮被手动打断、或者早就结束了）：全部作废
        pending.clear();
        justReturned = false;
        return false;
    }

    if (!canSpeak(now)) {
        retryLater();
        return false;
    }

    pick.drop.forEach((kind) => pending.delete(kind));
    if (pick.kind === 'back') justReturned = false;

    const line = buildWorkLine(getActiveForm(), pick.kind, latest, { now });
    if (line) {
        lastBubble = { at: now, kind: pick.kind, completion: pick.drop.includes('done') ? pendingCompletion : null };
        showBubble(line, WORK_BUBBLE_MS[pick.kind], { source: 'work' });
    }
    const motion = workMotionName(pick.kind);
    if (motion) playMotion(motion);

    if (pending.size > 0) retryLater();
    return true;
}

function stopElapsedTimer() {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
    elapsedTimerInterval = 0;
}

// 还在显示"秒"的活才需要每秒刷新；都超过 5 分钟后改用 15 秒
function needsSecondTicks(now = Date.now()) {
    const jobs = Array.isArray(latest?.jobs) ? latest.jobs : [];
    return jobs.some((job) => (job.state === 'working' || job.state === 'waiting')
        && Number.isFinite(job.startedAt)
        && (now - job.startedAt) < 5 * 60 * 1000);
}

function ensureElapsedTimer() {
    const interval = needsSecondTicks() ? ELAPSED_REFRESH_MS : 15000;
    if (elapsedTimer !== null && elapsedTimerInterval === interval) return;

    stopElapsedTimer();
    elapsedTimerInterval = interval;
    elapsedTimer = setInterval(() => renderWorkBadge(), interval);
}

function hideWorkBadge() {
    clearTimeout(badgeTimer);
    badgeTimer = null;
    stopElapsedTimer();

    if (workBadge.hidden) return;
    workBadge.hidden = true;
    badgeSignature = '';
    syncWindowHeight();
}

// 平台那枚小图标：有真实 logo 就用图片，没有就退回字形
function appendSourceMark(container, logo, fallback) {
    if (logo) {
        const img = document.createElement('img');
        img.className = 'work-badge-agent-logo';
        img.src = logo;
        img.alt = '';
        container.appendChild(img);
        return;
    }
    if (fallback) {
        const glyph = document.createElement('span');
        glyph.textContent = fallback;
        container.appendChild(glyph);
    }
}

// 把最新的状态画到工作牌上。没有活可显示时收起工作牌
function renderWorkBadge(now = Date.now()) {
    if (!workDisplayEnabled) {
        hideWorkBadge();
        return;
    }

    // 暂时收起中：原来那批活还没变化就不露头，出现新任务才重新显示
    if (snoozedKeys) {
        if (!shouldShowSnoozedBadge(snoozedKeys, latest)) {
            hideWorkBadge();
            return;
        }
        clearSnooze();
    }

    const model = latest ? workBadgeModel(latest, now) : null;
    if (!model) {
        hideWorkBadge();
        return;
    }

    // 结果只显示一小会儿：到点收起；进行中的活定时刷新耗时
    clearTimeout(badgeTimer);
    badgeTimer = null;
    const ttl = workBadgeTtl(latest, now);
    if (ttl !== null) {
        stopElapsedTimer();
        badgeTimer = setTimeout(() => renderWorkBadge(), ttl + BADGE_TTL_SLACK_MS);
    } else if (model.elapsed) {
        ensureElapsedTimer();
    } else {
        stopElapsedTimer();
    }

    const listItems = workBadgeJobList(latest, now);
    const lead = leadWorkJob(latest);
    if (lead?.state === 'working' && now - lead.updatedAt >= QUIET_WARN_MS) {
        model.status = '暂无新进度';
    }
    // 两个以上平台同时干活时，工作牌分栏显示：每个平台一栏
    const isMulti = listItems.length > 0;
    const listSig = listItems
        .map((item) => `${item.platformLogo}|${item.icon}|${item.source}|${item.status}|${item.elapsed}|${item.summary}`)
        .join('\u0002');
    // 顶部那排平台图标 + 状态灯
    const agents = workBadgeAgents(latest, now);
    const agentSig = agents.map((agent) => `${agent.source}|${agent.logo || ''}|${agent.icon || ''}|${agent.lamp}|${agent.overflow || ''}`).join('\u0003');
    const signature = [model.state, model.icon, model.title, model.status, model.elapsed, model.detail, isMulti, listSig, agentSig].join('\u0001');
    if (signature === badgeSignature) return;
    badgeSignature = signature;

    // 上报上来的文字一律按原文显示，不当成 HTML 解析
    workBadge.dataset.state = model.state;
    workBadge.classList.toggle('has-list', isMulti);
    workBadge.classList.toggle('is-multi', isMulti);
    workBadgeIcon.textContent = model.icon;
    workBadgeSource.textContent = model.title;
    workBadge.classList.toggle('has-agents', agents.length > 0);
    if (workBadgeAgentsEl) {
        workBadgeAgentsEl.innerHTML = '';
        agents.forEach((agent) => {
            const chip = document.createElement('span');
            chip.className = 'work-badge-agent';

            if (agent.overflow) {
                // 折叠芯片：+N，hover 才展开是哪些平台
                chip.classList.add('is-overflow');
                chip.title = `另外 ${agent.overflow} 个平台：${agent.hiddenNames.join('、')}`;

                const count = document.createElement('span');
                count.className = 'work-badge-agent-more';
                count.textContent = `+${agent.overflow}`;
                chip.appendChild(count);

                const lamp = document.createElement('span');
                lamp.className = 'work-badge-lamp';
                lamp.dataset.lamp = agent.lamp;
                chip.appendChild(lamp);
            } else {
                chip.title = `${agent.source}：${{ on: '正在工作', alert: '停下来了，需要你看一眼', off: '没在干活' }[agent.lamp]}`;
                appendSourceMark(chip, agent.logo, agent.icon);

                const lamp = document.createElement('span');
                lamp.className = 'work-badge-lamp';
                lamp.dataset.lamp = agent.lamp;
                chip.appendChild(lamp);
            }

            workBadgeAgentsEl.appendChild(chip);
        });
    }
    workBadgeStatus.textContent = model.status;
    if (workBadgeElapsed) {
        workBadgeElapsed.textContent = model.elapsed;
        workBadgeElapsed.hidden = !model.elapsed;
    }
    // 分栏时每栏自带详情，顶部那条就不用再重复主任务的说法了
    workBadgeDetail.textContent = isMulti ? '' : model.detail;
    workBadgeDetail.hidden = isMulti || !model.detail;
    if (workBadgeList) {
        workBadgeList.innerHTML = '';
        listItems.forEach((item) => {
            const row = document.createElement('div');
            row.className = 'work-badge-list-row';
            row.dataset.state = item.state;
            if (item.stale) row.classList.add('is-stale');

            const left = document.createElement('span');
            left.className = 'work-badge-list-left';
            appendSourceMark(left, item.platformLogo, item.platformIcon || item.icon);
            // 状态已经由灯的颜色的和行首色表达，这里只写平台名，避免「平台 · 干活中」重复
            left.appendChild(document.createTextNode(item.source));
            row.appendChild(left);

            // 等人确认的行：给它一个明确的「去确认 ›」出口，点一下就切到那个工具
            if (item.waiting) {
                row.classList.add('is-actionable');
                row.classList.toggle('is-urgent', Boolean(item.urgent));
                row.tabIndex = 0;
                row.setAttribute('role', 'button');
                row.title = `切到 ${item.source} 去确认`;

                const hint = document.createElement('span');
                hint.className = 'work-badge-list-hint';
                hint.textContent = '去确认 ›';
                row.appendChild(hint);

                const jump = (event) => {
                    event.stopPropagation();
                    ipcRenderer?.send('focus-work-tool', { source: item.source, state: item.state });
                };
                row.addEventListener('click', jump);
                row.addEventListener('keydown', (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    jump(event);
                });
            }

            if (item.elapsed) {
                const right = document.createElement('span');
                right.className = 'work-badge-list-elapsed';
                // 很久没动静：耗时用警告色，一眼看出可能是卡住了
                if (item.stale) right.classList.add('is-stale');
                right.textContent = item.elapsed;
                row.appendChild(right);
            }

            // 第二行：这件事到底在做什么（没有任务名时退回状态词）
            const summary = document.createElement('span');
            summary.className = 'work-badge-list-summary';
            summary.textContent = item.summary || item.status || '';
            if (summary.textContent) {
                row.appendChild(summary);
            }
            workBadgeList.appendChild(row);
        });
    }
    workBadge.hidden = false;
    syncWindowHeight();
}

// 每收到一次上报，让牌底的细线跑一遍：有活的时候能看出"刚刚有动静"
function pulseWorkBadge() {
    if (!workBadgePulse) return;

    const jobs = Array.isArray(latest?.jobs) ? latest.jobs : [];
    const busy = jobs.some((job) => job.state === 'working' || job.state === 'waiting');
    // 没有任何活，并且也不是刚结束的结果：不跑
    const justFinished = jobs.some((job) => job.state === 'done' || job.state === 'error');
    if (!busy && !justFinished) {
        workBadgePulse.classList.remove('is-pulsing');
        return;
    }

    workBadgePulse.classList.remove('is-pulsing');
    void workBadgePulse.offsetWidth; // 强制回流，动画才能重头放
    workBadgePulse.classList.add('is-pulsing');
}

// 主进程送来最新的干活状态
export function applyWorkStatus(snapshot) {
    latest = snapshot && typeof snapshot === 'object' ? snapshot : null;
    if (lastBubble.completion && !isCurrentCompletion(latest, lastBubble.completion)) {
        if (state.bubbleSource === 'work') hideBubbleNow();
        lastBubble = { at: 0, kind: '' };
    }
    renderWorkBadge();
    pulseWorkBadge();
    // 状态变了，攒着的播报可能现在说得上了（比如那件活已经结束，不用再等它）
    flushWorkAnnouncements();
}

// 播报种类 → 提示音类别；「久跑提醒」（long）不响
const WORK_SOUND_KINDS = Object.freeze({
    start: 'start',
    waiting: 'confirm',
    done: 'done',
    error: 'error'
});

// 主进程送来一件值得开口的事；现在不方便说就先攒着。
// 提示音不跟「什么时候能开口」一起排队：一收到就响（勿扰 / 睡觉由 playSound 自己把关）。
// 否则在打字、气泡没收起这些情况下，声音会被推迟好几秒，跟进度对不上。
export function applyWorkAnnouncement(announcement) {
    const kind = announcement && typeof announcement === 'object' ? announcement.kind : null;
    if (!WORK_KINDS.includes(kind) || snoozedKeys || !workDisplayEnabled) return;

    if (kind === 'done') {
        if (!isCurrentCompletion(latest, announcement.job)) return;
        pendingCompletion = announcement.job;
    }

    if (state.presence === 'active') {
        // 「开工」音效按 job 分别防抖：两个 AI 同时开工，各自的开工音都能响
        const scope = kind === 'start' ? (announcement.job?.key || '') : '';
        playSound(WORK_SOUND_KINDS[kind] || '', Date.now(), scope);
    }
    pending.add(kind);
    flushWorkAnnouncements();
    // 开工、等人、干完、出错都提示一下（尤其"干完"这一刻，状态快照里已经没活跃任务了）
    pulseWorkBadge();
}

// 你回到电脑前了。不在的时候攒下了要播报的事，就先用“你不在的时候……”补报一句
export function notePresenceForWork(presence) {
    if (presence !== 'active' || pending.size === 0) return;

    justReturned = true;
    flushWorkAnnouncements();
}

// 轻点蓝宝时汇报进度；关闭展示或没有活时返回空字符串，由调用方照常说撒娇的话
export function workTapLine(now = Date.now()) {
    if (!workDisplayEnabled || !latest || !workBadgeModel(latest, now)) return '';
    const completion = !leadWorkJob(latest) ? latestWorkResult(latest) : null;
    lastBubble = { at: now, kind: 'tap', completion: completion?.state === 'done' ? completion : null };
    return buildWorkLine(getActiveForm(), 'tap', latest, { now });
}

function announceCurrentWork(now = Date.now()) {
    if (state.isSleeping || state.isThinking || isTyping() ||
        (['chat','care'].includes(state.bubbleSource) && isBubbleBusy(now))) return;

    const hasVisibleWork = Boolean(latest && workBadgeModel(latest, now));
    const kind = hasVisibleWork ? 'tap' : 'idle';
    const line = hasVisibleWork ? workTapLine(now) : buildWorkLine(getActiveForm(), kind, latest, { now });
    if (line) {
        pending.clear();
        justReturned = false;
        if (!hasVisibleWork) lastBubble = { at: now, kind };
        showBubble(line, WORK_BUBBLE_MS[kind], { source: 'work' });
    }
}

function setWorkDisplayEnabled(enabled, now = Date.now()) {
    workDisplayEnabled = Boolean(enabled);
    localStorage.setItem(WORK_DISPLAY_STORAGE_KEY, String(workDisplayEnabled));
    syncWorkDisplayButton();

    if (!workDisplayEnabled) {
        pending.clear();
        clearRetryTimer();
        hideWorkBadge();
        return false;
    }

    clearSnooze();

    renderWorkBadge(now);
    return true;
}

// 侧栏按钮左键：已隐藏时恢复显示并播报；已在显示时直接播报当前进度（不再需要点两下）
export function handleWorkButtonClick(now = Date.now()) {
    if (!Number.isFinite(now)) now = Date.now();
    setWorkDisplayEnabled(true, now);
    announceCurrentWork(now);
}

// 工作牌右上角 ×：直接隐藏工作牌与播报
// × 只是「暂时收起」：记住此刻的活，等出现新任务再自动出来。
// 永久关闭仍然走菜单 / 右键 📋（toggleWorkDisplay）。
export function hideWorkDisplay() {
    if (!latest) {
        hideWorkBadge();
        return;
    }

    const active = Array.isArray(latest.jobs)
        ? latest.jobs.filter((job) => job.state === 'working' || job.state === 'waiting')
        : [];
    snoozedKeys = new Set(active.map((job) => job.key));
    pending.clear();
    clearRetryTimer();
    hideWorkBadge();

    // 第一次收起时解释一句，免得以为被永久关掉了
    if (!snoozeHintShown && !isBubbleBusy(Date.now()) && !state.isThinking && !isTyping()) {
        snoozeHintShown = true;
        showBubble('先收起来，有新任务再叫你喵。', 2600);
    }
}

// 有新任务了：清掉收起状态
function clearSnooze() {
    snoozedKeys = null;
}

// 点击工作牌：尝试切回对应的 IDE / 终端窗口，同时播报当前进度
export function handleWorkBadgeClick(now = Date.now()) {
    const job = latest ? (leadWorkJob(latest) || latestWorkResult(latest)) : null;
    if (job) {
        ipcRenderer?.send('focus-work-tool', { source: job.source, state: job.state });
    }
    announceCurrentWork(now);
}

// 侧栏按钮右键：切换显示/隐藏；切到显示时立刻展示并播报
export function toggleWorkDisplay(now = Date.now()) {
    const enabled = setWorkDisplayEnabled(!workDisplayEnabled, now);
    if (enabled) announceCurrentWork(now);
    return enabled;
}
