const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('node:url');

const personas = require('../personas');

const PROJECT_ROOT = path.resolve(__dirname, '..');

// forms.mjs 是不依赖 DOM 的纯数据模块，可以直接动态 import
const forms = import(pathToFileURL(path.join(PROJECT_ROOT, 'renderer/forms.mjs')).href);

const QUOTE_KEYS = ['idle', 'serve', 'eat', 'sleep', 'pet'];
const AUTO_TALK_KEYS = ['idle', 'loveHigh', 'complain'];
const LINE_ARRAYS = ['transformIn', 'back', 'thinking', 'fish', 'tired'];
const LINE_STRINGS = [
    'hello',
    'networkDown',
    'petTooMuch',
    'forceSleep',
    'reboot',
    'refuse.eat',
    'refuse.chat',
    'office.coffee',
    'office.lunch',
    'office.afternoon',
    'office.offWork'
];

function readPath(source, keyPath) {
    return keyPath.split('.').reduce((value, key) => value?.[key], source);
}

test('every form maps all sprite states to files that exist in the project', async () => {
    const { FORMS, FORM_ORDER, SPRITE_STATES, listFormSpriteFiles } = await forms;
    const usedFiles = new Set();

    FORM_ORDER.forEach((formId) => {
        SPRITE_STATES.forEach((spriteState) => {
            const file = FORMS[formId].sprites[spriteState];

            assert.equal(typeof file, 'string', `${formId}.sprites.${spriteState} 应该是文件名`);
            assert.ok(file.endsWith('.webp'), `${formId}.sprites.${spriteState} 应该指向 webp`);
            assert.ok(fs.existsSync(path.join(PROJECT_ROOT, file)), `${formId}.sprites.${spriteState} 引用的图片不存在: ${file}`);

            usedFiles.add(file);
        });
    });

    assert.deepEqual(new Set(listFormSpriteFiles()), usedFiles);
    assert.equal(listFormSpriteFiles().length, usedFiles.size, '预加载列表不应该有重复文件');
});

test('form ids stay consistent between renderer data and main-process personas', async () => {
    const { FORM_ORDER, DEFAULT_FORM_ID } = await forms;

    assert.equal(new Set(FORM_ORDER).size, FORM_ORDER.length, '形态 id 不应该重复');
    assert.equal(FORM_ORDER[0], DEFAULT_FORM_ID, '第一个形态应该是默认形态');
    assert.deepEqual([...personas.FORM_IDS].sort(), [...FORM_ORDER].sort(), '渲染层和主进程的形态 id 必须一致');
    assert.equal(personas.DEFAULT_FORM_ID, DEFAULT_FORM_ID);

    FORM_ORDER.forEach((formId) => {
        const persona = personas.getPersona(formId);

        assert.equal(persona.id, formId);
        assert.ok(persona.prompt.trim().length > 0, `${formId} 的 AI 人设不应该为空`);
        assert.ok(persona.replies.brainDead.trim().length > 0, `${formId} 缺少脑子死机的兜底回复`);
        assert.ok(persona.replies.networkDown.trim().length > 0, `${formId} 缺少网络异常的兜底回复`);
    });
});

test('every form carries the full set of lines and labels the renderer reads', async () => {
    const { FORMS, FORM_ORDER } = await forms;

    FORM_ORDER.forEach((formId) => {
        const form = FORMS[formId];
        const { lines } = form;

        assert.ok(form.name, `${formId} 缺少名称`);
        assert.ok(form.heartIcon, `${formId} 缺少爱心图标`);
        assert.ok(form.inputPlaceholder, `${formId} 缺少输入框占位文案`);

        ['sleep', 'eat'].forEach((action) => {
            assert.ok(form.buttons[action]?.icon, `${formId} 缺少 ${action} 按钮图标`);
            assert.ok(form.buttons[action]?.title, `${formId} 缺少 ${action} 按钮提示`);
        });

        LINE_ARRAYS.forEach((key) => {
            assert.ok(Array.isArray(lines[key]) && lines[key].length > 0, `${formId}.lines.${key} 应该是非空数组`);
        });
        QUOTE_KEYS.forEach((key) => {
            assert.ok(Array.isArray(lines.quotes[key]) && lines.quotes[key].length > 0, `${formId}.lines.quotes.${key} 应该是非空数组`);
        });
        AUTO_TALK_KEYS.forEach((key) => {
            assert.ok(Array.isArray(lines.autoTalk[key]) && lines.autoTalk[key].length > 0, `${formId}.lines.autoTalk.${key} 应该是非空数组`);
        });
        ['start', 'waiting', 'done', 'error', 'tap', 'back'].forEach((key) => {
            assert.ok(Array.isArray(lines.work?.[key]) && lines.work[key].length > 0, `${formId}.lines.work.${key} 应该是非空数组`);
        });
        LINE_STRINGS.forEach((keyPath) => {
            const value = readPath(lines, keyPath);

            assert.equal(typeof value, 'string', `${formId}.lines.${keyPath} 应该是字符串`);
            assert.ok(value.trim().length > 0, `${formId}.lines.${keyPath} 不应该为空`);
        });
    });
});

