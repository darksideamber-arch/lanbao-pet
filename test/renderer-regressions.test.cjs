const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.resolve(__dirname, '..');
// guards.mjs 不依赖 DOM，可以直接动态 import（pet-actions / chat-actions 会碰 document，不能直接测）
const guards = import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/guards.mjs')).href);

function readProjectFile(relativePath) {
    return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), 'utf8');
}

test('指针落在气泡或输入框上时，悬停不打招呼（否则会顶掉正在看的回复）', async () => {
    const { shouldGreetOnHover } = await guards;

    // 这是回归点：mouseenter 绑在整列容器上，鼠标直接移到气泡上也会触发
    assert.equal(shouldGreetOnHover({ pointerOnChatUi: true }), false);
    assert.equal(shouldGreetOnHover({ pointerOnChatUi: false }), true, '落在蓝宝身上时照常打招呼');
});

test('睡觉 / 打字 / 干饭 / 起飞 / 输入框聚焦时都不打招呼', async () => {
    const { shouldGreetOnHover } = await guards;

    for (const flag of ['isSleeping', 'inputFocused', 'isEating', 'isThinking']) {
        assert.equal(
            shouldGreetOnHover({ [flag]: true }),
            false,
            `${flag} 为真时不该冒头`
        );
    }

    assert.equal(shouldGreetOnHover(), true, '什么动作都没有时应该打招呼');
});

test('思考中按回车是 busy，不是清空输入框', async () => {
    const { decideChatSubmit } = await guards;

    // 回归点：之前 isThinking 时输入框先被清空，然后什么都发不出去
    assert.equal(decideChatSubmit({ value: '再问一句', isThinking: true }), 'busy');
    assert.equal(decideChatSubmit({ value: '再问一句', isSleeping: true }), 'sleeping');
    assert.equal(decideChatSubmit({ value: '再问一句' }), 'send');
});

test('空输入和纯空白不触发发送，也不提示', async () => {
    const { decideChatSubmit } = await guards;

    assert.equal(decideChatSubmit({ value: '' }), 'ignore');
    assert.equal(decideChatSubmit({ value: '   \n  ' }), 'ignore');
    assert.equal(decideChatSubmit({}), 'ignore');
    assert.equal(decideChatSubmit({ value: '  有字  ' }), 'send');
});

test('busy 分支只提示不清空输入框：接线处真的调用了守卫，并且没有提前吞掉内容', async () => {
    const source = readProjectFile('renderer/chat-actions.mjs');

    assert.ok(source.includes('decideChatSubmit('), '回车处理要经过 decideChatSubmit');
    assert.ok(source.includes("if (decision === 'busy')"), 'busy 分支必须存在');
    // 清空输入框必须发生在 busy 分支之后
    const busyIndex = source.indexOf("if (decision === 'busy')");
    const clearIndex = source.indexOf('input.value = \'\'');
    assert.ok(busyIndex > -1 && clearIndex > busyIndex, '输入框只能在 busy 分支之后清空');
});

test('工作牌可接收指针事件，支持滚动和收起，避免穿透', () => {
    const html = readProjectFile('index.html');
    const mainBlock = html.match(/\.work-badge\s*\{[\s\S]*?\}/);
    assert.ok(mainBlock, '找不到 .work-badge 规则');

    assert.match(mainBlock[0], /pointer-events:\s*auto/, '工作牌规则里应是 pointer-events: auto');
    assert.doesNotMatch(mainBlock[0], /pointer-events:\s*none/, '工作牌规则里不能是 pointer-events: none');
});

test('悬停处理接了坐标反查：落在气泡上要能识别出来', () => {
    const source = readProjectFile('renderer/pet-actions.mjs');

    assert.ok(source.includes('shouldGreetOnHover('), 'handlePetMouseEnter 要经过 shouldGreetOnHover');
    assert.ok(source.includes('elementFromPoint'), '需要靠坐标反查指针下面是什么元素');
    assert.ok(source.includes('#chat-bubble-container'), '反查时要认出气泡容器');
});

