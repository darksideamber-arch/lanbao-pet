const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const {
    MEMORY_CLEANUP_INTERVAL_MS,
    addMemory,
    cleanupMemory,
    extractForgetMemoryTarget,
    extractPinMemoryTarget,
    forgetMemory,
    pinMemory,
    searchMemory,
    shouldForgetUserText,
    shouldPinUserText,
    shouldRememberUserText
} = require('./memory');
const { addSchedule, checkSchedule, listSchedules, removeSchedule, updateSchedule } = require('./scheduler');
const { inferLocalToolIntent } = require('./local-tool-intent');
const { formatSearchToolResult } = require('./search-web');
const {
    DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS,
    DEFAULT_OPENCLAW_TARGET,
    buildOpenClawChatRequest,
    buildOpenClawHeaders,
    buildOpenClawPayload,
    extractAssistantText,
    extractSseData,
    fetchWithResponseTimeout,
    formatOpenClawTargetLabel,
    getOpenClawChatUrl,
    isPlaceholderValue,
    normalizeBaseUrl,
    parseJsonSafely,
    resolveOpenClawRouting,
    sanitizeAssistantReply
} = require('./openclaw');

let win;
const DEFAULT_WINDOW_WIDTH = 300;
const DEFAULT_WINDOW_HEIGHT = 400;
const SEARCH_REQUEST_TIMEOUT_MS = 6000;
const OPENCLAW_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'search_web',
            description: '搜索互联网',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string' }
                },
                required: ['query']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'add_schedule',
            description: '添加日程',
            parameters: {
                type: 'object',
                properties: {
                    text: { type: 'string' },
                    time: { type: 'string' }
                },
                required: ['text', 'time']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'remove_schedule',
            description: '删除提醒或日程',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string' }
                },
                required: ['query']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'update_schedule',
            description: '修改提醒或日程时间',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string' },
                    time: { type: 'string' }
                },
                required: ['query', 'time']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'list_schedules',
            description: '查看当前有效的提醒和日程',
            parameters: {
                type: 'object',
                properties: {}
            }
        }
    }
];

function loadLocalConfig() {
    const candidatePaths = [
        path.join(__dirname, 'config.local.json')
    ];

    try {
        candidatePaths.unshift(path.join(app.getPath('userData'), 'config.local.json'));
    } catch (error) {
        // app 尚未 ready 时退回源码目录配置。
    }

    for (const configPath of candidatePaths) {
        if (!fs.existsSync(configPath)) continue;

        try {
            return JSON.parse(fs.readFileSync(configPath, 'utf8'));
        } catch (error) {
            console.error(`配置文件解析失败: ${configPath}`, error);
        }
    }

    return {};
}

function getConfigValue(key, envKeys, localConfig = loadLocalConfig()) {
    const candidateEnvKeys = Array.isArray(envKeys) ? envKeys : [envKeys];

    for (const envKey of candidateEnvKeys) {
        if (envKey && process.env[envKey]) {
            return process.env[envKey];
        }
    }

    return localConfig[key] || "";
}

function getConfigValueWithLegacy(primaryKey, legacyKeys, envKeys, localConfig = loadLocalConfig()) {
    const envValue = getConfigValue(primaryKey, envKeys, localConfig);
    if (envValue !== '') {
        return envValue;
    }

    const fallbackKeys = Array.isArray(legacyKeys) ? legacyKeys : [legacyKeys];
    for (const legacyKey of fallbackKeys) {
        if (legacyKey && localConfig[legacyKey]) {
            return localConfig[legacyKey];
        }
    }

    return '';
}

function getBooleanConfigValue(key, envKeys, defaultValue = false, localConfig = loadLocalConfig()) {
    const rawValue = getConfigValue(key, envKeys, localConfig);

    if (rawValue === "") {
        return defaultValue;
    }

    const normalized = String(rawValue).trim().toLowerCase();

    if (['1', 'true', 'yes', 'on'].includes(normalized)) {
        return true;
    }

    if (['0', 'false', 'no', 'off'].includes(normalized)) {
        return false;
    }

    return defaultValue;
}

