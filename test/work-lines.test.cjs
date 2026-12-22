const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.resolve(__dirname, '..');

// work-lines.mjs 和 forms.mjs 都是不依赖 DOM 的纯模块，可以直接动态 import
const workLines = import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/work-lines.mjs')).href);
const forms = import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/forms.mjs')).href);

const T0 = 1700000000000;
const MINUTE = 60 * 1000;

// 造一件活，形状和主进程 work-status.js 的 snapshot 里的一样
function job(overrides = {}) {
    return {
        key: 'codex\u0000s1',
        source: 'Codex',
        id: 's1',
        state: 'working',
        task: '改登录页',
        detail: '',
        startedAt: T0,
        updatedAt: T0,
        finishedAt: null,
        durationMs: 0,
        ...overrides
    };
}

function snapshotWith(...jobs) {
    const active = jobs.filter((entry) => entry.state === 'working' || entry.state === 'waiting');
    return {
        state: active.length > 0 ? (active.some((entry) => entry.state === 'waiting') ? 'waiting' : 'working') : (jobs[0]?.state ?? 'idle'),
        activeCount: active.length,
        jobs,
        updatedAt: T0
    };
}

test('the work badge stays hidden until a job is running or has just finished', async () => {
    const { WORK_RESULT_SHOW_MS, workBadgeModel, workBadgeTtl } = await workLines;

    assert.equal(workBadgeModel(null), null, '还没收到过状态');
    assert.equal(workBadgeModel(snapshotWith()), null, '没有任何活');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'clear' }))), null, '认不出的状态不显示');
    assert.equal(workBadgeModel(undefined, T0), null);

    // 正在干活：图标、工具名、状态词，第二行说它在做哪件事
    assert.deepEqual(workBadgeModel(snapshotWith(job()), T0 + 500), {
        state: 'working',
        icon: '⏳',
        title: 'Codex',
        status: '干活中',
        elapsed: '刚刚',
        detail: '改登录页'
    });

    // 等人确认：第二行说它具体在等什么；没有补充说明时退回任务名
    const waiting = job({ state: 'waiting', detail: 'Bash：npm test' });
    assert.equal(workBadgeModel(snapshotWith(waiting), T0).status, '等你确认');
    assert.equal(workBadgeModel(snapshotWith(waiting), T0).icon, '🙋');
    assert.equal(workBadgeModel(snapshotWith(waiting), T0).detail, 'Bash：npm test');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'waiting' })), T0).detail, '改登录页');

    // 正在干活的活没有任务名时，显示它最近在调用的工具
    assert.equal(workBadgeModel(snapshotWith(job({ task: '', detail: 'Edit：src/app.js' })), T0).detail, 'Edit：src/app.js');

    // 干完了 / 出错了：说出的是哪件事、或者出了什么错；结束的活显示总用时
    const finished = job({ state: 'done', finishedAt: T0 + 20 * MINUTE, durationMs: 20 * MINUTE });
    assert.deepEqual(workBadgeModel(snapshotWith(finished), T0 + 20 * MINUTE + 1000), {
        state: 'done',
        icon: '✅',
        title: 'Codex',
        status: '干完了',
        elapsed: '用时 20m',
        detail: '改登录页'
    });
    const failed = job({ state: 'error', detail: '测试没过', finishedAt: T0 + MINUTE, durationMs: MINUTE });
    assert.equal(workBadgeModel(snapshotWith(failed), T0 + MINUTE).status, '出错了');
    assert.equal(workBadgeModel(snapshotWith(failed), T0 + MINUTE).icon, '⚠️');
    assert.equal(workBadgeModel(snapshotWith(failed), T0 + MINUTE).detail, '测试没过', '出错时优先说出错原因');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'error', finishedAt: T0 })), T0).detail, '改登录页', '没有出错原因时说任务名');
});

test('a finished job stays on the badge for one minute and then the badge goes away', async () => {
    const { WORK_RESULT_SHOW_MS, workBadgeModel, workBadgeTtl } = await workLines;

    assert.equal(WORK_RESULT_SHOW_MS, MINUTE);
    const finishedAt = T0 + MINUTE;
    const snapshot = snapshotWith(job({ state: 'done', finishedAt }));

    assert.equal(workBadgeTtl(snapshot, finishedAt), WORK_RESULT_SHOW_MS, '刚结束时还能完整显示一段');
    assert.equal(workBadgeTtl(snapshot, finishedAt + WORK_RESULT_SHOW_MS - 1), 1);
    assert.equal(workBadgeModel(snapshot, finishedAt + WORK_RESULT_SHOW_MS - 1)?.state, 'done');
    assert.equal(workBadgeTtl(snapshot, finishedAt + WORK_RESULT_SHOW_MS), 0);
    assert.equal(workBadgeModel(snapshot, finishedAt + WORK_RESULT_SHOW_MS), null, '到点就收起');
    assert.equal(workBadgeModel(snapshot, finishedAt + WORK_RESULT_SHOW_MS + 1), null);
    assert.equal(workBadgeTtl(snapshotWith(), T0), null, '没有可收起的东西');
    assert.equal(workBadgeTtl(snapshotWith(job()), T0), null, '还有活在干时一直显示');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'done' })), T0), null, '不知道什么时候结束的活不显示');
});

test('several tools at once are named together, and the one waiting for you leads', async () => {
    const { describeTools, workBadgeModel } = await workLines;

    assert.equal(describeTools([]), 'AI');
    assert.equal(describeTools(['Codex']), 'Codex');
    assert.equal(describeTools(['Codex', 'WorkBuddy']), 'Codex 和 WorkBuddy');
    assert.equal(describeTools(['Codex', 'WorkBuddy', 'Claude Code']), 'Codex 等 3 个工具');
    assert.equal(describeTools(['Codex', 'Codex', 'Codex']), 'Codex', '同一个工具的几件活只算一次');
    assert.equal(describeTools([null, undefined, '']), 'AI');
    assert.equal(describeTools('Codex'), 'AI', '不是数组时按没有工具处理');

    const codex = job();
    const buddy = job({ key: 'workbuddy\u0000s2', source: 'WorkBuddy', id: 's2', updatedAt: T0 + 1000 });
    const both = snapshotWith(codex, buddy);
    assert.equal(workBadgeModel(both, T0).title, 'Codex 和 WorkBuddy');
    assert.equal(workBadgeModel(both, T0).state, 'working');

    // 即使它不是最近有动静的那件，等人确认的活也排最前面。工具名按状态里的先后排列
    const stuck = job({ state: 'waiting', detail: '需要批准', updatedAt: T0 - 1000 });
    assert.deepEqual(workBadgeModel(snapshotWith(buddy, stuck), T0), {
        state: 'waiting',
        icon: '🙋',
        title: 'WorkBuddy 和 Codex',
        status: '等你确认',
        elapsed: '1s 前',
        detail: '需要批准'
    });
});

