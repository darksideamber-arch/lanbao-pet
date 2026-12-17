const DEFAULT_OPENCLAW_TARGET = 'openclaw/default';
const DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS = 20000;
const OPENCLAW_API_PATH = '/v1';
const OPENCLAW_CHAT_PATH = `${OPENCLAW_API_PATH}/chat/completions`;
const OPENCLAW_CHAT_SUFFIX = '/chat/completions';

function isPlaceholderValue(value) {
    return /^YOUR_[A-Z0-9_]+$/i.test(String(value || '').trim());
}

function normalizeBaseUrl(baseUrl) {
    const raw = String(baseUrl || '').trim().replace(/\/+$/, '');

    if (!raw) return '';

    if (/^https?:\/\//i.test(raw)) {
        return raw;
    }

    return `http://${raw}`;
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

function getOpenClawChatUrl(baseUrl) {
    if (baseUrl.endsWith(OPENCLAW_CHAT_PATH)) {
        return baseUrl;
    }

    return `${getOpenClawApiRoot(baseUrl)}${OPENCLAW_CHAT_SUFFIX}`;
}

function normalizeOpenClawTarget(rawModel) {
    const value = String(rawModel || '').trim();

    if (!value) return '';
    if (value === 'openclaw') return DEFAULT_OPENCLAW_TARGET;
    if (value.startsWith('openclaw/')) return value;
    if (value.startsWith('openclaw:')) return `openclaw/${value.slice('openclaw:'.length)}`;
    if (value.startsWith('agent:')) return `openclaw/${value.slice('agent:'.length)}`;

    return '';
}

function getAgentIdFromTarget(target) {
    if (!target.startsWith('openclaw/')) return '';

    const agentId = target.slice('openclaw/'.length);
    return agentId && agentId !== 'default' ? agentId : '';
}

function resolveOpenClawRouting(rawModel, rawAgentId, rawBackendModel) {
    const configuredModel = String(rawModel || '').trim();
    const configuredAgentId = String(rawAgentId || '').trim();
    let backendModel = String(rawBackendModel || '').trim();
    let target = normalizeOpenClawTarget(configuredModel);

    if (!target) {
        if (configuredModel && !backendModel) {
            backendModel = configuredModel;
        }

        target = configuredAgentId ? `openclaw/${configuredAgentId}` : DEFAULT_OPENCLAW_TARGET;
    }

    return {
        target,
        agentId: configuredAgentId || getAgentIdFromTarget(target),
        backendModel
    };
}

function formatOpenClawTargetLabel(openclawConfig) {
    return openclawConfig.backendModel
        ? `${openclawConfig.target} -> ${openclawConfig.backendModel}`
        : openclawConfig.target;
}

async function fetchWithResponseTimeout(url, init, timeoutMs, consume = res => res, idleMs = 0) {
    const controller = new AbortController();
    const mergedInit = { ...init, signal: controller.signal };
    const upstreamSignal = init?.signal;
    let timedOut = false;
    let timeoutId = null;
    let idleTimer;
    function resetIdleTimeout() {
        if (idleMs <= 0) return;
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, idleMs);
    }
    const handleUpstreamAbort = () => controller.abort();

    if (upstreamSignal) {
        if (upstreamSignal.aborted) {
            controller.abort();
        } else {
            upstreamSignal.addEventListener('abort', handleUpstreamAbort, { once: true });
        }
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        timeoutId = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeoutMs);
    }

    try {
        const response = await fetch(url, mergedInit);
        // 必须 await 到正文消费完，才能在 finally 释放超时和上游取消监听。
        return await consume(response, resetIdleTimeout);
    } catch (error) {
        if (timedOut) {
            const timeoutError = new Error(`OpenClaw 请求超时`);
            timeoutError.name = 'TimeoutError';
            throw timeoutError;
        }

        throw error;
    } finally {
        clearTimeout(idleTimer);
        if (timeoutId) {
            clearTimeout(timeoutId);
        }

        if (upstreamSignal) {
            upstreamSignal.removeEventListener('abort', handleUpstreamAbort);
        }
    }
}

