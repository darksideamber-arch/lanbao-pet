const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scheduleOf, dueToday } = require('../important-dates');
const m = require('../memory');

test.beforeEach(t => {
    const old = process.env.LANBAO_DATA_DIR;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-'));
    process.env.LANBAO_DATA_DIR = dir;
    t.after(() => {
        m.disposeMemoryForTests();
        if (old === undefined) delete process.env.LANBAO_DATA_DIR;
        else process.env.LANBAO_DATA_DIR = old;
        fs.rmSync(dir, { recursive: true, force: true });
    });
});

test('忘记只精确删除一条，多个相似项不自动删除，撤销恢复原 ID', () => {
    const old = m.pinMemory('我喜欢喝冰美式咖啡');
    m.pinMemory('我不喜欢喝加糖咖啡');
    m.pinMemory('我喜欢喝抹茶拿铁');
    assert.deepEqual(m.forgetMemory('咖啡'), []);
    assert.equal(m.forgetMemory(old.content).length, 1);
    assert.equal(m.listMemories().length, 2);
    assert.ok(m.undoMemory(old.id));
    assert.equal(m.listMemories().length, 3);
    assert.equal(m.undoMemory(old.id), false);
});

test('重要日期按本地时间触发，等实际显示再去重，跨重启保留', () => {
    m.editMemory({ content:'项目答辩', date:'2027-01-12', time:'14:30', annual:true });
    const now = new Date(2027,0,12,14,30);
    assert.equal(m.pendingCare(new Date(2027,0,12,14,29)), null);
    const pending = m.pendingCare(now);
    assert.match(pending.message,/答辩/);
    assert.ok(m.pendingCare(now));
    assert.ok(m.markCareShown(pending, now));
    m.disposeMemoryForTests();
    assert.equal(m.pendingCare(now), null);
    assert.equal(m.pendingCare(new Date(+now + 899999)), null);
    const later = new Date(+now + 900000);
    const retry = m.pendingCare(later);
    assert.ok(m.markCareShown(retry, later));
    assert.equal(m.pendingCare(later), null);
    assert.ok(m.pendingCare(new Date(+later + 900000)));
    assert.ok(m.actOnCare(retry, 'complete', later));
    assert.equal(m.pendingCare(new Date(+later + 900000)), null);
    assert.ok(m.pendingCare(new Date(2028,0,12,15)));
    assert.match(m.searchMemory('项目答辩'), /14:30/);
});

test('日期校验与非重复日程', () => {
    assert.throws(() => scheduleOf({date:'2027-02-29'}));
    assert.throws(() => scheduleOf({date:'2028-02-29',time:'24:00'}));
    assert.equal(dueToday(scheduleOf({date:'2027-01-01'}),new Date(2028,0,1,12)),false);
});

test('修改内容重建分类，保留创建来源，清除后不能撤销恢复', () => {
    const item = m.addMemory('我喜欢喝咖啡');
    m.editMemory({id:item.id,content:'我叫小雨',pinned:true});
    const next = m.listMemories()[0];
    assert.equal(next.origin,'自动记住');
    assert.equal(next.category,'identity');
    assert.equal(next.createdAt,item.createdAt);
    m.deleteMemoryById(item.id);
    m.clearMemories();
    assert.equal(m.undoMemory(item.id),false);
    assert.deepEqual(m.listMemories(),[]);
});

test('面板保留超过补提醒期的事项，推迟后可跨重启补发，旧操作失效', () => {
    const now = new Date(2027, 0, 21, 23, 55);
    m.editMemory({content:'还书',date:'2027-01-01'});
    assert.equal(m.pendingCare(now), null);
    const item = m.listMemories(now)[0];
    assert.equal(item.pendingDay,'2027-01-01');
    const ref = { id:item.id, day:item.pendingDay, revision:item.careRevision, updatedAt:item.updatedAt };
    assert.equal(m.actOnCare(ref,'complete',now),false);
    assert.ok(m.actOnCare(ref,'snooze',now,true));
    m.resetMemoryCache();
    assert.equal(m.actOnCare(ref,'complete',now,true),false);
    assert.equal(m.pendingCare(new Date(+now + 599999)),null);
    const later = new Date(+now + 600000);
    const next = m.pendingCare(later);
    assert.ok(m.markCareShown(next,later));
    assert.ok(m.actOnCare(next,'complete',later,true));
    assert.equal(m.listMemories(later)[0].pendingDay,'');
});

