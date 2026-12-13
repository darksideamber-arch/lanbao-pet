// 渲染层的判断规则：不碰 DOM、不依赖浏览器环境，可以在 node --test 里直接 import。
// 这些判断以前散落在事件处理函数里，改的时候容易漏分支，所以单独放在这里。

/**
 * 悬停蓝宝时该不该冒头打招呼。
 * pointerOnChatUi：指针落在气泡 / 回复 / 输入框上——这时候顶一句台词会把用户正在看的内容盖掉。
 */
export function shouldGreetOnHover({
    pointerOnChatUi = false,
    isSleeping = false,
    inputFocused = false,
    isEating = false,
    isGoing = false,
    isThinking = false
} = {}) {
    if (pointerOnChatUi) return false;
    if (isSleeping) return false;
    if (inputFocused) return false;
    if (isEating || isGoing || isThinking) return false;
    return true;
}

/**
 * 输入框里按下回车该做什么。
 * 'busy' 表示上一条还在等回复：这时必须保住输入框里的字，不能清空（否则等于把用户打的话吞掉）。
 * 返回 'ignore' | 'busy' | 'sleeping' | 'send'。
 */
export function decideChatSubmit({ value, isSleeping = false, isThinking = false } = {}) {
    if (!String(value || '').trim()) return 'ignore';
    if (isThinking) return 'busy';
    if (isSleeping) return 'sleeping';
    return 'send';
}