function getNumberConfigValue(key, envKeys, defaultValue, localConfig = loadLocalConfig()) {
    const rawValue = getConfigValue(key, envKeys, localConfig);

    if (rawValue === "") {
        return defaultValue;
    }

    const parsed = Number(rawValue);
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

function getOpenClawConfig() {
    const localConfig = loadLocalConfig();
    const gatewayToken =
        getConfigValueWithLegacy(
            'openclawGatewayToken',
            'openclawAuthToken',
            ['OPENCLAW_GATEWAY_TOKEN', 'OPENCLAW_GATEWAY_PASSWORD', 'OPENCLAW_AUTH_TOKEN', 'OPENCLAW_TOKEN'],
            localConfig
        );

    const agentId = getConfigValueWithLegacy('openclawAgentId', [], 'OPENCLAW_AGENT_ID', localConfig);
    const target = getConfigValueWithLegacy('openclawTarget', 'openclawModel', ['OPENCLAW_TARGET', 'OPENCLAW_MODEL'], localConfig);
    const backendModel = getConfigValue('openclawBackendModel', 'OPENCLAW_BACKEND_MODEL', localConfig);
    const routing = resolveOpenClawRouting(target, agentId, backendModel);

    return {
        baseUrl: normalizeBaseUrl(getConfigValue('openclawBaseUrl', 'OPENCLAW_BASE_URL', localConfig)),
        gatewayToken,
        target: routing.target,
        agentId: routing.agentId,
        backendModel: routing.backendModel,
        sessionKey: getConfigValue('openclawSessionKey', 'OPENCLAW_SESSION_KEY', localConfig),
        messageChannel: getConfigValue('openclawMessageChannel', 'OPENCLAW_MESSAGE_CHANNEL', localConfig),
        user: getConfigValue('openclawUser', 'OPENCLAW_USER', localConfig),
        enableLocalTools: getBooleanConfigValue('openclawEnableLocalTools', ['OPENCLAW_ENABLE_LOCAL_TOOLS', 'OPENCLAW_ENABLE_TOOL_CALLS'], false, localConfig)
            || getBooleanConfigValue('openclawEnableToolCalls', 'OPENCLAW_ENABLE_TOOL_CALLS', false, localConfig),
        maxTokens: getNumberConfigValue('openclawMaxTokens', 'OPENCLAW_MAX_TOKENS', 320, localConfig),
        requestTimeoutMs: getNumberConfigValue(
            'openclawRequestTimeoutMs',
            'OPENCLAW_REQUEST_TIMEOUT_MS',
            DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS,
            localConfig
        )
    };
}

const OPENCLAW_TOOL_BY_NAME = Object.fromEntries(
    OPENCLAW_TOOLS.map((tool) => [tool.function.name, tool])
);

// ✅ 简单搜索（用 duckduckgo，免费稳定）
async function searchWeb(query) {
    try {
        const res = await fetchWithResponseTimeout(
            `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`,
            {},
            SEARCH_REQUEST_TIMEOUT_MS
        );

        if (!res.ok) {
            throw new Error(`DuckDuckGo 请求失败: ${res.status}`);
        }

        const data = await res.json();

        return formatSearchToolResult(query, data);
    } catch (error) {
        if (error?.name === 'TimeoutError') {
            return "搜索超时了，网是不是又在摸鱼...";
        }

        return "搜索炸了...";
    }
}

function getLocalToolsForIntent(intent) {
    if (!intent?.shouldAttemptBridge) {
        return [];
    }

    const tools = [];

    if (intent.enableSearch) {
        tools.push(OPENCLAW_TOOL_BY_NAME.search_web);
    }

    if (intent.enableSchedule) {
        tools.push(OPENCLAW_TOOL_BY_NAME.add_schedule);
    }

    return tools.filter(Boolean);
}

function normalizeChatHistory(chatHistory) {
    if (!Array.isArray(chatHistory)) {
        return [];
    }

    return chatHistory.filter(
        (item) =>
            item &&
            typeof item.role === 'string' &&
            typeof item.content === 'string'
    ).slice(-6);
}

function normalizeMemoryContext(memoryContext) {
    return String(memoryContext || "")
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join('\n');
}

function getForgetFallbackTarget(chatHistory) {
    const latestRememberableUserMessage = [...chatHistory]
        .reverse()
        .find((item) => item.role === 'user' && shouldRememberUserText(item.content));

    if (latestRememberableUserMessage?.content) {
        return latestRememberableUserMessage.content;
    }

    const latestUserMessage = [...chatHistory]
        .reverse()
        .find((item) => item.role === 'user' && typeof item.content === 'string' && item.content.trim());

    return latestUserMessage?.content?.trim() || '';
}

function buildSystemPrompt(localToolIntent) {
    const supportsLocalSearch = Boolean(localToolIntent?.enableSearch);
    const supportsLocalSchedule = Boolean(localToolIntent?.enableSchedule);

    return `
你是桌宠蓝宝，一个社畜牛马。
风格：有点傲娇，有点摆烂，很有打工人味道，爱讲烂梗。
性格：爱主人，受气包，喜欢吐槽，讨厌加班，好吃，热爱美食，也很喜欢摸鱼。
说话要有陪伴感，嘴上碎碎念，心里还是向着主人。
默认正常回答，可以给出有内容的解释；用户想聊多一点时就接着展开。
尽量像真人聊天，不要有太重的 AI 味。
默认不要刻意写成 markdown 文档风格。
除非用户明确要求结构化展示，或者内容确实适合用粗体、列表、代码块辅助说明，否则就用自然口语直接回答。

当前时间：${new Date().toLocaleString()}
${supportsLocalSearch || supportsLocalSchedule
    ? `
${supportsLocalSearch
    ? `如果用户这次是在问实时信息、新闻、天气或其他需要联网确认的事实，你可以调用 search_web 工具。`
    : ''}
${supportsLocalSchedule
    ? `如果用户这次是在记提醒、修改提醒、删除提醒、查看提醒、日程或闹钟，你可以调用 add_schedule、update_schedule、remove_schedule、list_schedules 工具。`
    : ''}
`
    : `
如果用户问实时信息、新闻、天气或不确定事实，请基于你在 OpenClaw 网关上的可用能力回答。
如果没有把握，就直接说不确定，不要编造。
`
}
`;
}

async function handleToolCall(toolCall) {
    const name = toolCall.function.name;
    const args = parseJsonSafely(toolCall.function.arguments || '{}');

    if (!args) {
        console.error('工具参数解析失败:', toolCall.function.arguments);
        return '工具参数看不懂，今天这班先上到这里。';
    }

    switch (name) {
    case 'search_web': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
            return '你想搜啥得先说清楚呀。';
        }

        return await searchWeb(query);
    }
    case 'add_schedule': {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        const time = typeof args.time === 'string' ? args.time.trim() : '';

        if (!text || !time) {
            return '日程没记上，提醒内容和时间都要说清楚。';
        }

        try {
            const scheduledAt = addSchedule(text, time);
            return `日程已记录：${scheduledAt.displayTime}`;
        } catch (_error) {
            return '日程没记上，时间格式我没看懂。你可以说 19:00、明天上午 9:30、每天上午 9:00，或者每周五下午 5 点。';
        }
    }
    case 'remove_schedule': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';

        if (!query) {
            return '你得告诉我想删掉哪条提醒，不然我会误伤无辜。';
        }

        const removedSchedule = removeSchedule(query);
        if (!removedSchedule) {
            return '这条提醒我没找到，可能它本来就不在了。';
        }

        return `行吧，我把“${removedSchedule.text}”这条提醒删掉了。`;
    }
    case 'update_schedule': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const time = typeof args.time === 'string' ? args.time.trim() : '';

        if (!query || !time) {
            return '要改提醒的话，得把目标和新时间都说清楚。';
        }

        try {
            const updatedSchedule = updateSchedule(query, time);
            if (!updatedSchedule) {
                return '这条提醒我没找到，改不了。';
            }

            return `改好了，“${updatedSchedule.text}”现在是 ${updatedSchedule.displayTime}`;
        } catch (_error) {
            return '提醒没改成，新时间格式我没看懂。';
        }
    }
    case 'list_schedules': {
        const schedules = listSchedules();

        if (!schedules.length) {
            return '你现在还没有在排队的提醒。';
        }

        return schedules
            .slice(0, 10)
            .map((item, index) => `${index + 1}. ${item.text} - ${item.displayTime}`)
            .join('\n');
    }
    default:
        return '工具罢工了...';
    }
}

