const test = require('node:test');
const assert = require('node:assert/strict');

const { inferLocalToolIntent } = require('../local-tool-intent');

test('local tool intent detects realtime lookup questions more reliably than plain keyword match', () => {
    assert.deepEqual(
        inferLocalToolIntent('帮我看看今天上海天气怎么样'),
        {
            shouldAttemptBridge: true,
            enableSearch: true,
            enableSchedule: false
        }
    );

    assert.deepEqual(
        inferLocalToolIntent('我喜欢看新闻联播'),
        {
            shouldAttemptBridge: false,
            enableSearch: false,
            enableSchedule: false
        }
    );
});

test('local tool intent detects schedule requests with explicit time expressions', () => {
    assert.deepEqual(
        inferLocalToolIntent('提醒我明天 19:00 开会'),
        {
            shouldAttemptBridge: true,
            enableSearch: false,
            enableSchedule: true
        }
    );

    assert.deepEqual(
        inferLocalToolIntent('帮我记一下周五下午给老板发周报'),
        {
            shouldAttemptBridge: true,
            enableSearch: false,
            enableSchedule: true
        }
    );

    assert.deepEqual(
        inferLocalToolIntent('把日报提醒改到 9:30'),
        {
            shouldAttemptBridge: true,
            enableSearch: false,
            enableSchedule: true
        }
    );

    assert.deepEqual(
        inferLocalToolIntent('把周报那个提醒删掉'),
        {
            shouldAttemptBridge: true,
            enableSearch: false,
            enableSchedule: true
        }
    );

    assert.deepEqual(
        inferLocalToolIntent('我现在有哪些提醒'),
        {
            shouldAttemptBridge: true,
            enableSearch: false,
            enableSchedule: true
        }
    );
});