test('what other tools report is shown as plain, single-line text that fits on the badge', async () => {
    const { workBadgeModel } = await workLines;

    const noisy = workBadgeModel(snapshotWith(job({ task: '  改登录页\n\n<script>alert(1)</script>  ' + '很'.repeat(80) })), T0);

    assert.ok(noisy.detail.startsWith('改登录页 <script>alert(1)</script>'), '空白压成一行，其余按原文保留');
    assert.ok(noisy.detail.endsWith('…'), '太长时用省略号收尾');
    assert.equal([...noisy.detail].length, 60, '最多 60 个字符');
    assert.equal(workBadgeModel(snapshotWith(job({ task: '字'.repeat(60) })), T0).detail, '字'.repeat(60), '刚好 60 个字不截断');

    const emoji = workBadgeModel(snapshotWith(job({ task: '🐱'.repeat(59) + '喵叫' })), T0);
    assert.equal([...emoji.detail].pop(), '…', '按字符截断，不会把 emoji 切成两半');
    assert.equal([...workBadgeModel(snapshotWith(job({ source: '某'.repeat(30) })), T0).title].length, 24, '工具名最多 24 个字');
});

test('work is only announced when the pet is free and you are at the computer', async () => {
    const { canAnnounceWork } = await workLines;

    const free = {
        presence: 'active',
        doNotDisturb: false,
        isSleeping: false,
        isThinking: false,
        isTyping: false,
        isEating: false,
        isTransforming: false,
        isDragging: false,
        isInputFocused: false,
        bubbleBusy: false
    };

    assert.equal(canAnnounceWork(free), true);
    Object.keys(free).forEach((key) => {
        const value = key === 'presence' ? 'away' : true;
        assert.equal(canAnnounceWork({ ...free, [key]: value }), false, `${key} 不满足时不该开口`);
    });
    ['away', 'sleep', 'locked'].forEach((presence) => {
        assert.equal(canAnnounceWork({ ...free, presence }), false);
    });
    assert.equal(canAnnounceWork(null), false);
    assert.equal(canAnnounceWork(undefined), false);
    assert.equal(canAnnounceWork({}), false);
});

test('the next announcement follows importance and gives up on work that no longer exists', async () => {
    const { nextWorkAnnouncement } = await workLines;

    const running = snapshotWith(job());
    assert.deepEqual(nextWorkAnnouncement(new Set(['start']), running), { kind: 'start', drop: ['start'] });
    assert.deepEqual(nextWorkAnnouncement(['start'], running), { kind: 'start', drop: ['start'] }, '数组也行');
    assert.equal(nextWorkAnnouncement(new Set(), running), null, '没有攒下的事就什么都不说');
    assert.equal(nextWorkAnnouncement(new Set(['start']), snapshotWith()), null, '那件活已经没了（比如被手动打断）');

    // 攒下了“等人确认”时它排在“开工”前面；只攒下“开工”而那件活已经在等人确认了：开工成了旧闻，不再说
    const waiting = snapshotWith(job({ state: 'waiting' }));
    assert.equal(nextWorkAnnouncement(new Set(['start']), waiting), null, '活已经进入“等人确认”，不再补说“开工”');
    assert.deepEqual(nextWorkAnnouncement(new Set(['start', 'waiting']), waiting), { kind: 'waiting', drop: ['waiting'] });
    assert.deepEqual(nextWorkAnnouncement(new Set(['waiting']), waiting), { kind: 'waiting', drop: ['waiting'] });

    // 没有活在干时，只说最近结束的那一件；攒下的播报和它对不上就不说
    const finished = snapshotWith(job({ state: 'done', finishedAt: T0 + MINUTE }));
    assert.deepEqual(nextWorkAnnouncement(new Set(['done', 'start']), finished), { kind: 'done', drop: ['done'] }, '活已经结束，“开工”作废，只说“干完了”');
    assert.equal(nextWorkAnnouncement(new Set(['error']), finished), null, '攒下的是“出错了”，但最近结束的那件是干完了');

    const failed = snapshotWith(job({ state: 'error', finishedAt: T0 + MINUTE }));
    assert.deepEqual(nextWorkAnnouncement(new Set(['done', 'error']), failed), { kind: 'error', drop: ['error'] }, '出错排在最前面');

    // 还有一件活在干：先说已经结束的那件，“开工”留到下一句
    const busy = snapshotWith(job(), job({ key: 'x\u0000s2', source: 'X', id: 's2', state: 'done', finishedAt: T0 + MINUTE }));
    assert.deepEqual(nextWorkAnnouncement(new Set(['start', 'done']), busy), { kind: 'done', drop: ['done'] });
    assert.deepEqual(nextWorkAnnouncement(new Set(['start']), busy), { kind: 'start', drop: ['start'] });
});

test('coming back to the computer is announced once, and covers the job it describes', async () => {
    const { nextWorkAnnouncement } = await workLines;

    const waiting = snapshotWith(job({ state: 'waiting' }));
    assert.deepEqual(
        nextWorkAnnouncement(new Set(['waiting', 'done']), waiting, { returned: true }),
        { kind: 'back', drop: ['back', 'waiting'] },
        '“你不在的时候……”已经说了这件活在等人确认，它自己的播报不用再说'
    );
    assert.deepEqual(
        nextWorkAnnouncement(new Set(['start']), snapshotWith(job()), { returned: true }),
        { kind: 'back', drop: ['back', 'start'] }
    );
    assert.deepEqual(
        nextWorkAnnouncement(new Set(['error']), snapshotWith(job({ state: 'error', finishedAt: T0 })), { returned: true }),
        { kind: 'back', drop: ['back', 'error'] }
    );
    assert.equal(nextWorkAnnouncement(new Set(['start']), snapshotWith(), { returned: true }), null, '没有可说的就不因为“回来了”硬说一句');
});

