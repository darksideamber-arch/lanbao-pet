'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createJournal, createDesk } = require('../work-desk');
const load = import('../ticket-model.mjs');
function fixture() {
    const store = {};
    const journal = createJournal({
        now: () => new Date(2026, 0, 3, 18).getTime(),
        read: () => store,
        write: () => {},
    });
    return { journal, store };
}
test('小票的七日窗口跨年，点柱子不移动其余日期，最早日仍显示完整一周', async () => {
    const { ticketModel } = await load;
    const { journal, store } = fixture();
    store['2025-12-31'] = { codex: { done: 9 } };
    store['2026-01-03'] = { workbuddy: { done: 8 } };
    const today = ticketModel(journal.report());
    assert.equal(today.week[0].date, '2025-12-28');
    assert.equal(today.sum, 17);
    assert.equal(today.max, 9);
    assert.equal(today.next, undefined);
    const earlier = ticketModel(journal.report('2025-12-31'), today.anchor);
    assert.deepEqual(earlier.week, today.week);
    assert.equal(earlier.total.done, 9);
    const first = ticketModel(journal.report(journal.report().options.at(-1)), today.anchor);
    assert.equal(first.week.length, 7);
    assert.equal(first.previous, undefined);
    assert.equal(first.sum, 0);
    assert.equal(first.max, 1);
    assert.equal(first.duration, '—');
});
test('小票只合并票面的工具行，复制日报保留每个工具的完成数', async () => {
    const { ticketModel, summary } = await load;
    const { journal, store } = fixture();
    store['2026-01-03'] = {
        codex: { done: 10, elapsed: 9360000, timed: 10 },
        workbuddy: { done: 5 },
        'claude-code': { done: 2 },
        other: { error: 1 },
    };
    const model = ticketModel(journal.report());
    assert.equal(model.printed.length, 2);
    assert.equal(model.printed[1].done, 7);
    assert.equal(model.duration, '2小时36分');
    assert.match(summary(model), /WorkBuddy 5 项\nClaude Code 2 项/);
    assert.match(summary(model), /出错 1 次/);
});
test('工作牌只打开透明小票，清空统计需要两次明确选择', async () => {
    const { journal } = fixture();
    let invoke,
        win,
        page,
        cleared = false;
    const pet = { webContents: {} };
    class Panel {
        constructor(opts) {
            win = this;
            this.opts = opts;
            this.webContents = {};
            this.events = {};
        }
        on(name, cb) {
            this.events[name] = cb;
        }
        close() {
            this.events.closed();
        }
        setMenuBarVisibility() {}
        isDestroyed() {
            return false;
        }
    }
    const answers = [0, 1, 0, 1, 1];
    const desk = createDesk({
        dialog: {
            async showMessageBox(target, opts) {
                assert.equal(target, win);
                assert.equal(opts.cancelId, 0);
                assert.equal(opts.defaultId, 0);
                return { response: answers.shift() };
            },
        },
        journal: {
            ...journal,
            clear: () => {
                cleared = true;
            },
        },
        BrowserWindow: Panel,
        owner: () => pet,
        settingsOwner: () => null,
        loadPage: (w, p) => {
            page = p;
        },
        ipcMain: {
            handle: (_, fn) => {
                invoke = fn;
            },
        },
    });
    desk.open();
    assert.equal(page, 'work-ticket.html');
    assert.equal(win.opts.transparent, true);
    assert.equal(win.opts.frame, false);
    const ticket = { sender: win.webContents };
    assert.throws(() => invoke({ sender: pet.webContents }, 'save'));
    assert.throws(() => invoke(ticket, 'clear'));
    await assert.rejects(invoke(ticket, 'save', { date: '2026-01-03', png: 'not an image' }));
    assert.throws(() => invoke(ticket, 'details'));
    assert.throws(() => invoke({ sender: pet.webContents }, 'info'));
    assert.equal(await invoke(ticket, 'info'), false);
    assert.equal(await invoke(ticket, 'info'), false);
    assert.equal(cleared, false);
    assert.equal(await invoke(ticket, 'info'), true);
    assert.equal(cleared, true);
    assert.equal(page, 'work-ticket.html');
    win.close();
    assert.throws(() => invoke(ticket, 'read'));
});
