const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { addMemory, searchMemory } = require('./memory');
const { addSchedule, checkSchedule } = require('./scheduler');

let win;
const DEFAULT_WINDOW_WIDTH = 300;
const DEFAULT_WINDOW_HEIGHT = 400;

const OPENCLAW_API_PATH = '/v1';
const OPENCLAW_CHAT_PATH = `${OPENCLAW_API_PATH}/chat/completions`;
const OPENCLAW_MODELS_PATH = `${OPENCLAW_API_PATH}/models`;
const OPENCLAW_CHAT_SUFFIX = '/chat/completions';
const OPENCLAW_MODELS_SUFFIX = '/models';
const MEMORY_HINT_KEYWORDS = ['我喜欢', '我讨厌', '我是', '我叫'];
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

function isPlaceholderValue(value) {
    return /^YOUR_[A-Z0-9_]+$/i.test(String(value || "").trim());
}

function normalizeBaseUrl(baseUrl) {
    const raw = String(baseUrl || "").trim().replace(/\/+$/, '');

    if (!raw) return "";

    if (/^https?:\/\//i.test(raw)) {
        return raw;
    }

    return `http://${raw}`;
}

function getOpenClawChatUrl(baseUrl) {
    if (baseUrl.endsWith(OPENCLAW_CHAT_PATH)) {
        return baseUrl;
    }

    return `${getOpenClawApiRoot(baseUrl)}${OPENCLAW_CHAT_SUFFIX}`;
}

function getOpenClawApiRoot(baseUrl) {
    if (baseUrl.endsWith(OPENCLAW_CHAT_PATH)) {
        return baseUrl.slice(0, -OPENCLAW_CHAT_SUFFIX.length);
    }

    if (baseUrl.endsWith(OPENCLAW_API_PATH)) {
        return baseUrl;
    }

    return `${baseUrl}${OPENCLAW_API_PATH}`;
}

function getOpenClawModelsUrl(baseUrl) {
    return `${getOpenClawApiRoot(baseUrl)}${OPENCLAW_MODELS_SUFFIX}`;
}

function getOpenClawConfig() {
    const localConfig = loadLocalConfig();
    const authToken =
        getConfigValue(
            'openclawAuthToken',
            ['OPENCLAW_AUTH_TOKEN', 'OPENCLAW_TOKEN', 'OPENCLAW_GATEWAY_TOKEN', 'OPENCLAW_GATEWAY_PASSWORD'],
            localConfig
        );

    const agentId = getConfigValue('openclawAgentId', 'OPENCLAW_AGENT_ID', localConfig);
    const model = getConfigValue('openclawModel', 'OPENCLAW_MODEL', localConfig);

    return {
        baseUrl: normalizeBaseUrl(getConfigValue('openclawBaseUrl', 'OPENCLAW_BASE_URL', localConfig)),
        authToken,
        model: model || (agentId ? `openclaw/${agentId}` : 'openclaw/default'),
        backendModel: getConfigValue('openclawBackendModel', 'OPENCLAW_BACKEND_MODEL', localConfig),
        sessionKey: getConfigValue('openclawSessionKey', 'OPENCLAW_SESSION_KEY', localConfig),
        messageChannel: getConfigValue('openclawMessageChannel', 'OPENCLAW_MESSAGE_CHANNEL', localConfig),
        user: getConfigValue('openclawUser', 'OPENCLAW_USER', localConfig),
        enableToolCalls: getBooleanConfigValue('openclawEnableToolCalls', 'OPENCLAW_ENABLE_TOOL_CALLS', false, localConfig),
        maxTokens: getNumberConfigValue('openclawMaxTokens', 'OPENCLAW_MAX_TOKENS', 320, localConfig)
    };
}