test('every form can talk about work in every situation, using only the known placeholders', async () => {
    const { FORM_ORDER, FORMS } = await forms;
    const { WORK_LINE_KINDS } = await workLines;
    const known = ['{tools}', '{source}', '{status}', '{task}', '{detail}'];

    FORM_ORDER.forEach((formId) => {
        WORK_LINE_KINDS.forEach((kind) => {
            const pool = FORMS[formId].lines.work[kind];
            assert.ok(Array.isArray(pool) && pool.length >= 2, `${formId}.lines.work.${kind} 应该是至少两句的数组`);
            pool.forEach((line) => {
                assert.equal(typeof line, 'string', `${formId}.lines.work.${kind} 里的每一句都应该是字符串`);
                assert.ok(line.trim().length > 0, `${formId}.lines.work.${kind} 里有空台词`);
                const used = line.match(/\{[a-z]+\}/g) || [];
                used.forEach((placeholder) => {
                    assert.ok(known.includes(placeholder), `${formId}.lines.work.${kind} 用了不认识的占位符 ${placeholder}`);
                });
                assert.ok(line.replace(/\{[a-z]+\}/g, '').trim().length > 0, `${formId}.lines.work.${kind} 的“${line}”除了占位符还应该有点字`);
            });
        });
    });
});

test('lines are filled in with the tool name, what it is doing and for how long', async () => {
    const { WORK_BUBBLE_MS, buildWorkLine, describeWorkStatus } = await workLines;
    const { FORMS } = await forms;

    // 每个形态、每种话都至少能说成一句完整的话，占位符全部被替换掉
    Object.values(FORMS).forEach((form) => {
        const running = snapshotWith(job(), job({ key: 'workbuddy\u0000s2', source: 'WorkBuddy', id: 's2' }));
        Object.keys(form.lines.work).forEach((kind) => {
            const said = new Set(form.lines.work[kind].map((_template, index) => buildWorkLine(form, kind, running, { now: T0, random: () => (index + 0.5) / form.lines.work[kind].length })));
            assert.equal(said.size, form.lines.work[kind].length, `${form.id} 的 ${kind} 台词每一句都应该能说到`);
            said.forEach((line) => {
                assert.ok(!line.includes('{'), `${form.id} 的 ${kind} 台词还有没替换的占位符：${line}`);
                assert.ok(line.trim().length > 0);
            });
        });
    });

    const lanbao = FORMS.lanbao;
    assert.ok(lanbao.lines.work.start.map((template) => template.replaceAll('{tools}', 'Codex')).includes(buildWorkLine(lanbao, 'start', snapshotWith(job()), { now: T0, random: () => 0 })), '随机数为 0 时说第一句');
    assert.equal(buildWorkLine(lanbao, 'start', snapshotWith(job()), { now: T0, random: () => 1 }), 'Codex 干活去了，要不要本喵顺便盯一下进度喵？', '随机数到 1 也不会越界，说最后一句');

    // 时长：刚开始、几分钟、一个多小时；已经结束的活不提时长
    assert.equal(describeWorkStatus(snapshotWith(job()), T0), ' 正在干活，刚开始');
    assert.equal(describeWorkStatus(snapshotWith(job()), T0 + 59000), ' 正在干活，刚开始');
    assert.equal(describeWorkStatus(snapshotWith(job()), T0 + 3 * MINUTE + 5000), ' 正在干活，已经 3 分钟');
    assert.equal(describeWorkStatus(snapshotWith(job()), T0 + 63 * MINUTE), ' 正在干活，已经 1 小时 3 分钟');
    assert.equal(describeWorkStatus(snapshotWith(job()), T0 + 120 * MINUTE), ' 正在干活，已经 2 小时');
    assert.equal(describeWorkStatus(snapshotWith(job()), 60000), ' 正在干活，刚开始', '开始时间比现在还晚（时钟回拨）时按刚开始算');
    assert.equal(describeWorkStatus(snapshotWith(job({ startedAt: null })), T0 + 5 * MINUTE), ' 正在干活');
    assert.equal(describeWorkStatus(snapshotWith(job({ state: 'waiting' })), T0 + 2 * MINUTE), ' 在等你确认，已经 2 分钟');
    assert.equal(describeWorkStatus(snapshotWith(job({ state: 'done', finishedAt: T0 })), T0 + 2 * MINUTE), ' 把活干完了');
    assert.equal(describeWorkStatus(snapshotWith(job({ state: 'error', finishedAt: T0 })), T0 + 2 * MINUTE), ' 出了点错');
    assert.equal(describeWorkStatus(snapshotWith(), T0), '');
    assert.equal(describeWorkStatus(null, T0), '');
    assert.equal(describeWorkStatus(snapshotWith(job({ state: 'pause' })), T0), '', '认不出的状态不提');

    assert.equal(buildWorkLine(lanbao, 'tap', snapshotWith(job()), { now: T0 + 3 * MINUTE, random: () => 0.99 }), '本喵看了一眼，Codex 正在干活，已经 3 分钟喵。');
    assert.equal(buildWorkLine(lanbao, 'back', snapshotWith(job({ state: 'waiting' })), { now: T0, random: () => 0 }), '你不在的这阵子，Codex 在等你确认，刚开始喵。');
    assert.equal(buildWorkLine(lanbao, 'back', snapshotWith(job({ state: 'done', finishedAt: T0 })), { now: T0, random: () => 0.99 }), '跟你说一声：Codex 把活干完了喵。');

    // 几个工具一起干活时说全；没人干活时退回这句话说的那一件
    const both = snapshotWith(job(), job({ key: 'workbuddy\u0000s2', source: 'WorkBuddy', id: 's2' }));
    assert.ok(buildWorkLine(lanbao, 'waiting', both, { random: () => 0.99 }).includes('快看快看，Codex 和 WorkBuddy 等你点头呢喵。'));
    assert.ok(buildWorkLine(lanbao, 'done', snapshotWith(job({ state: 'done', finishedAt: T0 })), { random: () => 0 }).startsWith('Codex 把活干完了'));

    // 干完 / 出错要说「刚结束的那件活」，不能张冠李戴成还在干活的工具
    const codexDoneWhileDshWorking = snapshotWith(
        job({ state: 'done', finishedAt: T0 + 10 * MINUTE }),
        job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2', state: 'working', updatedAt: T0 + 9 * MINUTE })
    );
    assert.equal(
        buildWorkLine(lanbao, 'done', codexDoneWhileDshWorking, { random: () => 0 }),
        'Codex 把活干完了喵！快去看看。',
        'Codex 干完时，即使 DeepSeek 还在干，也要说 Codex 干完了'
    );
    assert.equal(
        buildWorkLine(lanbao, 'error', snapshotWith(
            job({ state: 'error', finishedAt: T0 + 10 * MINUTE, detail: '测试没过' }),
            job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2', state: 'working' })
        ), { random: () => 0 }),
        'Codex 那边出错了喵，快去看看。',
        '出错也要归到出错的那件活'
    );

    // 任务名和补充说明也能放进台词；没有内容时留空，不会留下“undefined”
    const custom = { lines: { work: { tap: ['{source}：{task}（{detail}）'] } } };
    assert.equal(buildWorkLine(custom, 'tap', snapshotWith(job({ state: 'waiting', detail: '批准运行测试' })), { now: T0 }), 'Codex：改登录页（批准运行测试）');
    assert.equal(buildWorkLine(custom, 'tap', snapshotWith(job({ task: '', detail: '' })), { now: T0 }), 'Codex：（）');
    assert.equal(buildWorkLine({ lines: { work: {} } }, 'start', snapshotWith(job())), '', '这个形态没有这类台词');
    assert.equal(buildWorkLine(null, 'start', snapshotWith(job())), '');
    assert.equal(buildWorkLine(lanbao, 'unknown-kind', snapshotWith(job())), '');
    assert.equal(buildWorkLine({ lines: { work: { start: [] } } }, 'start', snapshotWith(job())), '');
    assert.equal(buildWorkLine(lanbao, 'start', snapshotWith(job({ source: '' })), { random: () => 0 }), 'AI 开工啦，本喵负责监工喵。', '不知道是哪个工具时统称 AI');

    // 每种话的停留时间都是几秒钟；等人确认和出错说得最久
    Object.entries(WORK_BUBBLE_MS).forEach(([kind, ms]) => {
        assert.ok(Number.isInteger(ms) && ms >= 3000 && ms <= 8000, `${kind} 的停留时间 ${ms} 不合理`);
    });
    assert.ok(WORK_BUBBLE_MS.waiting >= WORK_BUBBLE_MS.start);
    assert.ok(WORK_BUBBLE_MS.error >= WORK_BUBBLE_MS.start);
});