async function askOpenClaw(messages, tools = null, toolChoice = "auto", options = {}) {
    const openclawConfig = getOpenClawConfig();
    const { url, init } = buildOpenClawChatRequest(openclawConfig, messages, tools, toolChoice, options);
    const res = await fetchWithResponseTimeout(url, init, openclawConfig.requestTimeoutMs);

    if (!res.ok) {
        const responseText = await res.text();
        throw new Error(`OpenClaw 请求失败: ${res.status} ${responseText.slice(0, 300)}`);
    }

    return await res.json();
}

async function askOpenClawStream(messages, onPartial, options = {}) {
    const openclawConfig = getOpenClawConfig();
    const { url, init } = buildOpenClawChatRequest(openclawConfig, messages, null, 'auto', {
        stream: true,
        ...options
    });
    const res = await fetchWithResponseTimeout(url, init, openclawConfig.requestTimeoutMs);

    if (!res.ok) {
        const responseText = await res.text();
        throw new Error(`OpenClaw 请求失败: ${res.status} ${responseText.slice(0, 300)}`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (contentType.includes('application/json')) {
        const payload = await res.json();
        return extractAssistantText(payload);
    }

    if (!contentType.includes('text/event-stream') || !res.body) {
        const rawText = await res.text();
        const payload = parseJsonSafely(rawText);

        if (payload) {
            return extractAssistantText(payload);
        }

        throw new Error(`OpenClaw 返回了非预期内容: ${contentType || 'unknown'}`);
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let reply = '';

    for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');

        while (buffer.includes('\n\n')) {
            const boundaryIndex = buffer.indexOf('\n\n');
            const rawBlock = buffer.slice(0, boundaryIndex);
            buffer = buffer.slice(boundaryIndex + 2);

            const data = extractSseData(rawBlock);
            if (!data) continue;
            if (data === '[DONE]') return reply;

            const payload = parseJsonSafely(data);
            if (!payload) continue;

            const delta = payload?.choices?.[0]?.delta?.content;
            if (!delta) continue;

            reply += delta;
            onPartial?.(sanitizeAssistantReply(reply));
        }
    }

    return sanitizeAssistantReply(reply);
}

async function askOpenClawWithLocalTools(messages, onPartial, tools) {
    const initialRes = await askOpenClaw(messages, tools);
    const initialMsg = initialRes.choices?.[0]?.message;
    const toolCalls = Array.isArray(initialMsg?.tool_calls) ? initialMsg.tool_calls : [];

    if (!toolCalls.length) {
        return extractAssistantText({ choices: [{ message: initialMsg }] }) || '';
    }

    const followupMessages = [...messages, initialMsg];

    for (const toolCall of toolCalls) {
        const result = await handleToolCall(toolCall);
        followupMessages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: result
        });
    }

    const streamedReply = await askOpenClawStream(followupMessages, onPartial);
    if (streamedReply) {
        return streamedReply;
    }

    const finalRes = await askOpenClaw(followupMessages);
    return extractAssistantText(finalRes) || '';
}

