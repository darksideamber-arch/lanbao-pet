const test = require('node:test');
const assert = require('node:assert/strict');
const { FORM_IDS, buildSystemPrompt, formatClock, getPersona } = require('../personas');

// 2026-12-11 是星期五（用本地时间构造，和时区无关）
const FRIDAY = new Date(2026, 11, 11, 13, 45);

function expectedOffsetText(date) {
    const offset = -date.getTimezoneOffset();
    const pad = (value) => String(Math.abs(value)).padStart(2, '0');
    return `GMT${offset >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(offset % 60)}`;
}

test('the clock line is fixed-format with weekday and timezone, whatever the system language says', () => {
    assert.equal(formatClock(FRIDAY), `2026-12-11 13:45（星期五），时区 ${expectedOffsetText(FRIDAY)}`);
    assert.equal(formatClock(new Date(2026, 0, 4, 9, 7)), `2026-01-04 09:07（星期日），时区 ${expectedOffsetText(new Date(2026, 0, 4, 9, 7))}`);
});

test('hours are always two digits on a 24-hour clock, so there is no AM/PM to misread', () => {
    assert.ok(formatClock(new Date(2026, 0, 5, 0, 5)).startsWith('2026-01-05 00:05'));
    assert.ok(formatClock(new Date(2026, 0, 5, 12, 0)).startsWith('2026-01-05 12:00'));
    assert.ok(formatClock(new Date(2026, 0, 5, 23, 59)).startsWith('2026-01-05 23:59'));
});

test('the prompt carries the clock line and tells the model to trust it, for every form', () => {
    assert.match(
        buildSystemPrompt(getPersona('lanbao'), FRIDAY),
        /当前时间：2026-12-11 13:45（星期五），时区 GMT[+-]\d{2}:\d{2}。回答当前的日期、时间、星期几时，以这一行为准。/
    );

    // 输出里有 "+"，不能直接拼成正则，按字符串比较
    const now = new Date();
    const expectedLine = `当前时间：${formatClock(now)}。回答当前的日期、时间、星期几时，以这一行为准。`;
    FORM_IDS.forEach((formId) => {
        const prompt = buildSystemPrompt(getPersona(formId), now);
        assert.equal(prompt.includes(expectedLine), true, `${formId} 的人设里缺少：${expectedLine}`);
        assert.equal(prompt.split(expectedLine).length, 2, '时间只写一处');
    });
});

test('the time line never goes through toLocaleString (it used to come out as 12/11/2026, 1:43:42 PM on English systems)', () => {
    const real = Date.prototype.toLocaleString;
    Date.prototype.toLocaleString = () => '12/11/2026, 1:43:42 PM';

    try {
        const prompt = buildSystemPrompt(getPersona('lanbao'), FRIDAY);
        assert.equal(prompt.includes('12/11/2026'), false, prompt);
        assert.ok(prompt.includes('2026-12-11 13:45'));
    } finally {
        Date.prototype.toLocaleString = real;
    }
});

test('every form can say the four failure kinds in its own voice', () => {
    for (const formId of FORM_IDS) {
        const { replies } = getPersona(formId);
        for (const key of ['brainDead', 'networkDown', 'notConfigured', 'authFailed', 'timeout']) {
            assert.equal(typeof replies[key], 'string', `${formId} 缺少 ${key}`);
            assert.ok(replies[key].trim().length > 0, `${formId} 的 ${key} 不能是空话`);
        }
    }
});

test('buildSystemPrompt 会把昵称替换进人设里的「蓝宝」', () => {
    const persona = getPersona('lanbao');
    const prompt = buildSystemPrompt(persona, FRIDAY, '二狗');
    assert.ok(prompt.includes('二狗猫喵'), '人设里的蓝宝要换成昵称');
    assert.ok(!prompt.includes('蓝宝猫喵'), '不该残留默认名');
});

test('不传昵称时保持默认「蓝宝」', () => {
    const prompt = buildSystemPrompt(getPersona('lanbao'), FRIDAY);
    assert.ok(prompt.includes('蓝宝猫喵'));
});

test('人设要求短回复、去 AI 味；牛马唯唯诺诺、蓝宝呆萌治愈管家', () => {
    const lanbao = buildSystemPrompt(getPersona('lanbao'), FRIDAY);
    const niuma = buildSystemPrompt(getPersona('niuma'), FRIDAY);

    assert.ok(lanbao.includes('1～2 句'), '要明确限制默认回复长度');
    assert.ok(lanbao.includes('不要有太重的 AI 味'));
    assert.ok(lanbao.includes('管家'), '蓝宝心里把自己当主人的管家');
    assert.ok(lanbao.includes('呆萌'), '蓝宝要呆萌');
    assert.ok(lanbao.includes('治愈'), '蓝宝要治愈');
    assert.ok(!lanbao.includes('毒舌'), '蓝宝不再毒舌');
    assert.ok(!lanbao.includes('霸道'), '去掉霸道总裁');

    assert.ok(niuma.includes('唯唯诺诺'), '牛马要唯唯诺诺');
    assert.ok(niuma.includes('受气包'));
    assert.ok(niuma.includes('好好好'), '牛马什么都说好好好');
    assert.ok(niuma.includes('非常喜欢主人') && niuma.includes('关心主人'), '牛马非常喜欢和关心主人');
});