test('workBadgeModel formats compact elapsed labels for active jobs and total duration for finished ones', async () => {
    const { workBadgeModel } = await workLines;

    // 耗时显示「距上次有动静多久」：比总时长更能说明是还在动还是卡住了
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'working', task: '写测试' })), T0 + 1000).elapsed, '1s 前');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'working', task: '写测试' })), T0 + 3 * MINUTE).elapsed, '3m 前');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'waiting', detail: '批准命令' })), T0 + 65 * MINUTE).elapsed, '1h 前');
    assert.equal(workBadgeModel(snapshotWith(job({ state: 'done', finishedAt: T0 + 2000 })), T0 + 3000).elapsed, '用时 2s');

    const { workBadgeJobList } = await workLines;
    assert.deepEqual(workBadgeJobList(snapshotWith(job()), T0 + MINUTE), [], '单个任务不需要分栏');

    // 两个平台同时干活：一人一栏，等人确认的排最前面，各带自己的详情
    const multi = workBadgeJobList(
        snapshotWith(job(), job({ key: 'claude-code\u0000s2', source: 'Claude Code', id: 's2', state: 'waiting', detail: '批准命令', updatedAt: T0 + MINUTE })),
        T0 + 2 * MINUTE
    );
    assert.equal(multi.length, 2);
    assert.equal(multi[0].source, 'Claude Code', '等人确认的排最前');
    assert.equal(multi[0].detail, '批准命令');
    assert.equal(multi[1].source, 'Codex');
    assert.equal(multi[1].elapsed, '2m 前');
});

test('分栏每栏都带详情，且顺序不随上报顺序抖动', async () => {
    const { workBadgeJobList } = await workLines;

    const codex = job({ key: 'codex\u0000s1', source: 'Codex', id: 's1', task: '改登录页', updatedAt: T0 });
    const dsh = job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2', task: '跑测试', updatedAt: T0 + 2 * MINUTE });

    const forward = workBadgeJobList(snapshotWith(codex, dsh), T0 + 3 * MINUTE);
    const reversed = workBadgeJobList(snapshotWith(dsh, codex), T0 + 3 * MINUTE);

    assert.deepEqual(forward.map((item) => item.source), ['DeepSeek Harness', 'Codex'], '最近有动静的排前面');
    assert.deepEqual(forward.map((item) => item.summary), ['跑测试', '改登录页'], '每栏都要带任务摘要');
    assert.deepEqual(reversed.map((item) => item.source), forward.map((item) => item.source), '上报顺序不影响分栏顺序');
    assert.ok(forward.every((item) => item.detail), '每栏都要有自己的详情');
});

test('三个以上平台同时干活时，分栏一栏一个，不合并成“等 N 个工具”', async () => {
    const { workBadgeJobList, workBadgeModel } = await workLines;

    const snapshot = snapshotWith(
        job({ key: 'codex\u0000s1', source: 'Codex', id: 's1' }),
        job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2' }),
        job({ key: 'workbuddy\u0000s3', source: 'WorkBuddy', id: 's3', state: 'waiting', detail: '等你批准' })
    );

    const columns = workBadgeJobList(snapshot, T0 + MINUTE);
    assert.equal(columns.length, 3);
    assert.equal(columns[0].state, 'waiting');
    assert.equal(new Set(columns.map((item) => item.source)).size, 3, '三个平台各占一栏');

    // 牌头仍然给出总览说法
    assert.equal(workBadgeModel(snapshot, T0 + MINUTE).title, 'Codex 等 3 个工具');
});