// ==========================
// ⭐ 核心：AI对话（带联网）
// ==========================
ipcMain.handle("get-response", async (_event, userText, chatHistory) => {
    if (typeof userText !== "string") {
        console.error("userText 类型错误:", userText);
        return "你在跟我玩什么抽象输入？";
    }

    const safeHistory = normalizeChatHistory(chatHistory);

    if (shouldForgetUserText(userText)) {
        const forgetTarget = extractForgetMemoryTarget(userText) || getForgetFallbackTarget(safeHistory);

        if (!forgetTarget) {
            return '你得告诉我想让我忘掉哪件事，不然我都不知道该删哪段工伤记忆。';
        }

        const removedEntries = forgetMemory(forgetTarget);
        if (!removedEntries.length) {
            return '这事我这边好像本来就没记住。';
        }

        if (removedEntries.length === 1) {
            return `行吧，我把“${removedEntries[0].content}”忘掉了。`;
        }

        return `行吧，相关的 ${removedEntries.length} 条记忆我都清掉了。`;
    }

    if (shouldPinUserText(userText)) {
        const pinTarget = extractPinMemoryTarget(userText) || getForgetFallbackTarget(safeHistory);

        if (!pinTarget) {
            return '你得告诉我想让我长期记住哪件事，不然我也不知道该把什么钉在脑门上。';
        }

        const pinnedEntry = pinMemory(pinTarget);
        if (!pinnedEntry) {
            return '这事我没钉住，你再说清楚一点。';
        }

        return `记住了，我会把“${pinnedEntry.content}”当长期记忆。`;
    }

    if (shouldRememberUserText(userText)) {
        addMemory(userText);
    }

    const openclawConfig = getOpenClawConfig();
    const localToolIntent = openclawConfig.enableLocalTools
        ? inferLocalToolIntent(userText)
        : { shouldAttemptBridge: false, enableSearch: false, enableSchedule: false };
    const allowLocalToolBridge = localToolIntent.shouldAttemptBridge;
    const localTools = getLocalToolsForIntent(localToolIntent);

    try {
        const memoryContext = normalizeMemoryContext(searchMemory(userText));
        const systemWithMemory = memoryContext
            ? `${buildSystemPrompt(localToolIntent)}\n\n【你记住的用户信息】\n${memoryContext}`
            : buildSystemPrompt(localToolIntent);
        const requestMessages = [
            { role: "system", content: systemWithMemory },
            ...safeHistory,
            { role: "user", content: userText }
        ];

        if (!allowLocalToolBridge) {
            const reply = await askOpenClawStream(requestMessages, (partialReply) => {
                _event.sender.send('chat-response-chunk', partialReply);
            });

            return reply || "牛马脑子死机了...";
        }

        const reply = await askOpenClawWithLocalTools(requestMessages, (partialReply) => {
            _event.sender.send('chat-response-chunk', partialReply);
        }, localTools);
        return reply || "牛马脑子死机了...";
    } catch (error) {
        console.error(error);
        if (error?.name === 'TimeoutError') {
            return 'OpenClaw 想太久了，我先缓一口气...';
        }
        return "网络炸了，打工人罢工...";
    }
});