// ✅ 简单搜索（用 duckduckgo，免费稳定）
async function searchWeb(query) {
    try {
        const res = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json`);

        if (!res.ok) {
            throw new Error(`DuckDuckGo 请求失败: ${res.status}`);
        }

        const data = await res.json();

        return data.AbstractText || data.Heading || "没搜到啥有用的情报...";
    } catch (_error) {
        return "搜索炸了...";
    }
}

function buildOpenClawHeaders(openclawConfig, includeJsonContentType = true) {
    const headers = {
        Authorization: `Bearer ${openclawConfig.authToken}`
    };

    if (includeJsonContentType) {
        headers['Content-Type'] = 'application/json';
    }

    if (openclawConfig.backendModel) {
        headers['x-openclaw-model'] = openclawConfig.backendModel;
    }

    if (openclawConfig.sessionKey) {
        headers['x-openclaw-session-key'] = openclawConfig.sessionKey;
    }

    if (openclawConfig.messageChannel) {
        headers['x-openclaw-message-channel'] = openclawConfig.messageChannel;
    }

    return headers;
}

function buildOpenClawPayload(openclawConfig, messages, tools = null, toolChoice = 'auto', options = {}) {
    const payload = {
        model: openclawConfig.model,
        messages
    };

    if (typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
        payload.max_tokens = Math.round(options.maxTokens);
    }

    if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
        payload.temperature = options.temperature;
    }

    if (typeof options.stream === 'boolean') {
        payload.stream = options.stream;
    }

    if (openclawConfig.user) {
        payload.user = openclawConfig.user;
    }

    if (openclawConfig.enableToolCalls && Array.isArray(tools) && tools.length > 0) {
        payload.tools = tools;
        payload.tool_choice = toolChoice;
    }

    return payload;
}

function parseJsonSafely(rawText) {
    try {
        return JSON.parse(rawText);
    } catch (_error) {
        return null;
    }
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

function shouldRememberUserText(userText) {
    return MEMORY_HINT_KEYWORDS.some((keyword) => userText.includes(keyword));
}

function buildSystemPrompt(supportsLocalToolCalls) {
    return `
你是桌宠蓝宝，一个嘴硬心软的社畜桌宠。
说话像打工人吐槽，带一点毒舌和烂梗，但别空泛。
默认正常回答，可以给出有内容的解释；用户想聊多一点时就接着展开。

当前时间：${new Date().toLocaleString()}
${supportsLocalToolCalls
    ? `
如果用户问：
- 实时信息
- 新闻
- 天气
- 不确定事实

你可以调用 search_web 工具。
如果用户明确要你记日程或提醒，也可以调用 add_schedule 工具。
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
    case 'search_web':
        return await searchWeb(args.query);
    case 'add_schedule': {
        const scheduledAt = addSchedule(args.text, args.time);
        return `日程已记录：${scheduledAt.displayTime}`;
    }
    default:
        return '工具罢工了...';
    }
}

// ✅ OpenClaw 请求
async function askOpenClaw(messages, tools = null, toolChoice = "auto", options = {}) {
    const openclawConfig = getOpenClawConfig();

    if (!openclawConfig.baseUrl) {
        throw new Error("未配置 OpenClaw 服务地址");
    }

    if (!openclawConfig.authToken || isPlaceholderValue(openclawConfig.authToken)) {
        throw new Error("未配置 OpenClaw 鉴权 token");
    }

    const res = await fetch(getOpenClawChatUrl(openclawConfig.baseUrl), {
        method: "POST",
        headers: buildOpenClawHeaders(openclawConfig),
        body: JSON.stringify(buildOpenClawPayload(openclawConfig, messages, tools, toolChoice, {
            maxTokens: openclawConfig.maxTokens,
            ...options
        }))
    });

    if (!res.ok) {
        const responseText = await res.text();
        throw new Error(`OpenClaw 请求失败: ${res.status} ${responseText.slice(0, 300)}`);
    }

    return await res.json();
}

function extractAssistantText(payload) {
    const message = payload?.choices?.[0]?.message;

    if (typeof message?.content === 'string') {
        return message.content;
    }

    if (Array.isArray(message?.content)) {
        return message.content
            .map((part) => (part?.type === 'text' ? part.text : ''))
            .filter(Boolean)
            .join('');
    }

    return '';
}

function extractSseData(block) {
    return block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
        .trim();
}

async function askOpenClawStream(messages, onPartial, options = {}) {
    const openclawConfig = getOpenClawConfig();

    if (!openclawConfig.baseUrl) {
        throw new Error('未配置 OpenClaw 服务地址');
    }

    if (!openclawConfig.authToken || isPlaceholderValue(openclawConfig.authToken)) {
        throw new Error('未配置 OpenClaw 鉴权 token');
    }

    const res = await fetch(getOpenClawChatUrl(openclawConfig.baseUrl), {
        method: 'POST',
        headers: buildOpenClawHeaders(openclawConfig),
        body: JSON.stringify(buildOpenClawPayload(openclawConfig, messages, null, 'auto', {
            maxTokens: openclawConfig.maxTokens,
            stream: true,
            ...options
        }))
    });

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
            onPartial?.(reply);
        }
    }

    return reply;
}

async function checkOpenClawHealth() {
    const openclawConfig = getOpenClawConfig();

    if (!openclawConfig.baseUrl) {
        return {
            ok: false,
            message: 'OpenClaw 未配置地址，先填 config.local.json。'
        };
    }

    if (!openclawConfig.authToken || isPlaceholderValue(openclawConfig.authToken)) {
        return {
            ok: false,
            message: 'OpenClaw 未配置鉴权 token。'
        };
    }

    const verifyChatEndpoint = async (fallbackReason = '') => {
        try {
            const res = await fetch(getOpenClawChatUrl(openclawConfig.baseUrl), {
                method: 'POST',
                headers: buildOpenClawHeaders(openclawConfig),
                body: JSON.stringify(buildOpenClawPayload(
                    openclawConfig,
                    [{ role: 'user', content: 'ping' }],
                    null,
                    'auto',
                    { stream: false, maxTokens: 8, temperature: 0 }
                )),
                signal: AbortSignal.timeout(5000)
            });

            if (!res.ok) {
                const text = await res.text();
                return {
                    ok: false,
                    message: `${fallbackReason}聊天接口也失败了：${res.status}${text ? ` ${text.slice(0, 80)}` : ''}`.trim()
                };
            }

            const payload = await res.json();
            const hasChoices = Array.isArray(payload?.choices) && payload.choices.length > 0;

            if (!hasChoices) {
                return {
                    ok: false,
                    message: `${fallbackReason}聊天接口返回了非预期内容。`.trim()
                };
            }

            return {
                ok: true,
                message: fallbackReason
                    ? `OpenClaw 已连上，当前目标：${openclawConfig.model}（已通过聊天接口验证）`
                    : `OpenClaw 已连上，当前目标：${openclawConfig.model}`
            };
        } catch (error) {
            return {
                ok: false,
                message: `${fallbackReason}聊天接口验证失败：${error.name === 'TimeoutError' ? '连接超时' : error.message}`.trim()
            };
        }
    };

    try {
        const res = await fetch(getOpenClawModelsUrl(openclawConfig.baseUrl), {
            method: 'GET',
            headers: buildOpenClawHeaders(openclawConfig, false),
            signal: AbortSignal.timeout(4000)
        });

        if (!res.ok) {
            const text = await res.text();
            return await verifyChatEndpoint(`模型列表接口返回 ${res.status}${text ? ` ${text.slice(0, 80)}` : ''}，`);
        }

        const contentType = res.headers.get('content-type') || '';
        const rawText = await res.text();
        const payload = parseJsonSafely(rawText);

        if (!payload || !Array.isArray(payload?.data)) {
            const looksLikeHtml = rawText.trim().startsWith('<') || /<html/i.test(rawText);

            if (looksLikeHtml) {
                return await verifyChatEndpoint('/v1/models 当前返回控制台页面，');
            }

            return await verifyChatEndpoint(`模型列表接口返回了非预期内容：${contentType || 'unknown'}，`);
        }

        const modelIds = Array.isArray(payload?.data)
            ? payload.data.map((item) => item?.id).filter(Boolean)
            : [];

        return {
            ok: true,
            message: `OpenClaw 已连上，当前目标：${openclawConfig.model}`,
            modelIds
        };
    } catch (error) {
        console.error('OpenClaw 模型列表自检失败，尝试回退到聊天接口:', error);
        return await verifyChatEndpoint(`模型列表探测失败：${error.name === 'TimeoutError' ? '连接超时' : error.message}，`);
    }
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

    if (shouldRememberUserText(userText)) {
        addMemory(userText);
    }

    const openclawConfig = getOpenClawConfig();
    const supportsLocalToolCalls = openclawConfig.enableToolCalls;

    try {
        const memoryContext = normalizeMemoryContext(searchMemory(userText));
        const systemWithMemory = memoryContext
            ? `${buildSystemPrompt(supportsLocalToolCalls)}\n\n【你记住的用户信息】\n${memoryContext}`
            : buildSystemPrompt(supportsLocalToolCalls);
        const requestMessages = [
            { role: "system", content: systemWithMemory },
            ...safeHistory,
            { role: "user", content: userText }
        ];

        if (!supportsLocalToolCalls) {
            const reply = await askOpenClawStream(requestMessages, (partialReply) => {
                _event.sender.send('chat-response-chunk', partialReply);
            });

            return reply || "牛马脑子死机了...";
        }

        const tools = OPENCLAW_TOOLS;
        let res = await askOpenClaw(requestMessages, tools);

        let msg = res.choices?.[0]?.message;

        if (supportsLocalToolCalls && msg?.tool_calls) {
            const toolCall = msg.tool_calls[0];
            const result = await handleToolCall(toolCall);
            const finalRes = await askOpenClaw([
                { role: "system", content: systemWithMemory },
                ...safeHistory,
                { role: "user", content: userText },
                msg,
                {
                    role: "tool",
                    tool_call_id: toolCall.id,
                    content: result
                }
            ]);

            msg = finalRes.choices?.[0]?.message;
        }

        return extractAssistantText({ choices: [{ message: msg }] }) || "牛马脑子死机了...";
    } catch (error) {
        console.error(error);
        return "网络炸了，打工人罢工...";
    }
});


// ==========================
// ⭐ 每日简报（真实联网）
// ==========================
ipcMain.handle("get-daily-brief", async (event) => {
    try {
        const tanshuApiKey = getConfigValue('tanshuApiKey', 'TANSHU_API_KEY');

        if (!tanshuApiKey) {
            return "还没配置探数 API Key，先在环境变量或 config.local.json 里补上。";
        }

        event.sender.send("daily-brief-status", "正在抓新闻，牛马先翻翻互联网...");

        // 1️⃣ 调用探数新闻 API
        const type = "头条"; // 可换成不同频道，比如 "国内","国际","科技"
        const num = 5;      // 想要抓取的新闻条数

        const url = `https://api.tanshuapi.com/api/toutiao/v1/index?key=${tanshuApiKey}&type=${encodeURIComponent(type)}&num=${num}`;
        const res = await fetch(url);

        if (!res.ok) {
            throw new Error(`探数请求失败: ${res.status}`);
        }

        const newsJson = await res.json();

        if (!newsJson || newsJson.code !== 1 || !newsJson.data?.list) {
            return "今天没抓到新闻，可能接口暂时出问题了。";
        }

        // 组装新闻摘要
        const newsArray = newsJson.data.list.map(item => {
            // 取标题 + 来源 + 简要内容
            return `【${item.title}】\n来源：${item.src}\n摘要：${item.content || ""}`;
        });

        const newsCombined = newsArray.join("\n\n");

        event.sender.send("daily-brief-status", "新闻抓到了，正在让蓝宝阴阳怪气地总结...");

        // 2️⃣ 让 OpenClaw 生成打工人吐槽简报
        const prompt = `
你是桌宠蓝宝，一个社畜牛马。
风格：毒舌 + 摆烂 + 打工人。
请根据下面的新闻列表生成一份今日摸鱼简报，每条简报带点吐槽风格：
${newsCombined}
        `;

        const resOpenClaw = await askOpenClaw([
            { role: "system", content: prompt },
            { role: "user", content: "生成今日新闻简报" }
        ]);

        return resOpenClaw.choices?.[0]?.message?.content || "牛马脑子短路啦...";
    } catch (err) {
        console.error(err);
        return "AI也救不了拔网线...";
    }
});

ipcMain.handle('check-openclaw-health', checkOpenClawHealth);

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

function sendToWindow(channel, ...args) {
    if (!win || win.isDestroyed()) return;

    win.webContents.send(channel, ...args);
}

function startScheduleWatcher() {
    checkSchedule((text) => {
        sendToWindow("schedule-alert", text);
    });
}

async function runStartupHealthChecks() {
    const status = await checkOpenClawHealth();
    sendToWindow('openclaw-status', status);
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
    win.webContents.once('did-finish-load', () => {
        setTimeout(runStartupHealthChecks, 1200);
    });
    win.on('closed', () => {
        win = null;
    });
}

app.whenReady().then(() => {
    createWindow();
    startScheduleWatcher();
});