test('状态灯：干活绿灯、卡住红灯、没活不亮', async () => {
    const { lampOf, workBadgeAgents } = await workLines;

    assert.equal(lampOf('working'), 'on');
    assert.equal(lampOf('waiting'), 'alert', '等人确认也算停下来等你');
    assert.equal(lampOf('error'), 'alert');
    assert.equal(lampOf('done'), 'off');

    const agents = workBadgeAgents(snapshotWith(
        job({ key: 'codex\u0000s1', source: 'Codex', id: 's1' }),
        job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2', state: 'waiting', detail: '批准命令' }),
        job({ key: 'workbuddy\u0000s3', source: 'WorkBuddy', id: 's3', state: 'done', finishedAt: T0 + 1000 })
    ), T0 + 2 * MINUTE);

    // 干完的 WorkBuddy 不在工作，不该占顶部位置
    assert.deepEqual(agents.map((agent) => agent.source), ['DeepSeek Harness', 'Codex'], '只显示还在工作的平台');
    assert.deepEqual(agents.map((agent) => agent.lamp), ['alert', 'on']);
    assert.equal(agents.find((agent) => agent.source === 'Codex').logo, 'assets/agents/codex.png');
    assert.equal(agents.find((agent) => agent.source === 'DeepSeek Harness').logo, 'assets/agents/deepseek-harness.png');
});

test('同一个平台有多条活时，状态灯取最要紧的那条，一个平台只占一个图标', async () => {
    const { workBadgeAgents } = await workLines;

    const agents = workBadgeAgents(snapshotWith(
        job({ key: 'codex\u0000s1', source: 'Codex', id: 's1', state: 'working' }),
        job({ key: 'codex\u0000s2', source: 'Codex', id: 's2', state: 'waiting', detail: '等你批准' })
    ), T0 + MINUTE);

    assert.equal(agents.length, 1, '同一个平台只出一个图标');
    assert.equal(agents[0].lamp, 'alert', '一条在等人确认，灯就该是红的');
});

test('不认识的平台也有兜底图标，且最多只显示四个', async () => {
    const { sourceIcon, sourceLogo, workBadgeAgents } = await workLines;

    assert.equal(sourceIcon('某个新工具'), '🤖', '没有自带图标的工具退回字形');
    assert.equal(sourceLogo('某个新工具'), '', '不认识就没有资源路径');
    const many = workBadgeAgents(snapshotWith(
        job({ key: 'a\u0000s1', source: 'A 工具', id: 's1' }),
        job({ key: 'b\u0000s2', source: 'B 工具', id: 's2' }),
        job({ key: 'c\u0000s3', source: 'C 工具', id: 's3' }),
        job({ key: 'd\u0000s4', source: 'D 工具', id: 's4' }),
        job({ key: 'e\u0000s5', source: 'E 工具', id: 's5' })
    ), T0 + MINUTE);

    // 5 个平台 → 只露 3 个，其余折成 +2
    assert.equal(many.length, 4, '3 个芯片 + 1 个折叠');
    assert.deepEqual(many.slice(0, 3).map((agent) => agent.icon), ['🤖', '🤖', '🤖']);
    assert.ok(many.slice(0, 3).every((agent) => agent.logo === ''));
    assert.equal(many[3].overflow, 2, '剩下 2 个折成 +2');
    assert.equal(many[3].source, '+2');
    assert.deepEqual(many[3].hiddenNames, ['D 工具', 'E 工具']);
});

test('同一个平台开了多个会话时，分栏里只占一栏', async () => {
    const { workBadgeJobList } = await workLines;

    const columns = workBadgeJobList(snapshotWith(
        job({ key: 'codex\u0000s1', source: 'Codex', id: 's1', state: 'working', updatedAt: T0 }),
        job({ key: 'codex\u0000s2', source: 'Codex', id: 's2', state: 'waiting', detail: '等你批准', updatedAt: T0 + MINUTE }),
        job({ key: 'deepseek-harness\u0000s3', source: 'DeepSeek Harness', id: 's3', updatedAt: T0 + 2 * MINUTE })
    ), T0 + 3 * MINUTE);

    assert.equal(columns.length, 2, 'Codex 两个会话合并成一栏');
    assert.equal(columns[0].source, 'Codex', '有会话在等人确认，就该排最前');
    assert.equal(columns[0].state, 'waiting');
    assert.equal(columns[1].source, 'DeepSeek Harness');
    assert.equal(columns[0].platformLogo, 'assets/agents/codex.png');
});

test('时间对不上时宁可不显示时长，也不显示 NaN', async () => {
    const { formatShortElapsed } = await workLines;

    assert.equal(formatShortElapsed({ state: 'working', startedAt: T0 }, Number.NaN), '', '时间坏掉就别显示');
    assert.equal(formatShortElapsed({ state: 'working', startedAt: null }, T0), '');
    assert.equal(formatShortElapsed({ state: 'working', startedAt: T0, updatedAt: T0 }, T0 + MINUTE), '1m 前');
});

test('耗时显示距上次动静：秒 / 分 / 小时，而不是总时长', async () => {
    const { formatShortElapsed, formatDoneDuration, QUIET_WARN_MS } = await workLines;

    const at = (seconds) => formatShortElapsed({ state: 'working', startedAt: T0, updatedAt: T0 }, T0 + seconds * 1000);

    assert.equal(at(0), '刚刚');
    assert.equal(at(12), '12s 前');
    assert.equal(at(60), '1m 前');
    assert.equal(at(3 * 60 + 12), '3m 前');
    assert.equal(at(65 * 60), '1h 前');
    assert.equal(QUIET_WARN_MS, 3 * 60 * 1000, '3 分钟没动静算卡住');

    // 总时长不影响显示：开始得很早但刚才还在动，依然是「刚刚」
    assert.equal(
        formatShortElapsed({ state: 'working', startedAt: T0 - 60 * MINUTE, updatedAt: T0 }, T0 + 500),
        '刚刚',
        '只要刚有动静就显示刚刚'
    );

    assert.equal(formatDoneDuration({ startedAt: T0, finishedAt: T0 + (3 * 60 + 12) * 1000 }), '用时 3m12s');
    assert.equal(formatDoneDuration({ startedAt: T0, finishedAt: T0 + 500 }), '', '不足 1 秒就不显示用时');
    assert.equal(formatDoneDuration({ startedAt: null, finishedAt: T0 }), '');
});

