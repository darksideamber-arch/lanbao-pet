const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { cleanName, inspect, saveSkin, readSkin, unpack, pack } = require('../skin-library');
const { listSkins } = require('../skins');
const { parseReminder } = require('../reminder-intent');
const { validateDirect } = require('../setup-config');

const sprite = () => fs.readFile(path.join(__dirname, '../assets/sprites/pet_idle.webp'));
test('皮肤支持单图、ZIP 往返、改名，拒绝重名和覆盖额外文件', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lanbao-skins-'));
    t.after(() => fs.rm(root, {recursive:true, force:true}));
    const idle = await sprite();
    await saveSkin(root, {name:'小蓝', files:{idle}});
    assert.equal(listSkins(root)[0].id, '小蓝');
    await assert.rejects(saveSkin(root, {name:'小蓝', files:{idle}}), /同名/);
    const files = await unpack(await pack({idle, sleep:idle}));
    await saveSkin(root, {name:'小白', previous:'小蓝', files});
    assert.deepEqual(await readSkin(root, '小白'), {idle, sleep:idle});
    assert.deepEqual(await fs.readdir(root), ['小白']);
    await fs.writeFile(path.join(root,'小白','作品说明.txt'),'保留');
    await assert.rejects(saveSkin(root, {name:'小白', previous:'小白', files}), /其他文件/);
    assert.equal(await fs.readFile(path.join(root,'小白','作品说明.txt'),'utf8'),'保留');
});
test('拒绝越界名称、伪造图片、缺省待机图、损坏 ZIP', async () => {
    for (const name of ['../皮肤', '.tmp', '/tmp', 'a/b', 'NUL']) assert.throws(() => cleanName(name));
    assert.throws(() => inspect(Buffer.from('hello')));
    await assert.rejects(pack({}), /待机/);
    const idle = await sprite();
    const zip = await pack({idle});
    zip[zip.indexOf(idle)+20] ^= 1;
    await assert.rejects(unpack(zip), /校验/);
});
test('明确的时间与内容才交给用户确认，支持中文时段与跨年', () => {
    const now = new Date(2026,11,31,12);
    const item = parseReminder('明天下午两点半提醒我开会', now);
    assert.equal(item.date, '2027-01-01');
    assert.equal(item.time, '14:30');
    assert.equal(item.content, '开会');
    assert.equal(parseReminder('记住：2027年3月15日上午9点提醒我去项目答辩',now).content, '去项目答辩');
    assert.equal(parseReminder('不用提醒我明天开会',now), null);
    assert.equal(parseReminder('记住：我喜欢喝茶',now), null);
    for (const query of ['2月30日提醒我开会','今天9点提醒我喝水','明天25:00提醒我开会','明天后天提醒我开会']) {
        assert.ok(parseReminder(query,now)?.error,query);
    }
});
test('配置缺失拒绝保存，已保存的密钥只能复用于相同地址', () => {
    const saved = {apiBaseUrl:'https://example.com/v1', apiKey:'demo',apiModel:'demo'};
    assert.equal(validateDirect({...saved,apiKey:''},saved).apiKey, 'demo');
    assert.throws(() => validateDirect({...saved,apiKey:'',apiBaseUrl:'https://different.example'},saved));
    assert.throws(() => validateDirect({...saved,apiModel:''},saved));
    assert.throws(() => validateDirect({...saved,apiBaseUrl:'file:///tmp'}));
});
