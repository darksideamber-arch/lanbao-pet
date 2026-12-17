const {
    apiFailure, buildOpenClawChatRequest, extractAssistantText, extractSseData,
    fetchWithResponseTimeout, parseJsonSafely, sanitizeAssistantReply,
    DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS
} = require('./openclaw');

// 先拼接分片再识别换行，末尾的 CR 可能属于下一块开头的 LF。
async function* readEvents(body) {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of body) {
        buffer += decoder.decode(chunk, { stream: true });
        const pendingCR = buffer.endsWith('\r');
        const text = pendingCR ? buffer.slice(0, -1) : buffer;
        const blocks = text.replace(/\r\n?/g, '\n').split('\n\n');
        buffer = blocks.pop() + (pendingCR ? '\r' : '');
        for (const block of blocks) yield extractSseData(block);
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield extractSseData(buffer.replace(/\r\n?/g, '\n'));
}

async function readChatResponse(res, onPartial) {
    if (!res.ok) {
        throw apiFailure(res.status, await res.text());
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (contentType.includes('application/json')) {
        const payload = await res.json();
        if (payload?.error) throw apiFailure(res.status, payload);
        return extractAssistantText(payload);
    }

    if (!contentType.includes('text/event-stream') || !res.body) {
        const rawText = await res.text();
        const payload = parseJsonSafely(rawText);

        if (payload?.error) throw apiFailure(res.status, payload);
        if (payload) {
            return extractAssistantText(payload);
        }

        throw apiFailure(res.status, null);
    }

    let reply = '';
    for await (const data of readEvents(res.body)) {
        if (!data) continue;
        if (data === '[DONE]') break;
        const payload = parseJsonSafely(data);
        if (!payload || payload.error) throw apiFailure(res.status, payload);
        const delta = payload.choices?.[0]?.delta?.content;
        if (typeof delta !== 'string' || !delta) continue;
        reply += delta;
        onPartial?.(sanitizeAssistantReply(reply));
    }
    return sanitizeAssistantReply(reply);
}

function askOpenClawStream(config, messages, onPartial, signal) {
    const { url, init } = buildOpenClawChatRequest(config, messages, { stream: true });
    const timeout = config.requestTimeoutMs > 0 ? config.requestTimeoutMs : DEFAULT_OPENCLAW_REQUEST_TIMEOUT_MS;
    // 首字之前遵循用户配置的总时限。首字之后另限连续 15 秒无正文。
    return fetchWithResponseTimeout(url, { ...init, signal }, timeout, (res, resetIdle) =>
        readChatResponse(res, text => {
            resetIdle();
            onPartial?.(text);
        }), 15000);
}

module.exports = { askOpenClawStream, readChatResponse };