test('暂时收起：原来那批活不再冒头，出现新任务才重新显示', async () => {
    const { shouldShowSnoozedBadge } = await workLines;

    const codex = job({ key: 'codex\u0000s1', source: 'Codex', id: 's1' });
    const dsh = job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2' });
    const snapshot = snapshotWith(codex, dsh);
    const snoozed = new Set([codex.key, dsh.key]);

    assert.equal(shouldShowSnoozedBadge(null, snapshot), true, '没收起过就正常显示');
    assert.equal(shouldShowSnoozedBadge(new Set(), snapshot), true);
    assert.equal(shouldShowSnoozedBadge(snoozed, snapshot), false, '还是原来那批活，别冒头');

    const withNew = snapshotWith(codex, dsh, job({ key: 'workbuddy\u0000s3', source: 'WorkBuddy', id: 's3' }));
    assert.equal(shouldShowSnoozedBadge(snoozed, withNew), true, '出现新任务就重新显示');

    const finishedAll = snapshotWith(
        job({ key: codex.key, state: 'done', finishedAt: T0 + 1000 }),
        job({ key: dsh.key, state: 'done', finishedAt: T0 + 1000 })
    );
    assert.equal(shouldShowSnoozedBadge(snoozed, finishedAll), false, '原来那批活干完了也不弹');
});

test('临时收起后，同一任务的新确认重新显示，重复快照不打扰', async () => {
    const { shouldShowSnoozedBadge, isCurrentWait } = await workLines;
    const waiting = job({ state: 'waiting', waitId: 'approval-A' });
    const snoozed = new Set([waiting.key]);
    const first = snapshotWith(waiting);
    const repeat = snapshotWith({ ...waiting, updatedAt: T0 + 1000 });
    const next = snapshotWith({ ...waiting, waitId: 'approval-B' });
    const other = job({ state: 'waiting', key: 'other', waitId: waiting.waitId });

    assert.equal(shouldShowSnoozedBadge(snoozed, first, snapshotWith(job())), true);
    assert.equal(shouldShowSnoozedBadge(snoozed, repeat, first), false);
    assert.equal(shouldShowSnoozedBadge(snoozed, next, repeat), true);
    assert.equal(isCurrentWait(snapshotWith(waiting, other), waiting), true);
    assert.equal(isCurrentWait(snapshotWith(job(), other), waiting), false);
    assert.equal(isCurrentWait(next, waiting), false);
});

test('确认音按会话和请求分别防抖，没有请求编号时仍按会话区分', async () => {
    const { waitingSoundScope } = await workLines;
    const waiting = job({ state: 'waiting' });
    const first = waitingSoundScope({ job: waiting, waitId: 'approval-A' });
    assert.equal(first, waitingSoundScope({ job: { ...waiting, waitId: 'approval-A' } }));
    assert.notEqual(first, waitingSoundScope({ job: waiting, waitId: 'approval-B' }));
    assert.notEqual(first, waitingSoundScope({ job: { ...waiting, key: 'other' }, waitId: 'approval-A' }));
    assert.equal(waitingSoundScope({ job: waiting }), waiting.key);
});

test('等待确认超过 30 秒后标为紧急', async () => {
    const { workBadgeJobList } = await workLines;

    const waiting = job({ key: 'codex\u0000s1', source: 'Codex', id: 's1', state: 'waiting', detail: '要批准', updatedAt: T0 });
    const working = job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2', updatedAt: T0 });

    const early = workBadgeJobList(snapshotWith(waiting, working), T0 + 10 * 1000);
    assert.equal(early[0].waiting, true, '识别等待确认的行');
    assert.equal(early[0].urgent, false, '刚等 10 秒还不催');
    assert.equal(early[1].waiting, false, '工作中的任务不标为等待');

    const late = workBadgeJobList(snapshotWith(waiting, working), T0 + 31 * 1000);
    assert.equal(late[0].urgent, true, '超过 30 秒要提醒');
});

test('不工作的 AI agent 不上顶部、不占分栏', async () => {
    const { workBadgeAgents, workBadgeJobList } = await workLines;

    // 一活一已结束：顶部只该出现正在干活的那个
    const mixed = snapshotWith(
        job({ key: 'codex\u0000s1', source: 'Codex', id: 's1', state: 'working' }),
        job({ key: 'workbuddy\u0000s2', source: 'WorkBuddy', id: 's2', state: 'done', finishedAt: T0 })
    );
    const agents = workBadgeAgents(mixed, T0 + 1000);
    assert.deepEqual(agents.map((agent) => agent.source), ['Codex'], '干完的平台不该占顶部位置');

    // 自己造一份"已结束但仍留在 jobs 里"的状态，确认分栏也不显示它
    const staleEntry = snapshotWith(
        job({ key: 'codex\u0000s1', source: 'Codex', id: 's1', state: 'working' }),
        job({ key: 'deepseek-harness\u0000s2', source: 'DeepSeek Harness', id: 's2', state: 'working', updatedAt: T0 }),
        job({ key: 'workbuddy\u0000s3', source: 'WorkBuddy', id: 's3', state: 'error', finishedAt: T0 })
    );
    const rows = workBadgeJobList(staleEntry, T0 + 1000);
    assert.deepEqual(rows.map((row) => row.source).sort(), ['Codex', 'DeepSeek Harness'], '出错的平台不进分栏');
    assert.ok(!rows.some((row) => row.source === 'WorkBuddy'), 'WorkBuddy 已出错，不该有栏');
});

test('一个 Codex 任务完成时短暂显示进度，保留另一任务和待确认状态', async () => {
    const { workBadgeModel, workBadgeJobList, partialDoneTtl, isCurrentCompletion, nextWorkAnnouncement } = await workLines;
    const done = job({ state: 'done', partialDone: true, finishedAt: T0, updatedAt: T0 });
    const running = job({ key: 'codex-b', task: '整理文档' });
    const snapshot = snapshotWith(done, running);
    const now = T0 + 3000;
    const ttl = partialDoneTtl(snapshot, now);
    assert.ok(ttl > 0 && ttl < 10000);
    assert.equal(isCurrentCompletion(snapshot, done), true);
    assert.equal(workBadgeModel(snapshot, now).state, 'working');
    assert.equal(workBadgeModel(snapshot, now).detail, '1 个任务完成 · 整理文档');
    assert.equal(workBadgeModel(snapshot, now + ttl).detail, '整理文档');
    assert.equal(nextWorkAnnouncement(['done'], snapshot, { completion: done }), null);
    assert.equal(nextWorkAnnouncement(['done'], snapshot, { returned: true }), null);

    const waiting = { ...running, state: 'waiting', detail: '批准测试' };
    assert.equal(workBadgeModel(snapshotWith(waiting, done), now).status, '等你确认');
    const other = job({ key: 'buddy', source: 'WorkBuddy', task: '写提纲' });
    const mixed = snapshotWith(done, other, waiting);
    const [first, second] = workBadgeJobList(mixed, now);
    assert.equal(first.waiting, true);
    assert.equal(first.summary, '1 个任务完成 · 批准测试');
    assert.equal(second.summary, '写提纲');
    assert.equal(workBadgeJobList(mixed, now + ttl)[0].summary, '批准测试');
    assert.equal(nextWorkAnnouncement(['done', 'waiting'], mixed, { completion: done }).kind, 'waiting');
});

