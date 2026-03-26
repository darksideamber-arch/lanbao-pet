function cleanSearchText(text) {
    return String(text || '')
        .replace(/\s+/g, ' ')
        .replace(/\s*-\s*[^-]+$/, '')
        .trim();
}

function collectRelatedTopicTexts(relatedTopics, collector = []) {
    if (!Array.isArray(relatedTopics)) {
        return collector;
    }

    relatedTopics.forEach((item) => {
        if (!item || typeof item !== 'object') {
            return;
        }

        if (typeof item.Text === 'string' && item.Text.trim()) {
            collector.push(cleanSearchText(item.Text));
        }

        if (Array.isArray(item.Topics)) {
            collectRelatedTopicTexts(item.Topics, collector);
        }
    });

    return collector;
}

function dedupeTexts(items) {
    const seen = new Set();

    return items.filter((item) => {
        const normalized = item.toLowerCase();
        if (!normalized || seen.has(normalized)) {
            return false;
        }

        seen.add(normalized);
        return true;
    });
}

function formatSearchToolResult(query, payload) {
    const heading = cleanSearchText(payload?.Heading);
    const abstractText = cleanSearchText(payload?.AbstractText);
    const abstractSource = cleanSearchText(payload?.AbstractSource);
    const abstractUrl = cleanSearchText(payload?.AbstractURL);
    const related = dedupeTexts(collectRelatedTopicTexts(payload?.RelatedTopics)).slice(0, 3);
    const firstAnswer = cleanSearchText(payload?.Answer);
    const lines = [];

    if (abstractText) {
        lines.push(`搜索主题：${heading || query}`);
        lines.push(`摘要：${abstractText}`);

        if (abstractSource) {
            lines.push(`来源：${abstractSource}`);
        }

        if (abstractUrl) {
            lines.push(`链接：${abstractUrl}`);
        }

        if (related.length > 0) {
            lines.push(`相关线索：${related.join('；')}`);
        }

        return lines.join('\n');
    }

    if (firstAnswer) {
        lines.push(`搜索主题：${heading || query}`);
        lines.push(`结果：${firstAnswer}`);
        return lines.join('\n');
    }

    if (related.length > 0) {
        return [
            `搜索主题：${heading || query}`,
            `没找到现成摘要，先给你几条相关线索：${related.join('；')}`
        ].join('\n');
    }

    if (heading) {
        return `搜索主题：${heading}\n没找到更具体的摘要，可能这条结果有点糊。`;
    }

    return `没搜到“${query}”的有用情报。`;
}

module.exports = {
    cleanSearchText,
    collectRelatedTopicTexts,
    formatSearchToolResult
};