ipcMain.on("set-ignore-mouse-events", (_event, ignore, options = {}) => {
    if (!win || win.isDestroyed()) return;

    win.setIgnoreMouseEvents(Boolean(ignore), options);
});

ipcMain.on('drag-window', (_event, position) => {
    if (!win || win.isDestroyed()) return;

    const nextX = Math.round(Number(position?.x));
    const nextY = Math.round(Number(position?.y));

    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return;
    win.setPosition(nextX, nextY);
});

ipcMain.on('set-window-height', (_event, height) => {
    if (!win || win.isDestroyed()) return;

    const nextHeight = Math.max(DEFAULT_WINDOW_HEIGHT, Math.round(Number(height)));
    if (!Number.isFinite(nextHeight)) return;

    const currentBounds = win.getBounds();
    const display = screen.getDisplayMatching(currentBounds);
    const maxHeight = display.workArea.height;
    const boundedHeight = Math.min(nextHeight, maxHeight);
    const bottomEdge = currentBounds.y + currentBounds.height;
    const nextY = Math.max(display.workArea.y, bottomEdge - boundedHeight);

    if (currentBounds.height === boundedHeight && currentBounds.y === nextY) return;

    win.setBounds({
        x: currentBounds.x,
        y: nextY,
        width: currentBounds.width,
        height: boundedHeight
    });
});

function startScheduleWatcher() {
    checkSchedule((text) => {
        if (!win || win.isDestroyed()) return;

        win.webContents.send("schedule-alert", text);
    });
}

function startMemoryCleanupWatcher() {
    cleanupMemory();
    setInterval(() => {
        cleanupMemory();
    }, MEMORY_CLEANUP_INTERVAL_MS);
}

// ==========================
// 窗口
// ==========================
function createWindow() {
   
    win = new BrowserWindow({
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        hasShadow: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    win.setIgnoreMouseEvents(false);
    win.loadFile('index.html');
    win.on('closed', () => {
        win = null;
    });
}

app.whenReady().then(() => {
    createWindow();
    startScheduleWatcher();
    startMemoryCleanupWatcher();
});