test('部分完成不能在余下任务中断或重启后变成全局完成', async () => {
    const { latestWorkResult, workBadgeModel, workBadgeTtl, isCurrentCompletion, nextWorkAnnouncement } = await workLines;
    const done = job({ state: 'done', partialDone: true, finishedAt: T0 });
    const alone = snapshotWith(done);
    assert.equal(isCurrentCompletion(alone, done), false);
    assert.equal(latestWorkResult(alone), null);
    assert.equal(workBadgeTtl(alone, T0 + 1), null);
    assert.equal(workBadgeModel(alone, T0 + 1), null);
    assert.equal(nextWorkAnnouncement(['done'], alone), null);
    assert.equal(isCurrentCompletion(snapshotWith(job()), done), false);
    const other = job({ key: 'other', source: 'WorkBuddy' });
    assert.equal(isCurrentCompletion(snapshotWith(done, other), done), false);
    assert.equal(workBadgeModel(snapshotWith(done, other), T0 + 1).detail, other.task);
});

test('另一平台先完成也不吞掉 Codex 延迟确认的完成播报，音效按任务和完成时刻区分', async () => {
    const { isCurrentCompletion, completionSoundScope, nextWorkAnnouncement } = await workLines;
    const codex = job({ state: 'done', finishedAt: T0 });
    const other = job({ key: 'other', source: 'WorkBuddy', state: 'done', finishedAt: T0 + 1000 });
    const mixed = snapshotWith(codex, other);
    assert.equal(isCurrentCompletion(mixed, codex), true);
    assert.equal(isCurrentCompletion(mixed, other), true);
    assert.equal(nextWorkAnnouncement(['done'], mixed, { completion: codex }).kind, 'done');
    assert.notEqual(completionSoundScope(codex), completionSoundScope({ ...other, finishedAt: T0 }));
    assert.notEqual(completionSoundScope(codex), completionSoundScope({ ...codex, finishedAt: T0 + 500 }));
    assert.equal(completionSoundScope(codex), completionSoundScope({ ...codex }));
    assert.equal(isCurrentCompletion(snapshotWith(other, job()), codex), false);
    assert.equal(nextWorkAnnouncement(['done'], snapshotWith(other, job()), { completion: codex }), null);
});

test('Codex 独立任务按开始顺序固定排列，标题、等待与完成各自保留', async () => {
    const { workBadgeJobList } = await workLines;
    const entries = [
        job({key:'c',startedAt:T0+4000,task:'设计蓝宝的圣诞节皮肤和图标'}),
        job({key:'a',startedAt:T0,badgeTitle:'修复官网的下载按钮',state:'waiting',detail:'批准工具调用'}),
        job({key:'b',startedAt:T0+2000,task:'整理本周的项目周报',state:'done',partialDone:true,finishedAt:T0+3000})
    ];
    const rows = workBadgeJobList(snapshotWith(...entries),T0+MINUTE)[0].tasks;
    assert.deepEqual(rows.map(r=>[r.name,r.status]),[
        ['修复官网的下载按钮','确认中'],['整理本周的项目周报','干完了'],['设计蓝宝的圣诞节皮肤','正在干']
    ]);
    const allDone = entries.map((j,i)=>({...j, state:'done', finishedAt:T0+MINUTE, partialDone:i!==0}));
    const last = workBadgeJobList(snapshotWith(...allDone),T0+2*MINUTE-1)[0].tasks;
    assert.deepEqual(last.map(r=>r.name),rows.map(r=>r.name));
    assert.ok(last.every(r=>r.status==='干完了'));
    assert.deepEqual(workBadgeJobList(snapshotWith(...allDone),T0+2*MINUTE),[]);
});

test('Codex 重名、无名和表情任务不会混在一起或露出工具参数',async()=>{
    const { workBadgeJobList } = await workLines;
    const tasks = ['为蓝宝生成一张圣诞节图标','为蓝宝生成一张圣诞节海报','','整理🧑‍💻任务'].map((task,i)=>
        job({key:'c'+i,startedAt:T0+i,task,detail:'private tool details'}));
    const rows=workBadgeJobList(snapshotWith(...tasks),T0+MINUTE)[0].tasks;
    assert.equal(rows[0].name,rows[1].name);
    assert.notEqual(rows[0].number,rows[1].number);
    assert.equal(rows[2].name,'任务 3');
    assert.equal(rows[3].name,'整理🧑‍💻任务');
    assert.doesNotMatch(JSON.stringify(rows),/private tool/);
});