function isDirectMode(config) {
    return config?.mode === 'direct';
}

function buildOpenClawHeaders(openclawConfig, includeJsonContentType = true) {
    const headers = {
        Authorization: `Bearer ${openclawConfig.gatewayToken}`
    };

    if (includeJsonContentType) {
        headers['Content-Type'] = 'application/json';
    }

    if (isDirectMode(openclawConfig)) {
        return headers;
    }

    if (openclawConfig.backendModel) {
        headers['x-openclaw-model'] = openclawConfig.backendModel;
    }

    if (openclawConfig.agentId) {
        headers['x-openclaw-agent-id'] = openclawConfig.agentId;
    }

    if (openclawConfig.sessionKey) {
        headers['x-openclaw-session-key'] = openclawConfig.sessionKey;
    }

    if (openclawConfig.messageChannel) {
        headers['x-openclaw-message-channel'] = openclawConfig.messageChannel;
    }

    return headers;
}

function buildOpenClawPayload(openclawConfig, messages, options = {}) {
    const payload = {
        model: isDirectMode(openclawConfig)
            ? String(openclawConfig.model || '').trim()
            : openclawConfig.target,
        messages
    };
    const resolvedMaxTokens = typeof options.maxTokens === 'number'
        ? options.maxTokens
        : openclawConfig.maxTokens;

    if (typeof resolvedMaxTokens === 'number' && Number.isFinite(resolvedMaxTokens) && resolvedMaxTokens > 0) {
        payload.max_tokens = Math.round(resolvedMaxTokens);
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

    return payload;
}

function parseJsonSafely(rawText) {
    try {
        return JSON.parse(rawText);
    } catch (_error) {
        return null;
    }
}

function sanitizeAssistantReply(text) {
    return String(text || '')
        .replace(/\r/g, '')
        .replace(/\u200b/g, '')
        .replace(/\n{4,}/g, '\n\n\n')
        .trim();
}

function extractAssistantText(payload) {
    const message = payload?.choices?.[0]?.message;

    if (typeof message?.content === 'string') {
        return sanitizeAssistantReply(message.content);
    }

    if (Array.isArray(message?.content)) {
        return sanitizeAssistantReply(message.content
            .map((part) => (part?.type === 'text' ? part.text : ''))
            .filter(Boolean)
            .join(''));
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

function notConfiguredError(message) {
    const error = new Error(message);
    // 机器可读的标记：上层据此回一句"还没配置"，而不是笼统地说网络坏了
    error.code = 'not-configured';
    return error;
}

function assertOpenClawConfig(openclawConfig) {
    if (isDirectMode(openclawConfig)) {
        if (!openclawConfig.baseUrl) {
            throw notConfiguredError('未配置 API 服务地址（apiBaseUrl）');
        }

        if (!openclawConfig.gatewayToken || isPlaceholderValue(openclawConfig.gatewayToken)) {
            throw notConfiguredError('未配置 API 密钥（apiKey）');
        }

        if (!String(openclawConfig.model || '').trim()) {
            throw notConfiguredError('未配置模型名称（apiModel）');
        }
        return;
    }

    if (!openclawConfig.baseUrl) {
        throw notConfiguredError('未配置 OpenClaw 服务地址');
    }

    if (!openclawConfig.gatewayToken || isPlaceholderValue(openclawConfig.gatewayToken)) {
        throw notConfiguredError('未配置 OpenClaw 鉴权 token');
    }
}

function buildOpenClawChatRequest(openclawConfig, messages, options = {}) {
    assertOpenClawConfig(openclawConfig);

    return {
        url: getOpenClawChatUrl(openclawConfig.baseUrl),
        init: {
            method: 'POST',
            headers: buildOpenClawHeaders(openclawConfig),
            body: JSON.stringify(buildOpenClawPayload(openclawConfig, messages, {
                maxTokens: openclawConfig.maxTokens,
                ...options
            }))
        }
    };
}

// 供应商的错误正文可能含密钥或请求片段。只保留本地分类，不把正文传给渲染层或日志。
const API_HINTS = {
    notConfigured: '还没有配置接口。请到设置 → 工具 → 桌宠向导填写地址、Key 和模型。',
    authFailed: '接口拒绝了验证。请检查 Key 是否正确、已过期或缺少权限。',
    balance: '额度已用完或余额不足，请检查服务商的余额和使用限额。',
    rateLimit: '请求过于频繁，请稍等一会儿再试。',
    model: '模型不可用。请检查模型名称以及账号是否有访问权限。',
    endpoint: '找不到对话接口，请检查 API 地址和路径。',
    permission: '没有访问权限，请检查账号、地区限制和接口授权。',
    timeout: '请求超时，请检查网络或稍后重试。',
    tooLong: '对话太长了，请缩短内容或开始新对话。',
    invalid: '接口未返回有效回复，请检查地址、模型和兼容性。',
    service: '模型服务暂时不可用，请稍后重试。',
    network: '无法连接接口，请检查网络、代理和 API 地址。'
};

function classifyChatError(error) {
    if (!error || typeof error !== 'object') return 'network';
    if (Object.hasOwn(API_HINTS, error.kind)) return error.kind;
    if (error.code === 'not-configured') return 'notConfigured';
    if (error.name === 'TimeoutError') return 'timeout';
    const status = Number(error.status);
    const hint = [error.code, error.type, error.message].filter(v => typeof v === 'string').join(' ').slice(0, 4096);
    if (status === 401 || /invalid.api.key|authentication_error|key.*(?:失效|无效)/i.test(hint)) return 'authFailed';
    if (status === 402 || /insufficient[_ -](quota|balance|credit)|balance.*insufficient|billing_hard_limit|credit balance|exceeded your current quota|余额不足|额度不足|额度已用完|欠费/i.test(hint)) return 'balance';
    if (/model[_ -](?:not[_ -]found|unavailable|not[_ -]supported|does not exist)|(?:model|模型).{0,120}(?:not exist|not available|no access|do not have access|不存在|不可用|未开通)|unknown model|invalid.model/i.test(hint)) return 'model';
    if (status === 429 || /rate[_ -]limit|too many requests|限流/i.test(hint)) return 'rateLimit';
    if (status === 403) return /forbidden|permission|region|地区|无权/i.test(hint) ? 'permission' : 'authFailed';
    if (status === 404 || status === 405) return 'endpoint';
    if (status === 408 || status === 504) return 'timeout';
    if (status === 413 || /context_length_exceeded|maximum context length|上下文过长/i.test(hint)) return 'tooLong';
    if (status >= 500 || /overloaded|server_error/i.test(hint)) return 'service';
    if (status >= 400 || error.name === 'SyntaxError') return 'invalid';
    return 'network';
}

function apiFailure(status, payload) {
    if (typeof payload === 'string') payload = parseJsonSafely(payload) ?? payload;
    const body = payload?.error ?? payload;
    const code = body?.code;
    const kind = classifyChatError({
        status: Number(status) >= 400 ? status : Number(body?.status || code) || 400,
        code, type: body?.type, message: typeof body === 'string' ? body : body?.message
    });
    return Object.assign(new Error(API_HINTS[kind]), { status, kind });
}

module.exports = {
    DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS,
    DEFAULT_OPENCLAW_TARGET,
    assertOpenClawConfig,
    buildOpenClawChatRequest,
    classifyChatError, apiFailure, API_HINTS,
    buildOpenClawHeaders,
    buildOpenClawPayload,
    extractAssistantText,
    extractSseData,
    fetchWithResponseTimeout,
    formatOpenClawTargetLabel,
    getOpenClawChatUrl,
    getOpenClawApiRoot,
    isPlaceholderValue,
    normalizeBaseUrl,
    normalizeOpenClawTarget,
    parseJsonSafely,
    resolveOpenClawRouting,
    sanitizeAssistantReply
};