test('多个平台同时干活时，工作牌分栏常驻显示，不用悬停', () => {
    const html = readProjectFile('index.html');
    const source = readProjectFile('renderer/work-status.mjs');

    assert.match(
        html,
        /\.work-badge\.is-multi \.work-badge-list\s*\{[^}]*display:\s*flex/,
        '分栏状态下列表必须常驻显示'
    );
    assert.ok(source.includes("classList.toggle('is-multi'"), '渲染时要打出 is-multi 分栏标记');
    // 分栏只报“在不在干活”，不把具体任务内容铺出来
    assert.ok(!source.includes('work-badge-list-detail'), '分栏行里不该再渲染具体工作内容');
    // 分栏时顶部不再重复主任务的详情
    assert.ok(source.includes('workBadgeDetail.hidden = isMulti'), '分栏时顶部详情应隐藏');
});

test('顶部用平台图标 + 状态灯表达状态，不再铺平台名文字', () => {
    const html = readProjectFile('index.html');
    const source = readProjectFile('renderer/work-status.mjs');

    assert.match(html, /id="work-badge-agents"/, '顶部要有放图标的容器');
    assert.match(html, /\.work-badge-lamp\[data-lamp="on"\]/, '绿灯样式');
    assert.match(html, /\.work-badge-lamp\[data-lamp="alert"\]/, '红灯样式');
    assert.ok(source.includes("classList.toggle('has-agents'"), '有平台时切到图标模式');
    assert.ok(source.includes("lamp.dataset.lamp = agent.lamp"), '每个平台要挂自己的灯');
    assert.match(html, /\.work-badge\.has-agents #work-badge-source\s*\{[^}]*display:\s*none/, '图标模式下平台名文字要由 CSS 隐藏');
});

test('平台图标用的是各应用的真实 logo 文件，而不是 emoji', () => {
    const source = readProjectFile('renderer/work-status.mjs');

    for (const file of ['assets/agents/deepseek-harness.png', 'assets/agents/codex.png', 'assets/agents/workbuddy.png']) {
        assert.ok(fs.existsSync(path.join(PROJECT_ROOT, file)), `缺少图标资源 ${file}`);
    }
    // 顶部芯片放大到 22px，更显眼
    assert.match(readProjectFile('index.html'), /\.work-badge-agent-logo\s*\{[^}]*width:\s*22px/, '顶部图标尺寸 22px');
    assert.match(readProjectFile('index.html'), /\.work-badge-agent-logo\s*\{[^}]*height:\s*22px/, '顶部图标高度 22px');
    assert.ok(source.includes('work-badge-agent-logo'), '渲染时要画 <img> 图标');
    assert.ok(source.includes('appendSourceMark(heading, group.platformLogo, group.platformIcon)'), '分组标题显示工具图标');
});

test('逐字上屏时只有"纯追加"才走增量渲染，其余一律整体重画', async () => {
    const bubbleText = await import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/bubble-text.mjs')).href);
    const { typedDelta } = bubbleText;

    // 中文逐字追加：只补新字
    assert.equal(typedDelta('本喵', '本喵在'), '在');
    assert.equal(typedDelta('本喵在', '本喵在的'), '的');
    // 第一帧没有旧文本，必须整体渲染
    assert.equal(typedDelta('', '本喵'), '');
    // 不是前缀（内容被改写、或者收尾补了闭合标记）→ 整体重画
    assert.equal(typedDelta('**加粗', '**加粗**'), '');
    assert.equal(typedDelta('旧内容', '全新内容'), '');
    // 增量里出现 Markdown 字符或换行 → 交给整体渲染，避免格式错乱
    assert.equal(typedDelta('结果：', '结果：**好**'), '');
    assert.equal(typedDelta('第一行', '第一行\n第二行'), '');
    assert.equal(typedDelta('看这个', '看这个`code`'), '');
    // 没有新增内容
    assert.equal(typedDelta('一样', '一样'), '');
});

test('ui.mjs 真的走增量渲染，且打字期间高度不每帧测量', () => {
    const source = readProjectFile('renderer/ui.mjs');

    assert.ok(source.includes("from './bubble-text.mjs'"), '要引入增量判断');
    assert.ok(source.includes('appendTypedDelta(delta)'), '纯追加时把新字插进最后一个块（不是直接挂到 #bubble-content 下）');
    assert.ok(source.includes('createTextNode(text)'), '追加的仍是文本节点');
    assert.ok(source.includes('scheduleTypingHeight'), '打字期间高度要节流');
    assert.match(source, /setTimeout\(\(\) => \{[\s\S]*?syncWindowHeight\(\);[\s\S]*?\}, 150\)/, '节流窗口应为 150ms');
});

test('设计 token 与深色模式：颜色/圆角/动效都走变量，且有 prefers-color-scheme 覆盖', () => {
    const html = readProjectFile('index.html');

    // token 层存在
    for (const token of ['--surface-1', '--surface-2', '--ink-1', '--ink-2', '--ink-3', '--hairline',
                         '--shadow-card', '--radius-sm', '--radius-md', '--radius-lg',
                         '--dur-fast', '--dur-base', '--dur-slow', '--ease-out', '--material-blur']) {
        assert.ok(html.includes(`${token}:`), `缺少设计 token ${token}`);
    }

    // 深色模式覆盖表面与文字
    assert.match(html, /@media \(prefers-color-scheme: dark\)/, '要有深色模式');
    assert.match(html, /@media \(prefers-color-scheme: dark\)[\s\S]*?--surface-1:/, '深色要覆盖表面色');
    assert.match(html, /@media \(prefers-color-scheme: dark\)[\s\S]*?--ink-1:/, '深色要覆盖文字色');

    // 主要表面使用 token，而不是写死的浅色值
    assert.ok(html.includes('--ui-solid-white: var(--surface-1)'), '旧变量名要指向新 token');
    assert.ok(html.includes('color: var(--ink-1)') || html.includes('--text-dark: var(--ink-1)'), '文字要走 ink token');
    assert.ok(html.includes('#pet-input::placeholder'), '占位文案也要用 token');

    // 毛玻璃材质确实用上了
    assert.ok(html.includes('backdrop-filter: var(--material-blur)'), '卡片要有毛玻璃材质');
});

test('气泡重做：助手浅底、用户右对齐主题色、各有小尾巴且正文 14px/1.55', () => {
    const html = readProjectFile('index.html');

    // 助手气泡走表面 token，用户气泡走主题色并右对齐
    assert.match(html, /#assistant-bubble-card\s*\{[^}]*background:\s*var\(--surface-1\)/, '助手气泡应为浅色表面');
    assert.match(html, /#user-bubble-card\s*\{[^}]*align-self:\s*flex-end/, '用户气泡应右对齐');
    assert.match(html, /#user-bubble-card\s*\{[^}]*background:\s*var\(--accent\)/, '用户气泡用主题色');

    // 排版
    assert.match(html, /#bubble-content,[\s\S]*?font-size:\s*13px/, '正文 13px');
    assert.match(html, /#bubble-content,[\s\S]*?line-height:\s*1\.5/, '行高 1.5');
    assert.match(html, /#bubble-content pre\s*\{/, '代码块要有独立样式');
    assert.match(html, /#bubble-content ul,/, '列表要有排版');
});

test('超过 5 行用渐隐 + 展开按钮，而不是滚动条', () => {
    const html = readProjectFile('index.html');
    const source = readProjectFile('renderer/ui.mjs');

    assert.match(html, /#assistant-bubble-card\.is-clamped #bubble-content-wrap\s*\{[^}]*max-height:\s*calc\(1\.5em \* 5\)/, '截断高度应为 5 行');
    assert.match(html, /mask-image:\s*linear-gradient/, '截断要有渐隐');
    const wrapBlock = html.match(/#bubble-content-wrap\s*\{[^}]*\}/)[0];
    assert.ok(!/scrollbar/.test(wrapBlock), '气泡容器不该再依赖滚动条');
    assert.ok(html.includes('id="bubble-expand"'), '要有展开按钮');
    assert.ok(source.includes('updateBubbleClamp'), '要能判断是否截断');
    assert.ok(source.includes("toggleBubbleExpand"), '展开按钮要有行为');
});

test('颜色 token 不能自引用（曾经把 --state-done 写成 var(--state-done)，灯全灭了）', () => {
    const html = readProjectFile('index.html');
    const declarations = [...html.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gim)];

    const selfReferencing = declarations
        .filter(([, name, value]) => value.trim() === `var(${name})`)
        .map(([, name]) => name);

    assert.deepEqual(selfReferencing, [], `这些 token 引用了自己：${selfReferencing.join(', ')}`);
});

test('状态灯在深色模式下也要看得见：灭灯提亮、亮灯加描边和光晕', () => {
    const html = readProjectFile('index.html');

    // 灯的颜色必须是独立 token（不能复用表面色，否则深色下消失）
    for (const token of ['--lamp-off', '--lamp-ring', '--lamp-on', '--lamp-alert', '--lamp-glow-on', '--lamp-glow-alert']) {
        assert.ok(html.includes(`${token}:`), `缺少 ${token}`);
    }
    // 深色模式要覆盖灭灯与描边
    assert.match(html, /prefers-color-scheme: dark\)[\s\S]*?--lamp-off:/, '深色要覆盖灭灯颜色');
    assert.match(html, /prefers-color-scheme: dark\)[\s\S]*?--lamp-ring:/, '深色要覆盖描边');

    // 灯本体要有描边环，亮灯要有光晕
    assert.match(html, /\.work-badge-lamp\s*\{[^}]*box-shadow:\s*0 0 0 1px var\(--lamp-ring\)/, '灯要有描边环');
    assert.match(html, /data-lamp="on"\]\s*\{[^}]*box-shadow:[^}]*var\(--lamp-glow-on\)/, '绿灯要光晕');
    assert.match(html, /data-lamp="alert"\]\s*\{[^}]*box-shadow:[^}]*var\(--lamp-glow-alert\)/, '红灯要光晕');
});

test('主题色气泡上的文字永远是白色，不跟着深浅色反转', () => {
    const html = readProjectFile('index.html');

    assert.match(html, /--on-accent:\s*#ffffff/, '要有独立的 on-accent token');
    assert.match(html, /#user-bubble-card\s*\{[^}]*color:\s*var\(--on-accent\)/, '用户气泡用 on-accent');
    // 深色块里不能把 on-accent 改掉
    const darkBlock = html.match(/@media \(prefers-color-scheme: dark\)[\s\S]*?\n        \}/)[0];
    assert.ok(!/--on-accent:/.test(darkBlock), '深色模式不能覆盖 on-accent');
});

test('顶部平台芯片：3 个 + N 折叠，折叠芯片带胶囊底', () => {
    const html = readProjectFile('index.html');
    const src = readProjectFile('renderer/work-status.mjs');

    assert.match(html, /\.work-badge-agent\.is-overflow\s*\{[^}]*background:/, '折叠芯片要有胶囊底');
    assert.match(html, /\.work-badge-agent-more\s*\{/, '折叠计数要有独立样式');
    assert.ok(src.includes('hiddenNames'), '折叠芯片要能列出被折叠的平台');
    assert.ok(src.includes('item.stale'), '耗时支持卡住警告');
});

test('工作牌以平台分组，任务名使用常规字重并给耗时和状态留出空间', () => {
    const html = readProjectFile('index.html');
    const source = readProjectFile('renderer/work-status.mjs');
    assert.ok(source.includes('for (const item of group.tasks)'));
    for (const field of ['name', 'time', 'state']) assert.ok(source.includes("'agent-task-" + field + "'"));
    assert.match(html, /\.agent-task-heading\s*\{[^}]*position:\s*sticky/);
    assert.match(html, /\.agent-task-name\s*\{[^}]*text-overflow:\s*ellipsis[^}]*font-weight:\s*400/);
    assert.match(html, /\.agent-task\s*\{[^}]*grid-template-columns:[^}]*minmax\(0, 1fr\)/);
});

test('工作牌长列表可上下拖动，刷新保留滚动位置，拖动结束不触发切换应用', () => {
    const html = readProjectFile('index.html');
    const source = readProjectFile('renderer/work-status.mjs');
    assert.match(html, /\.work-badge\.is-multi \.work-badge-list\s*\{[^}]*overflow-y:\s*auto/);
    assert.ok(source.includes('list.setPointerCapture(press.id)'));
    assert.ok(source.includes('Math.abs(dy) < 5'));
    assert.ok(source.includes('list.scrollTop = press.top - dy'));
    assert.ok(source.includes('press.dragging = true'));
    assert.ok(!source.includes('ignoreClick'));
    assert.ok(source.includes('workBadgeList.scrollTop = scroll'));
    for (const end of ['pointerup', 'pointercancel', 'blur', 'lostpointercapture']) {
        assert.ok(source.includes("addEventListener('" + end + "', finish"));
    }
});

test('心跳动画是工作牌底部的横线，沿横向推进一次', () => {
    const html = readProjectFile('index.html');
    const source = readProjectFile('renderer/work-status.mjs');

    const pulse = html.match(/\.work-badge-pulse\s*\{[^}]*\}/)[0];
    assert.match(pulse, /bottom:\s*0/, '贴工作牌底部');
    assert.match(pulse, /left:\s*10px/, '左右留一点边距');
    assert.match(pulse, /right:\s*10px/);
    assert.match(pulse, /height:\s*2px/, '2px 细线');
    assert.match(pulse, /transform-origin:\s*left center/, '从左往右扫');
    assert.ok(!/width:\s*var\(--status-strip-width\)/.test(pulse), '不是左边色条的一部分');
    assert.ok(!/scaleY|mask-image/.test(pulse), '不是纵向扫光');

    const kf = html.match(/@keyframes work-badge-pulse\s*\{[\s\S]*?\n\}/)[0];
    assert.match(kf, /scaleX\(0\)/, '从左边开始');
    assert.match(kf, /scaleX\(1\)/, '扫满整条');

    assert.match(html, /\.work-badge-pulse\.is-pulsing\s*\{[^}]*animation:/, '要有重放动画');
    assert.ok(source.includes('pulseWorkBadge()'), '每次上报要触发心跳');
    assert.ok(source.includes('justFinished'), '任务完成时也要提示一下');
});

test('× 是暂时收起：新任务会再出现；永久关闭走菜单', () => {
    const source = readProjectFile('renderer/work-status.mjs');
    const html = readProjectFile('index.html');

    assert.ok(source.includes('snoozedKeys'), '要记住收起时有哪些活');
    assert.ok(source.includes('shouldShowSnoozedBadge'), '收起后由纯函数判断要不要再露头');
    assert.ok(source.includes('先收起来，有新任务再叫你喵'), '第一次收起要给一句解释');
    assert.ok(html.includes('暂时收起（有新任务会再出现）'), '× 的提示要说明是暂时收起');
});

test('秒数只在任务开始 5 分钟内显示，长任务改按分钟刷新', () => {
    const source = readProjectFile('renderer/work-status.mjs');

    assert.ok(source.includes('needsSecondTicks'), '要有"是否需要秒级刷新"的判断');
    assert.match(source, /needsSecondTicks\(\)\s*\?\s*ELAPSED_REFRESH_MS\s*:\s*15000/, '长任务退回 15 秒刷新');
    assert.match(source, /5 \* 60 \* 1000/, '5 分钟是分界');
});

test('工作牌有独立的日报按钮，隐藏工作牌时才显示输入框旁的备用入口', () => {
    const html = readProjectFile('index.html');
    const card = html.slice(html.indexOf('id="work-badge"'), html.indexOf('id="chat-bubble-container"'));
    assert.match(card, /<button[^>]*id="badge-desk-btn"[^>]*aria-label="打开 AI 工作日报"><span class="report-emoji" aria-hidden="true">📋<\/span>日报<\/button>/);
    assert.match(html, /id="work-desk-btn"[^>]*><span class="report-emoji" aria-hidden="true">📋<\/span>日报<\/button>/);
    assert.ok(card.indexOf('id="badge-desk-btn"') < card.indexOf('id="work-badge-close"'));
    assert.match(html, /#work-badge:not\(\[hidden\]\) ~ .input-box-wrap #work-desk-btn \{ display: none;/);
    assert.match(readProjectFile('renderer/work-status.mjs'), /workBadge.addEventListener\('click'[\s\S]*invoke\('work-desk', 'open'\)/);
});

test('工作牌任务行支持会话跳转和键盘操作，保留收起和侧栏播报', () => {
    const source = readProjectFile('renderer/work-status.mjs');
    const shell = readProjectFile('renderer/ui-shell-events.mjs');
    const html = readProjectFile('index.html');
    const row = source.slice(source.indexOf('for (const item of group.tasks)'), source.indexOf('section.appendChild(row)'));
    assert.ok(row.includes("document.createElement('div')"));
    assert.ok(row.includes("row.setAttribute('aria-label'"));
    assert.match(row, /row.tabIndex = 0/);
    assert.match(row, /role.*button/);
    assert.match(row, /event.key === 'Enter'/);
    assert.match(row, /'work-desk', 'jump'/);
    assert.match(source, /closest\('#work-badge-close, .work-badge-list'\)/);
    assert.doesNotMatch(html, /\.agent-task-state::after|\.work-badge\.has-list:hover/);
    assert.match(html, /is-urgent[^}]*animation/);
    assert.doesNotMatch(shell, /workBadge\.addEventListener|onWorkBadgeClick/);
    assert.ok(shell.includes("workBadgeClose.addEventListener('click'"));
    assert.ok(shell.includes('handlers.onWorkButtonClick()'));
    for (const file of ['main.js', 'preload.js', 'renderer/work-status.mjs', 'renderer/events.mjs']) {
        assert.doesNotMatch(readProjectFile(file), /focus-work-tool|focusWorkTool|handleWorkBadgeClick/, file);
    }
});

test('右键工作牌不会打开菜单，右键蓝宝仍可打开', () => {
    const source = readProjectFile('renderer/events.mjs');
    const globalEvents = source.slice(source.indexOf('function bindGlobalEvents()'), source.indexOf('function bindElementEvents()'));
    const body = new EventTarget();
    const calls = [];
    require('node:vm').runInNewContext(globalEvents + '\nbindGlobalEvents();', {
        document: { body, getElementById: () => new EventTarget() },
        window: new EventTarget(), dismissBubble() {}, retryChat() {},
        ipcRenderer: { send: name => calls.push(name) }
    });
    for (const badge of [true, false]) {
        body.closest = selector => badge && selector === '#work-badge';
        const event = new Event('contextmenu', { cancelable:true });
        body.dispatchEvent(event);
        assert.equal(event.defaultPrevented, true);
        assert.deepEqual(calls, badge ? [] : ['open-context-menu']);
    }
});

test('去掉投影后，各卡片都补上 1px 描边，气泡不再带尾巴', () => {
    const html = readProjectFile('index.html');

    assert.match(html, /\.work-badge\s*\{[\s\S]*?border:\s*1px solid var\(--card-edge\)/, '工作牌要有描边');
    assert.match(html, /#pet-input\s*\{[\s\S]*?border:\s*1\.5px solid var\(--card-edge\)/, '输入框的描边要更粗（1.5px）');
    assert.match(html, /\.btn-apple\s*\{[\s\S]*?border:\s*1px solid var\(--card-edge\)/, '侧栏按钮要有描边');
    assert.match(html, /\.life-system\s*\{[\s\S]*?border:\s*1px solid var\(--card-edge\)/, '精力条卡片要有描边');

    // 尾巴是纯装饰，视觉上没用就整个去掉
    assert.ok(!/#assistant-bubble-card::after/.test(html), '助手气泡不该再有尾巴');
    assert.ok(!/#user-bubble-card::after/.test(html), '用户气泡不该再有尾巴');
});

test('左侧色条用单条 inset 阴影，沿圆角等宽延伸（不随卡片高矮变细）', () => {
    const html = readProjectFile('index.html');
    const badge = html.match(/\.work-badge\s*\{[^}]*\}/)[0];
    const decls = badge.split('\n').filter((l) => !l.trim().startsWith('/*') && !l.includes('*/')).join('\n');

    // inset 阴影会沿 border-radius 内侧走，宽 3px 的带子在弧线处同样保持 3px
    assert.match(decls, /box-shadow:\s*inset var\(--status-strip-width\) 0 0 var\(--status-strip\)/,
        '色条用 inset 阴影画');
    assert.match(decls, /border-radius:\s*var\(--radius-md\)/, '圆角决定弧线');
    assert.match(decls, /padding:[^;]*calc\(var\(--status-strip-width\)/, '左内边距让出色条');

    // 关键：不能把投影拼进来（--shadow-card 是 none 时整条声明会失效、色条会消失）
    assert.ok(!/box-shadow:\s*inset[^;]*,/.test(decls), 'inset 阴影不能和 var(--shadow-card) 拼在一起');

    // 不再用独立元素 / 伪元素 / border-left 画色条
    assert.ok(!/\.work-badge-strip/.test(html), '不再用独立元素');
    assert.ok(!/work-badge::before/.test(html), '不用伪元素');
    assert.ok(!/border-left/.test(decls), '不用 border-left');

    for (const state of ['working', 'waiting', 'done', 'error']) {
        assert.match(html, new RegExp(`work-badge\\[data-state="${state}"\\]\\s*\\{\\s*--status-strip:`), `${state} 要设置色条颜色`);
    }
});

test('窗口比预期窄的时候，工作牌会自动收窄而不是被挤出左边界', () => {
    const html = readProjectFile('index.html');
    const badge = html.match(/\.work-badge\s*\{[^}]*\}/)[0];
    const multi = html.match(/\.work-badge\.is-multi\s*\{[^}]*\}/)[0];

    assert.match(badge, /max-width:\s*calc\(100vw - 44px\)/, '单任务卡片要能收窄');
    assert.match(multi, /max-width:\s*calc\(100vw - 44px\)/, '多任务卡片也要能收窄');
});
