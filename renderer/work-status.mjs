import { companion } from './companion.mjs';
// AI 干活状态联动在渲染层的落地。主进程每收到一次上报，就送来两样东西：
//   work-status        最新的干活状态（每次上报之后都会送一次）
//   work-announcement  一件值得让蓝宝开口的事（开工、等人确认、干完、出错）
// 这个文件把它们接到界面上，一共做三件事：
//   1. 把状态画到蓝宝头顶的工作牌上
//   2. 在合适的时候替别的工具说一句话，并配一个小动作；不方便说的时候先攒着，稍后再补
//   3. 你轻点蓝宝时，如果有活在进行，这次轻点改为汇报进度
// 文案和取舍规则都在 work-lines.mjs（纯函数，可以直接测试），这个文件只负责接到界面上。
//
// 仅在用户点击时请求跳转。主进程从当前快照查找会话，不执行工具指令。

import { isTyping } from './chat-actions.mjs';
import { playSound } from './sounds.mjs';
import {
    bubble,
    input,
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
    completionSoundScope,
    completionStripTtl,
    nextBadgeRefresh,
    isCurrentWait,
    waitingSoundScope,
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
const pendingCompletions = new Map();
const seenCompletions = new Set();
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
let taskLayout = '';
// 点过 ×「暂时收起」之后，记下当时有哪些活；有新任务或新确认时重新显示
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

// 列表溢出时允许上下拖动，同时保留原生滚轮和触控板滚动。
function bindTaskScroll(list) {
    let press;
    list.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || list.scrollHeight <= list.clientHeight) return;
        if (event.clientX >= list.getBoundingClientRect().left + list.clientWidth) return;
        press = { id:event.pointerId, y:event.clientY, top:list.scrollTop, dragging:false };
        event.stopPropagation();
    });
    window.addEventListener('pointermove', event => {
        if (!press || event.pointerId !== press.id) return;
        if (!(event.buttons & 1)) return finish();
        const dy = event.clientY - press.y;
        if (!press.dragging) {
            if (Math.abs(dy) < 5) return;
            press.dragging = true;
            list.classList.add('is-scrolling');
            if (list.hasPointerCapture?.(press.id) === false) list.setPointerCapture(press.id);
        }
        list.scrollTop = press.top - dy;
        event.preventDefault();
    }, true);
    function finish(event) {
        if (!press || (event?.pointerId != null && event.pointerId !== press.id)) return;
        press = null;
        list.classList.remove('is-scrolling');
    }
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', finish, true);
    window.addEventListener('blur', finish);
    list.addEventListener('lostpointercapture', finish);
}

