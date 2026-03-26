const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function createTempDataDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'lanbao-scheduler-'));
}

function cleanupTempDataDir(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
}

function loadFreshModule(modulePath) {
    delete require.cache[require.resolve(modulePath)];
    return require(modulePath);
}

test('scheduler normalizes HH:mm to the next valid occurrence', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const scheduler = loadFreshModule('../scheduler');
        const now = new Date('2026-03-26T20:30:00+08:00');
        const normalized = scheduler.normalizeScheduleTime('19:00', now);
        const normalizedDate = new Date(normalized);

        assert.equal(normalizedDate.getHours(), 19);
        assert.equal(normalizedDate.getMinutes(), 0);
        assert.ok(normalizedDate.getTime() > now.getTime());
    } finally {
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler normalizes natural Chinese datetime phrases', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const scheduler = loadFreshModule('../scheduler');
        const now = new Date('2026-03-26T08:30:00+08:00');

        const tomorrowMorning = new Date(scheduler.normalizeScheduleTime('明天上午 9:30', now));
        assert.equal(tomorrowMorning.getDate(), 27);
        assert.equal(tomorrowMorning.getHours(), 9);
        assert.equal(tomorrowMorning.getMinutes(), 30);

        const fridayAfternoon = new Date(scheduler.normalizeScheduleTime('周五下午3点', now));
        assert.equal(fridayAfternoon.getDay(), 5);
        assert.equal(fridayAfternoon.getHours(), 15);
        assert.equal(fridayAfternoon.getMinutes(), 0);
    } finally {
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler addSchedule persists reminders into isolated data dir', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const scheduler = loadFreshModule('../scheduler');
        const result = scheduler.addSchedule('开会', '2026-03-26 19:00');
        const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'schedule.json'), 'utf8'));

        assert.equal(stored.length, 1);
        assert.equal(stored[0].text, '开会');
        assert.equal(stored[0].done, false);
        assert.match(result.displayTime, /2026/);
    } finally {
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler stores recurring daily and weekly reminders with next trigger time', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;
    const RealDate = Date;

    try {
        const fixedNow = new RealDate('2026-03-26T08:30:00+08:00');

        global.Date = class extends RealDate {
            constructor(...args) {
                super(...(args.length ? args : [fixedNow]));
            }

            static now() {
                return fixedNow.getTime();
            }

            static parse(value) {
                return RealDate.parse(value);
            }

            static UTC(...args) {
                return RealDate.UTC(...args);
            }
        };

        const scheduler = loadFreshModule('../scheduler');
        const daily = scheduler.addSchedule('写日报', '每天上午 9:00');
        const weekly = scheduler.addSchedule('写周报', '每周五下午 5 点');
        const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'schedule.json'), 'utf8'));

        assert.equal(stored[0].recurrence.freq, 'daily');
        assert.equal(stored[1].recurrence.freq, 'weekly');
        assert.equal(stored[1].recurrence.weekday, 5);
        assert.match(daily.displayTime, /每天/);
        assert.match(weekly.displayTime, /每周五/);
    } finally {
        global.Date = RealDate;
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler triggers due reminders and prunes stale completed items', async () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const scheduler = loadFreshModule('../scheduler');
        const now = Date.now();
        const dueSoon = new Date(now - 60 * 1000).toISOString();
        const staleDone = new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString();

        fs.writeFileSync(path.join(dataDir, 'schedule.json'), JSON.stringify([
            { text: '提醒开会', time: dueSoon, done: false },
            { text: '过期提醒', time: staleDone, done: true }
        ], null, 2));

        const alerts = [];
        const timer = scheduler.checkSchedule((text) => {
            alerts.push(text);
        }, { intervalMs: 20 });

        await new Promise((resolve) => setTimeout(resolve, 60));
        clearInterval(timer);

        const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'schedule.json'), 'utf8'));

        assert.deepEqual(alerts, ['提醒开会']);
        assert.equal(stored.length, 1);
        assert.equal(stored[0].text, '提醒开会');
        assert.equal(stored[0].done, true);
    } finally {
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler advances recurring reminders instead of marking them done', async () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const scheduler = loadFreshModule('../scheduler');
        const now = Date.now();
        const dueSoon = new Date(now - 60 * 1000).toISOString();

        fs.writeFileSync(path.join(dataDir, 'schedule.json'), JSON.stringify([
            {
                text: '每日站会',
                time: dueSoon,
                done: false,
                recurrence: { freq: 'daily' }
            }
        ], null, 2));

        const alerts = [];
        const timer = scheduler.checkSchedule((text) => {
            alerts.push(text);
        }, { intervalMs: 20 });

        await new Promise((resolve) => setTimeout(resolve, 60));
        clearInterval(timer);

        const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'schedule.json'), 'utf8'));

        assert.deepEqual(alerts, ['每日站会']);
        assert.equal(stored.length, 1);
        assert.equal(stored[0].done, false);
        assert.equal(new Date(stored[0].time).getTime() > now, true);
    } finally {
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler can remove and update reminders by fuzzy query', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;

    try {
        const scheduler = loadFreshModule('../scheduler');
        scheduler.addSchedule('写日报', '每天上午 9:00');
        scheduler.addSchedule('写周报', '每周五下午 5 点');

        const updated = scheduler.updateSchedule('日报提醒', '9:30');
        const removed = scheduler.removeSchedule('周报那个提醒');
        const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'schedule.json'), 'utf8'));

        assert.match(updated.displayTime, /9:30/);
        assert.equal(removed.text, '写周报');
        assert.equal(stored.length, 1);
        assert.equal(stored[0].text, '写日报');
    } finally {
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});

test('scheduler lists active reminders in chronological order', () => {
    const dataDir = createTempDataDir();
    process.env.LANBAO_DATA_DIR = dataDir;
    const RealDate = Date;

    try {
        const fixedNow = new RealDate('2026-03-26T08:30:00+08:00');

        global.Date = class extends RealDate {
            constructor(...args) {
                super(...(args.length ? args : [fixedNow]));
            }

            static now() {
                return fixedNow.getTime();
            }

            static parse(value) {
                return RealDate.parse(value);
            }

            static UTC(...args) {
                return RealDate.UTC(...args);
            }
        };

        const scheduler = loadFreshModule('../scheduler');
        scheduler.addSchedule('写日报', '每天上午 9:00');
        scheduler.addSchedule('开会', '2026-03-26 19:00');

        const schedules = scheduler.listSchedules();

        assert.equal(schedules.length, 2);
        assert.equal(schedules[0].text, '写日报');
        assert.match(schedules[0].displayTime, /每天/);
        assert.equal(schedules[1].text, '开会');
    } finally {
        global.Date = RealDate;
        delete process.env.LANBAO_DATA_DIR;
        cleanupTempDataDir(dataDir);
    }
});
