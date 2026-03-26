const test = require('node:test');
const assert = require('node:assert/strict');

const { collectRelatedTopicTexts, formatSearchToolResult } = require('../search-web');

test('search result formatter prefers abstract summary and includes source context', () => {
    const result = formatSearchToolResult('上海天气', {
        Heading: 'Shanghai',
        AbstractText: 'Shanghai is one of the four municipalities of China.',
        AbstractSource: 'Wikipedia',
        AbstractURL: 'https://example.com/shanghai',
        RelatedTopics: [
            { Text: 'Shanghai Tower - A landmark in Shanghai' },
            { Topics: [{ Text: 'The Bund - Waterfront area' }] }
        ]
    });

    assert.match(result, /搜索主题：Shanghai/);
    assert.match(result, /摘要：Shanghai is one of the four municipalities of China\./);
    assert.match(result, /来源：Wikipedia/);
    assert.match(result, /链接：https:\/\/example\.com\/shanghai/);
    assert.match(result, /相关线索：Shanghai Tower；The Bund/);
});

test('search result formatter falls back to related topics when abstract is missing', () => {
    const result = formatSearchToolResult('蓝宝', {
        Heading: 'Lanbao',
        RelatedTopics: [
            { Text: 'Lanbao - Desktop pet project' },
            { Topics: [{ Text: 'Lanbao - Desktop pet project' }, { Text: 'Lanbao Settings - Config' }] }
        ]
    });

    assert.match(result, /没找到现成摘要/);
    assert.match(result, /Lanbao；Lanbao Settings/);
});

test('collectRelatedTopicTexts flattens nested topic arrays', () => {
    assert.deepEqual(
        collectRelatedTopicTexts([
            { Text: 'A - Alpha' },
            { Topics: [{ Text: 'B - Beta' }, { Topics: [{ Text: 'C - Gamma' }] }] }
        ]),
        ['A', 'B', 'C']
    );
});