test('niuma keeps the original main-line lines verbatim', async () => {
    const { FORMS } = await forms;
    const { lines } = FORMS.niuma;

    assert.equal(lines.hello, '又上班了？老熟人');
    assert.deepEqual(lines.thinking, [
        '让我想想怎么回你这个牛马...',
        '别急别急，在干了！',
        '我去问下隔壁AI...',
        '完了有点不会了...',
        '等我翻一下摸鱼手册...',
        '有点复杂，等我编一下...'
    ]);
    assert.deepEqual(lines.tired, [
        '快不行了，这班谁爱上谁上。',
        '电量过低... 感觉随时要当场去世...',
        '老板，我想申请精神离职...'
    ]);
    assert.equal(lines.refuse.eat, '嘴都张不开了，等我睡醒再吃...');
    assert.equal(lines.refuse.chat, '（呼噜中...睡得很死，完全不想理你）');
    assert.equal(lines.petTooMuch, '你是不是有点太喜欢摸牛马了。');
    assert.equal(lines.forceSleep, '我不行了... 牛马强制关机...');
    assert.equal(lines.reboot, '重启成功... 我又是一条好牛马。');
    assert.equal(lines.networkDown, '网络炸了...');
    assert.deepEqual(lines.office, {
        coffee: '一起coffee chat吗？',
        lunch: '快 11:30 了，别卷了，该去食堂抢饭了！',
        afternoon: '下午两点半，是牛马最想辞职的时刻...',
        offWork: '五点已到！准备好你的战略性撤退了吗？'
    });
    assert.deepEqual(FORMS.niuma.sprites, {
        idle: 'assets/sprites/horse_idle.webp',
        serve: 'assets/sprites/horse_serve.webp',
        coffee: 'assets/sprites/pet_coffee.webp',
        eat: 'assets/sprites/horse_eat.webp',
        sleep: 'assets/sprites/horse_sleep.webp'
    });
    assert.equal(personas.getPersona('niuma').replies.brainDead, '牛马脑子死机了...');
    assert.equal(personas.getPersona('niuma').replies.networkDown, '网络炸了，打工人罢工...');
});

test('system prompt is built from the active form persona and falls back to the default', () => {
    const niumaPrompt = personas.buildSystemPrompt(personas.getPersona('niuma'));

    assert.ok(niumaPrompt.includes('社畜牛马'));
    assert.ok(niumaPrompt.includes('当前时间：'));
    assert.ok(niumaPrompt.includes('不要编造'));
    assert.ok(!niumaPrompt.includes('search_web'));

    const caishenPrompt = personas.buildSystemPrompt(personas.getPersona('caishen'));
    assert.ok(caishenPrompt.includes('财神猫'));
    assert.ok(!caishenPrompt.includes('社畜牛马'));

    assert.equal(personas.normalizeFormId('zhenhuan'), 'zhenhuan');
    assert.equal(personas.normalizeFormId('unknown-form'), personas.DEFAULT_FORM_ID);
    assert.equal(personas.normalizeFormId(undefined), personas.DEFAULT_FORM_ID);
    assert.equal(personas.getPersona(undefined).id, personas.DEFAULT_FORM_ID);
    assert.ok(personas.buildSystemPrompt(personas.getPersona('nope')).includes('蓝宝猫喵'));
    assert.ok(personas.buildSystemPrompt(null).includes('蓝宝猫喵'), '没有人设时退回默认形态');
});

test('固定内置或上传的皮肤时，更改性格保留贴图，缺图不会污染其他性格', async () => {
    const { spritesFor, appearanceId, FORM_ORDER, getForm } = await forms;
    const custom = { skinId:'测试', skinStates:{ idle:'a.gif', eat:'b.png' } };
    for (const id of FORM_ORDER) {
        const original = { ...getForm(id).sprites };
        for (const skin of FORM_ORDER) {
            assert.deepEqual(spritesFor(id, {skinId:'builtin:' + skin}), getForm(skin).sprites);
        }
        assert.equal(appearanceId(id, custom), 'custom');
        assert.deepEqual(spritesFor(id,custom), {idle:'a.gif', serve:'a.gif', eat:'b.png', coffee:'a.gif', sleep:'a.gif'});
        assert.deepEqual(spritesFor(id,{ skinId:'missing' }), original);
        assert.deepEqual(spritesFor(id,{ skinId:'' }), original);
    }
});

test('点击互动按皮肤轮换，先普通互动，再喝咖啡，缺图不切回待机图', async () => {
    const { spritesFor, nextPetPose, DEFAULT_FORM_ID } = await forms;
    const states = { idle: 'idle.png', serve: 'serve.png', coffee: 'coffee.png' };
    const custom = (skinStates) => spritesFor(DEFAULT_FORM_ID, {skinId: 'xmas', skinStates});
    const cycle = (sprites) => {
        const poses = [];
        for (let i = 0; i < 4; i++) poses.push(nextPetPose(sprites, poses.at(-1)));
        return poses;
    };
    const alternating = ['serve', 'coffee', 'serve', 'coffee'];
    assert.deepEqual(cycle(custom(states)), alternating);
    assert.deepEqual(cycle(spritesFor(DEFAULT_FORM_ID, {skinId:'builtin:niuma'})), alternating);
    assert.deepEqual(cycle(custom({...states, coffee: undefined})), Array(4).fill('serve'));
    assert.deepEqual(cycle(custom({...states, coffee: states.serve})), Array(4).fill('serve'));
    assert.deepEqual(cycle(custom({...states, serve: undefined})), Array(4).fill('coffee'));
    assert.deepEqual(cycle(custom({idle: states.idle})), Array(4).fill('serve'));
});
