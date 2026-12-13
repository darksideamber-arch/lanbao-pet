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

async function fetchWithResponseTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const mergedInit = { ...init, signal: controller.signal };
    const upstreamSignal = init?.signal;
    let timedOut = false;
    let timeoutId = null;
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
        return await fetch(url, mergedInit);
    } catch (error) {
        if (timedOut) {
            const timeoutError = new Error(`OpenClaw 请求超时（${timeoutMs}ms）`);
            timeoutError.name = 'TimeoutError';
            throw timeoutError;
        }

        throw error;
    } finally {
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

// 聊天失败到底属于哪一类：未配置 / 鉴权失败 / 超时 / 网络（其余都算网络）
function classifyChatError(error) {
    if (!error || typeof error !== 'object') return 'network';
    if (error.code === 'not-configured') return 'notConfigured';
    if (error.name === 'TimeoutError') return 'timeout';

    const status = Number(error.status);
    if (status === 401 || status === 403) return 'authFailed';

    return 'network';
}

module.exports = {
    DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS,
    DEFAULT_OPENCLAW_TARGET,
    assertOpenClawConfig,
    buildOpenClawChatRequest,
    classifyChatError,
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
