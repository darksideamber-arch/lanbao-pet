const test = require('node:test');
const assert = require('node:assert/strict');

const {
    buildOpenClawChatRequest,
    buildOpenClawHeaders,
    buildOpenClawPayload,
    extractAssistantText,
    fetchWithResponseTimeout,
    getOpenClawApiRoot,
    getOpenClawChatUrl,
    normalizeBaseUrl,
    resolveOpenClawRouting,
    sanitizeAssistantReply
} = require('../openclaw');

test('openclaw url helpers normalize base urls correctly', () => {
    assert.equal(normalizeBaseUrl('203.0.113.10:25926'), 'http://203.0.113.10:25926');
    assert.equal(getOpenClawApiRoot('http://127.0.0.1:25926'), 'http://127.0.0.1:25926/v1');
    assert.equal(getOpenClawApiRoot('http://127.0.0.1:25926/v1'), 'http://127.0.0.1:25926/v1');
    assert.equal(getOpenClawChatUrl('http://127.0.0.1:25926'), 'http://127.0.0.1:25926/v1/chat/completions');
    assert.equal(
        getOpenClawChatUrl('http://127.0.0.1:25926/v1/chat/completions'),
        'http://127.0.0.1:25926/v1/chat/completions'
    );
});

test('openclaw routing resolves target, agent and backend model as expected', () => {
    assert.deepEqual(
        resolveOpenClawRouting('openclaw/default', '', ''),
        { target: 'openclaw/default', agentId: '', backendModel: '' }
    );

    assert.deepEqual(
        resolveOpenClawRouting('agent:writer', '', ''),
        { target: 'openclaw/writer', agentId: 'writer', backendModel: '' }
    );

    assert.deepEqual(
        resolveOpenClawRouting('qwen3.5-plus', '', ''),
        { target: 'openclaw/default', agentId: '', backendModel: 'qwen3.5-plus' }
    );
});

test('openclaw request builder includes headers and payload fields', () => {
    const config = {
        baseUrl: 'http://127.0.0.1:25926',
        gatewayToken: 'token',
        target: 'openclaw/default',
        agentId: 'writer',
        backendModel: 'qwen3.5-plus',
        sessionKey: 'session-1',
        messageChannel: 'desktop',
        user: 'lanbao',
        maxTokens: 320
    };

    const headers = buildOpenClawHeaders(config);
    const payload = buildOpenClawPayload(
        config,
        [{ role: 'user', content: 'ping' }],
        { stream: true, temperature: 0.4 }
    );
    const request = buildOpenClawChatRequest(config, [{ role: 'user', content: 'ping' }]);

    assert.equal(headers.Authorization, 'Bearer token');
    assert.equal(headers['x-openclaw-model'], 'qwen3.5-plus');
    assert.equal(headers['x-openclaw-agent-id'], 'writer');
    assert.equal(headers['x-openclaw-session-key'], 'session-1');
    assert.equal(headers['x-openclaw-message-channel'], 'desktop');

    assert.equal(payload.model, 'openclaw/default');
    assert.equal(payload.user, 'lanbao');
    assert.equal(payload.max_tokens, 320);
    assert.equal(payload.stream, true);
    assert.equal(payload.temperature, 0.4);
    assert.equal('tools' in payload, false, '桌宠不再向网关声明任何本地工具');
    assert.equal('tool_choice' in payload, false);

    assert.equal(request.url, 'http://127.0.0.1:25926/v1/chat/completions');
    assert.equal(request.init.method, 'POST');
    assert.equal(request.init.headers.Authorization, 'Bearer token');
});

test('direct mode sends OpenAI-compatible requests without OpenClaw routing headers', () => {
    const config = {
        mode: 'direct',
        baseUrl: 'https://api.deepseek.com',
        gatewayToken: 'sk-test-key',
        model: 'deepseek-chat',
        maxTokens: 320
    };

    const request = buildOpenClawChatRequest(config, [{ role: 'user', content: '你好' }], { stream: true });
    const body = JSON.parse(request.init.body);

    assert.equal(request.url, 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(request.init.headers.Authorization, 'Bearer sk-test-key');
    assert.equal(request.init.headers['Content-Type'], 'application/json');
    assert.equal('x-openclaw-model' in request.init.headers, false);
    assert.equal('x-openclaw-agent-id' in request.init.headers, false);
    assert.equal(body.model, 'deepseek-chat');
    assert.equal(body.stream, true);
    assert.equal(body.max_tokens, 320);

    assert.throws(
        () => buildOpenClawChatRequest({ ...config, model: '' }, [{ role: 'user', content: '你好' }]),
        /apiModel/
    );
});

test('openclaw text helpers normalize assistant output', () => {
    const payload = {
        choices: [
            {
                message: {
                    content: [
                        { type: 'text', text: '第一段' },
                        { type: 'image', image_url: 'ignored' },
                        { type: 'text', text: '\n\n第二段' }
                    ]
                }
            }
        ]
    };

    assert.equal(extractAssistantText(payload), '第一段\n\n第二段');
    assert.equal(sanitizeAssistantReply('hello\r\n\r\n\r\n\r\nworld\u200b'), 'hello\n\n\nworld');
});

test('fetchWithResponseTimeout aborts slow requests with TimeoutError', async () => {
    const originalFetch = global.fetch;

    global.fetch = (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
        }, { once: true });
    });

    try {
        await assert.rejects(
            fetchWithResponseTimeout('http://127.0.0.1:25926/v1/chat/completions', {}, 20),
            { name: 'TimeoutError' }
        );
    } finally {
        global.fetch = originalFetch;
    }
});

test('chat failures are classified so the pet can say something useful instead of "network down"', () => {
    const { classifyChatError } = require('../openclaw');

    const notConfigured = new Error('未配置 API 密钥（apiKey）');
    notConfigured.code = 'not-configured';
    assert.equal(classifyChatError(notConfigured), 'notConfigured');

    const auth = new Error('OpenClaw 请求失败: 401 unauthorized');
    auth.status = 401;
    assert.equal(classifyChatError(auth), 'authFailed');

    const forbidden = new Error('403');
    forbidden.status = 403;
    assert.equal(classifyChatError(forbidden), 'authFailed');

    const timeout = new Error('OpenClaw 请求超时（20000ms）');
    timeout.name = 'TimeoutError';
    assert.equal(classifyChatError(timeout), 'timeout');

    assert.equal(classifyChatError(new Error('fetch failed')), 'network', '其余都算网络问题');
    assert.equal(classifyChatError(null), 'network');
});

test('missing configuration is flagged with a machine-readable code, not only a Chinese message', () => {
    const { buildOpenClawChatRequest } = require('../openclaw');

    assert.throws(
        () => buildOpenClawChatRequest({ mode: 'direct', baseUrl: 'https://api.deepseek.com', gatewayToken: '', model: 'deepseek-chat' }, []),
        (error) => error.code === 'not-configured' && /apiKey/.test(error.message)
    );
    assert.throws(
        () => buildOpenClawChatRequest({ mode: 'openclaw', baseUrl: '', gatewayToken: 'x', target: 'openclaw/default' }, []),
        (error) => error.code === 'not-configured'
    );
});
