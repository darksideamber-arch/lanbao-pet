// 逐字上屏时的增量渲染规则：纯函数，不碰 DOM，方便在 Node 测试里直接 import。
//
// 背景：typewriter 每 30ms 调一次 showBubble，原来每次都把整段文本重新跑一遍 Markdown
// 并重建 innerHTML。逐字追加大段中文时，这等于每 30ms 重建一次全部节点。
// 只要新文本是旧文本的"纯追加"，就可以只插一个文本节点。

// 这些字符会让 Markdown 结构变化，出现时必须整体重画，否则格式会错
const MARKDOWN_MARKERS = /[*_`[\]()#>\n]/;

/**
 * 返回可以直接追加的纯文本增量；返回空字符串表示必须整体重画。
 * previousText 为空时也整体重画：第一帧要走一次完整的 Markdown。
 */
export function typedDelta(previousText, nextText) {
    const previous = String(previousText ?? '');
    const next = String(nextText ?? '');

    if (!previous) return '';
    if (!next.startsWith(previous)) return '';

    const delta = next.slice(previous.length);
    if (!delta) return '';
    if (MARKDOWN_MARKERS.test(delta)) return '';

    return delta;
}
