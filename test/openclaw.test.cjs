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
    assert.equal(normalizeBaseUrl('43.167.163.24:25926'), 'http://43.167.163.24:25926');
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
        enableLocalTools: true,
        maxTokens: 320
    };

    const headers = buildOpenClawHeaders(config);
    const payload = buildOpenClawPayload(
        config,
        [{ role: 'user', content: 'ping' }],
        [{ type: 'function', function: { name: 'search_web' } }],
        'auto',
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
    assert.ok(Array.isArray(payload.tools));

    assert.equal(request.url, 'http://127.0.0.1:25926/v1/chat/completions');
    assert.equal(request.init.method, 'POST');
    assert.equal(request.init.headers.Authorization, 'Bearer token');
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
