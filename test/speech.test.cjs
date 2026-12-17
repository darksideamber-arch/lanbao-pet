const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettings } = require('../settings');
const { shouldRememberUserText } = require('../memory');

test('自动记忆过滤疑问、假设和举例，保留真实陈述', () => {
    for (const text of ['你知道我喜欢什么吗？','我不喜欢被误解吗？','假如我喜欢红茶','如果我喜欢喝茶呢','你猜我喜欢哪种颜色','我是不是很忙','例如我叫小红']) {
        assert.equal(shouldRememberUserText(text),false,text);
    }
    for (const text of ['我不喜欢被误解','我叫安安','我一般早上七点起床']) {
        assert.equal(shouldRememberUserText(text), true, text);
    }
});

test('主动闲聊按设定间隔随机触发，改音量等不重置，关闭后提醒仍可用', async () => {
    const { createSpeechSchedule } = await import('../renderer/speech.mjs');
    const speech = createSpeechSchedule(() => 0.5);
    const min = 60000;
    assert.equal(normalizeSettings({talkFrequency:'broken'}).talkFrequency, 'normal');
    speech.configure('normal',0);
    speech.configure('normal',14*min);
    assert.equal(speech.take(15*min-1),null);
    assert.equal(speech.take(15*min).kind,'talk');
    assert.equal(speech.take(16*min),null);
    speech.configure('often',16*min);
    assert.equal(speech.take(20*min).kind,'talk');
    speech.configure('rare',20*min);
    assert.equal(speech.take(64*min),null);
    assert.equal(speech.take(65*min).kind,'talk');
    speech.configure('off',66*min);
    speech.queue('sit','起身活动',67*min);
    assert.equal(speech.take(68*min).text,'起身活动');
    assert.equal(speech.take(600*min),null);
});

test('短时提醒按种类去重且先于闲聊，过时不补发', async () => {
    const { createSpeechSchedule } = await import('../renderer/speech.mjs');
    const speech = createSpeechSchedule(() => 0);
    speech.configure('often',0);
    speech.queue('office','咖啡',160000);
    speech.queue('water','喝水',160000);
    speech.queue('water','倒杯水',170000);
    assert.equal(speech.take(180000).text,'倒杯水');
    assert.equal(speech.take(190000).text,'咖啡');
    assert.equal(speech.take(200000).kind,'talk');
    speech.queue('sit','久坐',230000);
    assert.equal(speech.take(540000).kind,'talk');
    assert.equal(speech.take(540001),null);
});
