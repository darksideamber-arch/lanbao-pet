// 每个窗口最多一个请求；清除磁盘记录不打断当前聊天，但旧请求不能写回。
function createChatRequests() {
    const pending = new Map();
    let logVersion = 0;
    function cancel(sender, id) {
        const current = pending.get(sender);
        if (current && current.id === id) current.abort();
    }
    function begin(sender, id) {
        pending.get(sender)?.abort();
        const controller = new AbortController();
        const version = logVersion;
        function finish() {
            sender.removeListener('destroyed', abort);
            if (pending.get(sender)?.abort === abort) pending.delete(sender);
        }
        function abort() {
            finish();
            controller.abort();
        }
        pending.set(sender, { id, abort });
        sender.once('destroyed', abort);
        return {
            signal: controller.signal,
            canLog: () => version === logVersion && !controller.signal.aborted,
            send(text) {
                if (pending.get(sender)?.abort === abort && !sender.isDestroyed()) {
                    sender.send('chat-response-chunk', text, id);
                }
            },
            finish
        };
    }
    return { begin, cancel, stop(sender) { pending.get(sender)?.abort(); }, invalidateLog() { logVersion++; } };
}

module.exports = { createChatRequests };