test('每年仅处理最近到期的一期，闰日不漂移，下一期到点前不可完成', () => {
    m.editMemory({content:'纪念日',date:'2024-02-29',time:'17:00',annual:true});
    const at = new Date(2028,1,29,16,59);
    const item = m.listMemories(at)[0];
    assert.equal(item.pendingDay,'2024-02-29');
    const ref = { id:item.id, day:'2028-02-29', revision:item.careRevision, updatedAt:item.updatedAt };
    assert.equal(m.actOnCare(ref,'complete',at,true),false);
    at.setMinutes(60);
    assert.equal(m.pendingCare(at).day,'2028-02-29');
    assert.ok(m.actOnCare(ref,'complete',at,true));
    assert.equal(m.listMemories(new Date(2029,2,1))[0].pendingDay,'');
});

test('仅关心逐条授权的记忆，面试前后使用本地短句，不暴露原文，日期提醒独立', () => {
    const at = new Date(2027,11,31,17);
    m.pinMemory('我喜欢拿铁');
    assert.equal(m.pendingFollowUp(at),null);
    m.editMemory({content:'海盐公司面试 张先生 1234',date:'2028-01-01',allowCare:true});
    assert.equal(m.pendingFollowUp(new Date(2027,11,31,12)),null);
    const first = m.pendingFollowUp(at);
    assert.match(first.message,/明天有面试/);
    assert.doesNotMatch(JSON.stringify(first),/海盐|先生/);
    assert.equal(m.updateFollowUp({...first,revision:0},false,at),false);
    assert.ok(m.updateFollowUp(first,false,at));
    m.resetMemoryCache();
    assert.equal(m.pendingFollowUp(at),null);
    const next = new Date(2028,0,1,9);
    assert.ok(m.pendingCare(next));
    assert.equal(m.pendingFollowUp(next),null);
    const after = new Date(2028,0,2,10);
    const second = m.pendingFollowUp(after);
    assert.match(second.message,/昨天的面试/);
    assert.ok(m.updateFollowUp(second,false,after));
    assert.equal(m.updateFollowUp(first,true,after),false);
    assert.ok(m.updateFollowUp(second,true,after));
    assert.equal(m.listMemories(after).find(x=>x.id===first.id).allowCare,false);
    assert.ok(m.pendingCare(after));
});

test('日常问候尊重偏好、时段、全局每日限制和单条每周限制', () => {
    const morning = new Date(2027,0,9,9);
    m.editMemory({content:'不喝咖啡',allowCare:true,pinned:true});
    assert.equal(m.pendingFollowUp(new Date(2027,0,9,8,59)),null);
    assert.equal(m.pendingFollowUp(new Date(2027,0,9,21)),null);
    assert.equal(m.skipCoffeePrompt(),true);
    const first = m.pendingFollowUp(morning);
    assert.match(first.message,/温水/);
    assert.ok(m.updateFollowUp(first,false,morning));
    assert.equal(m.pendingFollowUp(new Date(2027,0,15,18)),null);
    assert.ok(m.pendingFollowUp(new Date(2027,0,16,9)));
    m.editMemory({content:'准备新作品',allowCare:true,pinned:true});
    assert.equal(m.pendingFollowUp(morning),null);
    const next = new Date(2027,0,10,10);
    const second = m.pendingFollowUp(next);
    assert.match(second.message,/作品/);
    m.editMemory({id:second.id,content:'已经结束',pinned:true,allowCare:false});
    assert.equal(m.updateFollowUp(second,false,next),false);
    assert.equal(m.pendingFollowUp(next),null);
});

test('删除问候来源不会马上触发第二条关心', () => {
    const at = new Date(2027,0,15,10);
    m.editMemory({content:'最近在写论文',allowCare:true,pinned:true});
    m.editMemory({content:'喜欢散步',allowCare:true,pinned:true});
    const first = m.pendingFollowUp(at);
    assert.ok(m.updateFollowUp(first,false,at));
    assert.ok(m.deleteMemoryById(first.id));
    assert.equal(m.pendingFollowUp(at),null);
    assert.ok(m.pendingFollowUp(new Date(2027,0,16,10)));
});