test('真实工作牌快照按平台展开 3 个 Codex、2 个 WorkBuddy 和 1 个其他任务',async()=>{
    const { createWorkTracker, hookToStatusEvent, CODEX_STOP_GRACE_MS } = require('../work-status');
    const { workBadgeJobList, workBadgeModel } = await workLines;
    let now=T0;
    const tracker=createWorkTracker({now:()=>now});
    const send=(source,id,name,details={})=>{
        now+=100;
        tracker.apply(hookToStatusEvent(source,{session_id:id,hook_event_name:name,...details}));
    };
    const snapshot=()=>tracker.snapshot({forBadge:true});
    const rows=()=>workBadgeJobList(snapshot(),now);
    const list=()=>rows().map(group=>[group.source,group.tasks.map(task=>[task.name,task.status])]);
    for(const [source,id,prompt] of [
        ['codex','a','修复下载按钮'], ['workbuddy','a','生成周报'], ['codex','b','调试工作牌'],
        ['claude-code','a','校对使用说明'], ['workbuddy','b','整理会议'], ['codex','c','核对发布版本']
    ]) send(source,id,'UserPromptSubmit',{prompt});
    send('codex','a','PermissionRequest',{tool_name:'Read'});
    send('codex','b','Stop');
    send('workbuddy','a','Stop');
    send('workbuddy','b','PreToolUse',{tool_name:'AskUserQuestion'});
    now+=CODEX_STOP_GRACE_MS;
    tracker.flushStops();
    assert.deepEqual(list(),[
        ['Codex',[['修复下载按钮','确认中'],['调试工作牌','干完了'],['核对发布版本','正在干']]],
        ['WorkBuddy',[['生成周报','干完了'],['整理会议','确认中']]],
        ['Claude Code',[['校对使用说明','正在干']]]
    ]);
    assert.equal(new Set(rows().flatMap(g=>g.tasks.map(task=>task.key))).size,6);
    send('workbuddy','b','UserPromptSubmit',{prompt:'选第二个'});
    send('workbuddy','b','Stop');
    send('workbuddy','b','SessionEnd');
    assert.equal(workBadgeModel(snapshot(),now).state,'waiting');
    assert.deepEqual(list()[1],['WorkBuddy',[['生成周报','干完了'],['整理会议','干完了']]]);
    send('codex','a','PostToolUse',{tool_name:'Read'});
    send('codex','c','Stop');
    send('codex','a','Stop');
    send('claude-code','a','Stop');
    now+=CODEX_STOP_GRACE_MS;
    tracker.flushStops();
    assert.equal(workBadgeModel(snapshot(),now).state,'done');
    assert.deepEqual(rows().map(g=>g.tasks.length),[3,2,1]);
    assert.ok(rows().every(g=>g.tasks.every(task=>task.status==='干完了')));
    send('workbuddy','a','UserPromptSubmit',{prompt:'新任务'});
    assert.deepEqual(rows(),[]);
    assert.equal(workBadgeModel(snapshot(),now).detail,'新任务');
});

test('每条完成项独立保留 60 秒，其他平台心跳和确认都不会续期或被隐藏', async () => {
    const { nextBadgeRefresh, workBadgeJobList, workBadgeModel } = await workLines;
    const a=job({key:'old',state:'done',badgeResult:true,finishedAt:T0,updatedAt:T0+59999});
    const b=job({key:'new',state:'done',badgeResult:true,finishedAt:T0+15000,source:'WorkBuddy'});
    const c=job({key:'other',state:'waiting',updatedAt:T0+MINUTE});
    const list=snapshotWith(a,b,c);
    const keys=t=>workBadgeJobList(list,T0+t).flatMap(g=>g.tasks.map(r=>r.key)).sort();
    assert.deepEqual(keys(59999),['new','old','other']);
    assert.equal(nextBadgeRefresh(list,T0+59999),1);
    assert.deepEqual(keys(60000),['new','other']);
    assert.equal(nextBadgeRefresh(list,T0+60000),15000);
    assert.equal(nextBadgeRefresh(list,T0+75000),null);
    assert.equal(workBadgeModel(list,T0+75000).state,'waiting');
    assert.deepEqual(keys(75000),[]); // 剩余单任务切回原有的紧凑工作牌
    const finished = snapshotWith(a,b);
    assert.equal(nextBadgeRefresh(finished,T0+50000),10000);
    assert.equal(workBadgeModel(finished,T0+60000).title,'WorkBuddy');
    assert.equal(workBadgeModel(finished,T0+75000),null);
    assert.equal(workBadgeModel(snapshotWith({...a,state:'error'}),T0+MINUTE).state,'error');
    assert.equal(workBadgeModel(snapshotWith({...a,state:'working',finishedAt:null}),T0+MINUTE).state,'working');
});

test('任一工具完成时左侧短暂变蓝，工作与确认状态保持独立，心跳不延长提示', async () => {
    const { completionStripTtl, workBadgeModel, nextBadgeRefresh, workBadgeJobList } = await workLines;
    const done = job({key:'a', state:'done', badgeResult:true, finishedAt:T0, updatedAt:T0});
    const running = job({key:'b', source:'WorkBuddy', startedAt:T0-8*MINUTE});
    const waiting = job({key:'c', source:'Claude Code', state:'waiting', detail:'请确认'});
    const mixed = snapshotWith(done, running, waiting);
    assert.equal(completionStripTtl(mixed,T0),9000);
    assert.equal(nextBadgeRefresh(mixed,T0+3500),5500);
    assert.equal(workBadgeModel(mixed,T0+3500).state,'waiting');
    assert.equal(workBadgeModel(mixed,T0+3500).detail,'请确认');
    running.updatedAt=T0+8999;
    assert.equal(completionStripTtl(mixed,T0+8999),1);
    assert.equal(completionStripTtl(mixed,T0+9000),0);
    assert.equal(nextBadgeRefresh(mixed,T0+9000),51000);
    assert.equal(workBadgeJobList(mixed,T0+9000).length,3);
    assert.equal(completionStripTtl(snapshotWith({...done,source:'WorkBuddy'},running),T0),9000);
    assert.equal(completionStripTtl(snapshotWith({...done,badgeResult:false,partialDone:true},job({key:'z'})),T0),9000);
    assert.equal(completionStripTtl(snapshotWith(done),T0),0);
    assert.equal(workBadgeModel(snapshotWith(done),T0+10000).state,'done');
});

test('连续完成按最近一次重新计时，失败、中断、重新开工和无效时间不会冒出蓝条', async () => {
    const { completionStripTtl, nextBadgeRefresh } = await workLines;
    const a = job({key:'a',state:'done',finishedAt:T0,badgeResult:true});
    const b = {...a,key:'b',source:'WorkBuddy',finishedAt:T0+7000};
    const running = job({key:'c'});
    const s=snapshotWith(b,running,a);
    assert.equal(completionStripTtl(s,T0+9100),6900);
    assert.equal(nextBadgeRefresh(s,T0+9100),6900);
    assert.equal(completionStripTtl(s,T0+16000),0);
    for (const patch of [{state:'error'},{state:'clear'},{state:'working'},{finishedAt:null},{finishedAt:T0+1},{badgeResult:false}]) {
        assert.equal(completionStripTtl(snapshotWith({...a,...patch},running),T0),0);
    }
});