export function initWorkDisplayButton() {
    syncWorkDisplayButton();
    if (workBadgeList) bindTaskScroll(workBadgeList);
    if (workBadge) {
        workBadge.title = '打开 AI 工作日报';
        workBadge.addEventListener('contextmenu', event => {
            event.preventDefault();
            if (event.target.closest('button, .work-badge-list')) return;
            const lead = leadWorkJob(latest) || latestWorkResult(latest);
            if (lead && !workBadge.classList.contains('is-multi')) {
                window.electronAPI.invoke('work-desk','menu',{key:lead.key, startedAt:lead.startedAt});
            }
        });
        workBadge.addEventListener('click', event => {
            if (event.target.closest('#work-badge-close, .work-badge-list')) return;
            const lead = leadWorkJob(latest) || latestWorkResult(latest);
            if (lead && !workBadge.classList.contains('is-multi') && event.target.closest('.work-badge-detail')) {
                window.electronAPI.invoke('work-desk','jump',{key:lead.key, startedAt:lead.startedAt});
            } else window.electronAPI.invoke('work-desk', 'open');
        });
    }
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

function clearWorkQueue() {
    pending.clear();
    pendingCompletions.clear();
}

// 每次只说一句。不同工具的完成提示分别排队，以免把一个工具的结果报给另一个。
function flushWorkAnnouncements(now = Date.now()) {
    clearRetryTimer();
    if (!workDisplayEnabled) return false;

    // 还没收到过状态（比如页面刚重新加载）：等主进程把当前状态送过来再说。
    // 没有攒着的事时不要重试，否则这里会一直空转
    if (!latest) {
        if (pending.size > 0) retryLater();
        return false;
    }

    for (const [key, job] of pendingCompletions) {
        if (!isCurrentCompletion(latest, job)) pendingCompletions.delete(key);
    }
    const completion = pendingCompletions.values().next().value;
    if (!completion) pending.delete('done');
    const pick = nextWorkAnnouncement(pending, latest, { returned: justReturned, completion });
    if (!pick) {
        // 攒下的播报已经对不上任何一件活（比如那一轮被手动打断、或者早就结束了）：全部作废
        clearWorkQueue();
        justReturned = false;
        return false;
    }

    if (!canSpeak(now)) {
        retryLater();
        return false;
    }

    pick.drop.forEach((kind) => pending.delete(kind));
    if (pick.kind === 'back') justReturned = false;

    const spokenCompletion = pick.drop.includes('done') ? completion : null;
    if (spokenCompletion) {
        pendingCompletions.delete(spokenCompletion.key);
        if (pendingCompletions.size) pending.add('done');
    }
    const context = spokenCompletion ? { jobs: [spokenCompletion] } : latest;
    const line = buildWorkLine(getActiveForm(), pick.kind, context, { now, workPersona: state.settings.workPersona, roleLines:state.settings.roleLines });
    if (line) {
        lastBubble = {
            at: now, kind: pick.kind,
            completion: spokenCompletion,
            waiting: pick.drop.includes('waiting') ? leadWorkJob(latest) : null
        };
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

function completionCount(tasks) {
    return tasks.filter(task => task.state === 'done').length + '/' + tasks.length + ' 已完成';
}

function taskText(container, className, content) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = content;
    container.appendChild(el);
    return el;
}

function appendAgentTasks(group, standalone) {
    const section = document.createElement('div');
    section.className = 'agent-task-list';
    section.setAttribute('role', 'group');
    section.setAttribute('aria-label', group.source + '，' + completionCount(group.tasks));
    if (!standalone) {
        const heading = document.createElement('div');
        heading.className = 'agent-task-heading';
        appendSourceMark(heading, group.platformLogo, group.platformIcon);
        taskText(heading, 'agent-task-source', group.source);
        taskText(heading, 'agent-task-count', completionCount(group.tasks));
        section.appendChild(heading);
    }
    for (const item of group.tasks) {
        const row = document.createElement('div');
        row.className = 'agent-task';
        row.dataset.state = item.state;
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.title = group.source === 'Codex' ? '打开对应会话，右键查看更多操作' : '复制任务信息或静音本轮';
        row.oncontextmenu = event => {
            event.preventDefault();
            event.stopPropagation();
            const job = latest.jobs.find(j => j.key === item.key);
            if (job) window.electronAPI.invoke('work-desk','menu',{key:item.key, startedAt:job.startedAt});
        };
        row.onclick = () => {
            const job = latest.jobs.find(j => j.key === item.key);
            return window.electronAPI.invoke('work-desk', 'jump', {key:item.key, startedAt:job?.startedAt});
        };
        row.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); }
        };
        row.classList.toggle('is-urgent', item.urgent);
        row.classList.toggle('is-stale', item.stale);
        const name = item.number ? item.number + ' · ' + item.name : item.name;
        const status = item.stale ? '暂无进度' : item.status;
        row.setAttribute('aria-label', name + '，' + status);
        taskText(row, 'agent-task-mark', '').setAttribute('aria-hidden', 'true');
        taskText(row, 'agent-task-name', name);
        taskText(row, 'agent-task-time', item.elapsed);
        taskText(row, 'agent-task-state', status);
        section.appendChild(row);
    }
    workBadgeList.appendChild(section);
}

// 把最新的状态画到工作牌上。没有活可显示时收起工作牌
function renderWorkBadge(now = Date.now()) {
    if (!workDisplayEnabled || snoozedKeys) {
        hideWorkBadge();
        return;
    }

    const model = latest ? workBadgeModel(latest, now) : null;
    if (!model) {
        hideWorkBadge();
        return;
    }

    // 倒计时与耗时标签分开，保证没有新事件时也按每行的完成时间收起。
    clearTimeout(badgeTimer);
    const delay = nextBadgeRefresh(latest, now);
    badgeTimer = delay === null ? null : setTimeout(() => renderWorkBadge(), delay + BADGE_TTL_SLACK_MS);
    if (workBadgeTtl(latest, now) === null && model.elapsed) ensureElapsedTimer();
    else stopElapsedTimer();

    const listItems = workBadgeJobList(latest, now);
    const lead = leadWorkJob(latest);
    if (lead?.state === 'working' && now - lead.updatedAt >= QUIET_WARN_MS) {
        model.status = '暂无新进度';
    }
    // 多项任务按平台分组，单个平台直接在顶部显示完成计数。
    const isMulti = listItems.length > 0;
    const tasks = listItems.length === 1 ? listItems[0].tasks : null;
    if (tasks) {
        model.status = listItems[0].source;
        model.elapsed = completionCount(tasks);
    } else if (isMulti) {
        const all = listItems.flatMap(group => group.tasks);
        const waiting = all.filter(task => task.waiting).length;
        model.status = all.length + ' 项任务';
        model.elapsed = waiting ? waiting + ' 项待确认' : completionCount(all);
    }
    const listSig = JSON.stringify(listItems.map(item => [item.source, item.tasks]));
    // 顶部那排平台图标 + 状态灯
    const agents = workBadgeAgents(latest, now);
    if (tasks && !agents.length) agents.push({ ...listItems[0], logo: listItems[0].platformLogo, lamp: 'off' });
    const agentSig = agents.map((agent) => `${agent.source}|${agent.logo || ''}|${agent.icon || ''}|${agent.lamp}|${agent.overflow || ''}`).join('\u0003');
    const recentlyDone = completionStripTtl(latest, now) > 0;
    const signature = [model.state, recentlyDone, model.icon, model.title, model.status, model.elapsed, model.detail, isMulti, listSig, agentSig].join('\u0001');
    if (signature === badgeSignature) return;
    badgeSignature = signature;

    // 上报上来的文字一律按原文显示，不当成 HTML 解析
    workBadge.dataset.state = model.state;
    workBadge.classList.toggle('has-recent-completion', recentlyDone);
    workBadge.classList.toggle('has-agent-tasks', Boolean(tasks));
    workBadge.classList.toggle('has-task-groups', isMulti);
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
    workBadgeDetail.title = (lead || latestWorkResult(latest))?.source === 'Codex' ? '打开对应会话，右键查看更多操作' : '复制任务信息或静音本轮';
    workBadgeDetail.textContent = isMulti ? '' : model.detail;
    workBadgeDetail.hidden = isMulti || !model.detail;
    if (workBadgeList) {
        // 计时刷新只换时间，保留滚动位置、键盘焦点和按下中的按钮。
        const layout = JSON.stringify(listItems.map(group => [group.source,
            group.tasks.map(t => [t.key, t.name, t.number, t.state, t.urgent, t.stale])]));
        if (taskLayout === layout) {
            const items = listItems.flatMap(group => group.tasks);
            workBadgeList.querySelectorAll('.agent-task-time').forEach((el, index) => {
                el.textContent = items[index].elapsed;
            });
        } else {
            const scroll = workBadgeList.scrollTop;
            workBadgeList.replaceChildren();
            listItems.forEach(group => appendAgentTasks(group, Boolean(tasks)));
            workBadgeList.scrollTop = scroll;
            taskLayout = layout;
        }
    }
    workBadge.hidden = false;
    const scrollable = workBadgeList && workBadgeList.scrollHeight > workBadgeList.clientHeight;
    workBadge.classList.toggle('can-scroll', Boolean(scrollable));
    if (workBadgeElapsed) workBadgeElapsed.title = scrollable ? '上下拖动或滚动查看任务' : '';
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
    companion.status(snapshot);
    const previous = latest;
    latest = snapshot && typeof snapshot === 'object' ? snapshot : null;
    if (seenCompletions.size) {
        const present = new Set((latest?.jobs || []).filter(job => job.state === 'done').map(completionSoundScope));
        for (const id of seenCompletions) if (!present.has(id)) seenCompletions.delete(id);
    }
    if (snoozedKeys && shouldShowSnoozedBadge(snoozedKeys, latest, previous)) clearSnooze();
    if ((lastBubble.completion && !isCurrentCompletion(latest, lastBubble.completion))
        || (lastBubble.waiting && !isCurrentWait(latest, lastBubble.waiting))) {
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
    if (kind === 'waiting' && !isCurrentWait(latest, announcement.job)) return;

    if (kind === 'done') {
        if (!isCurrentCompletion(latest, announcement.job)) return;
        const id = completionSoundScope(announcement.job);
        if (seenCompletions.has(id)) return;
        seenCompletions.add(id);
        if (!announcement.job.partialDone) pendingCompletions.set(announcement.job.key, announcement.job);
    }

    if (!isAwayOrDisturbed() && !state.standby && !state.settings.temporaryChat) companion.observe(announcement);
    if (state.presence === 'active') {
        // 每次完成和确认都单独防抖。
        const scope = kind === 'start' ? (announcement.job?.key || '')
            : kind === 'done' ? completionSoundScope(announcement.job)
            : kind === 'waiting' ? waitingSoundScope(announcement) : '';
        playSound(WORK_SOUND_KINDS[kind] || '', Date.now(), scope);
    }
    // 还有其他会话在工作时只提示局部进度，不说「Codex 干完了」。
    if (kind === 'done' && announcement.job.partialDone) return;
    // 已显示的同一条确认无需再排队。新请求会在 applyWorkStatus 中撤掉旧气泡。
    if (kind === 'waiting' && state.bubbleSource === 'work'
        && lastBubble.waiting?.key === announcement.job.key) return;
    pending.add(kind);
    flushWorkAnnouncements();
    // 开工、等人、干完、出错都提示一下（尤其"干完"这一刻，状态快照里已经没活跃任务了）
    pulseWorkBadge();
}

// 你回到电脑前了。不在的时候攒下了要播报的事，就先用“你不在的时候……”补报一句
export function takeWorkRecap() {
    if (!workDisplayEnabled || snoozedKeys || state.standby || state.settings.doNotDisturb) return false;
    return true;
}
export function consumeRecap() {
    clearWorkQueue();
    justReturned = false;
}

export function notePresenceForWork(presence) {
    if (presence !== 'active' || pending.size === 0) return;

    justReturned = true;
    flushWorkAnnouncements();
}

// 轻点蓝宝时汇报进度；关闭展示或没有活时返回空字符串，由调用方照常说撒娇的话
export function workTapLine(now = Date.now()) {
    if (!workDisplayEnabled || !latest || !workBadgeModel(latest, now)) return '';
    const lead = leadWorkJob(latest);
    const completion = !lead ? latestWorkResult(latest) : null;
    lastBubble = {
        at: now, kind: 'tap',
        completion: completion?.state === 'done' ? completion : null,
        waiting: lead?.state === 'waiting' ? lead : null
    };
    return buildWorkLine(getActiveForm(), 'tap', latest, { now, workPersona: state.settings.workPersona });
}

function announceCurrentWork(now = Date.now()) {
    if (state.isSleeping || state.isThinking || isTyping() ||
        (['chat','care'].includes(state.bubbleSource) && isBubbleBusy(now))) return;

    const hasVisibleWork = Boolean(latest && workBadgeModel(latest, now));
    const kind = hasVisibleWork ? 'tap' : 'idle';
    const line = hasVisibleWork ? workTapLine(now) : buildWorkLine(getActiveForm(), kind, latest, { now, workPersona: state.settings.workPersona });
    if (line) {
        clearWorkQueue();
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
        clearWorkQueue();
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
// × 只是「暂时收起」：出现新任务或新确认时自动恢复。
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
    clearWorkQueue();
    clearRetryTimer();
    hideWorkBadge();

    // 第一次收起时解释一句，免得以为被永久关掉了
    if (!snoozeHintShown && !isBubbleBusy(Date.now()) && !state.isThinking && !isTyping()) {
        snoozeHintShown = true;
        showBubble(state.settings.workPersona === 'aimir' ? '便条收好了。有新动静我叫你。' : '先收起来，有新任务再叫你喵。', 2600);
    }
}

// 有新任务了：清掉收起状态
function clearSnooze() {
    snoozedKeys = null;
}

// 侧栏按钮右键：切换显示/隐藏；切到显示时立刻展示并播报
export function toggleWorkDisplay(now = Date.now()) {
    const enabled = setWorkDisplayEnabled(!workDisplayEnabled, now);
    if (enabled) announceCurrentWork(now);
    return enabled;
}
