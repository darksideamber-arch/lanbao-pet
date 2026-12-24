import { ticketModel, summary } from './ticket-model.mjs';
const api = window.electronAPI;
const invoke = (action, data) => api.invoke('work-desk', action, data);
const $ = (id) => document.getElementById(id);
const paths = {
    left: 'M15 5l-7 7 7 7',
    right: 'M9 5l7 7-7 7',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18M12 11v5m0-9v.35',
    stamp: 'M4 17h16v-2c0-2-2-3-5-3-2-1 1-4 1-6a4 4 0 0 0-8 0c0 2 3 5 1 6-3 0-5 1-5 3zM5 21h14',
    down: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
};
function icon(id) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[id] + '"/></svg>';
}
document.querySelectorAll('[data-i]').forEach((e) => e.insertAdjacentHTML('afterbegin', icon(e.dataset.i)));
const imgs = [
    'assets/report/timecard.png',
    'assets/agents/codex.png',
    'assets/agents/workbuddy.png',
    'assets/agents/deepseek-harness.png',
].map((src) => {
    let i = new Image();
    i.src = src;
    return i;
});
const width = 1122,
    height = 1402,
    reduce = matchMedia('(prefers-reduced-motion: reduce)');
let model,
    lastReport,
    running = false,
    timeout,
    stamped = false,
    audio,
    volume,
    stampAudio,
    ready = false,
    reading = false;
function sheet() {
    let c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
}
const logos = new Map(),
    paper = $('paper').getContext('2d', { willReadFrequently: true }),
    seal = $('seal').getContext('2d');
function inkLogo(img, reverse) {
    const c = document.createElement('canvas');
    c.width = c.height = 60;
    const a = c.getContext('2d');
    a.drawImage(img, 0, 0, 60, 60);
    let im = a.getImageData(0, 0, 60, 60),
        d = im.data;
    for (let i = 0; i < d.length; i += 4) {
        let b = reverse ? Math.max(0, 1 - d[i] / 240) : Math.max(0, Math.min(1, (d[i] - 57) / 108));
        d[i] = 24;
        d[i + 1] = 24;
        d[i + 2] = 27;
        d[i + 3] *= b;
    }
    a.putImageData(im, 0, 0);
    return c;
}
function grain(ctx, stamp = false) {
    let x = stamp ? 553 : 140,
        y = stamp ? 1120 : 225,
        w = stamp ? 445 : 855,
        h = stamp ? 248 : 1086;
    const img = ctx.getImageData(x, y, w, h),
        v = img.data;
    let seed = 78339;
    function rand() {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 4294967296;
    }
    for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
            const k = (j * w + i) * 4;
            if (!v[k + 3]) continue;
            let r = rand(),
                r2 = rand(),
                a = v[k + 3];
            if (stamp) {
                v[k + 3] *= r < 0.084 ? 0.17 : 0.74 + 0.26 * r2;
                if (r < 0.036 && i < w - 1 && j < h - 1) {
                    v[k + 7] *= 0.2;
                    v[k + w * 4 + 3] *= 0.27;
                }
            } else {
                let shade = (r - 0.46) * (y + j > 837 ? 33 : 21);
                for (let p = 0; p < 3; p++) v[k + p] += shade;
                v[k + 3] = a * (r2 < 0.005 ? 0.66 : 0.927 + 0.073 * r2);
            }
        }
    ctx.putImageData(img, x, y);
}
function draw(o) {
    const page = sheet(),
        ctx = page.getContext('2d'),
        print = sheet(),
        g = print.getContext('2d', { willReadFrequently: true });
    ctx.save();
    const outline = new Path2D(
        'M105 240 Q105 212 119 212 Q138 211 138 163 Q139 111 192 111 L398 111 Q443 111 447 164 Q450 206 486 206 L630 205 L637 192 L635 75 L699 18 L784 14 L859 48 L862 160 L873 200 L981 200 Q1016 200 1016 234 L1016 1336 Q1016 1377 975 1377 L146 1377 Q105 1377 105 1336Z',
    );
    ctx.clip(outline);
    ctx.drawImage(imgs[0], 0, 0, width, height);
    ctx.restore();
    g.setTransform(1, 0, 0, 1.058, 0, -9);
    const black = '#1b1a1f',
        blue = '#192f5e',
        font = '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
    function txt(
        s,
        x,
        y,
        size,
        weight = 500,
        align = 'left',
        color = black,
        spacing = 0,
        face = font,
        maxWidth = 850,
    ) {
        g.font = (weight === 500 ? 455 : weight) + ' ' + size + 'px ' + face;
        g.fillStyle = color;
        g.textAlign = align;
        g.textBaseline = 'alphabetic';
        g.letterSpacing = spacing + 'px';
        g.fillText(s, x, y, maxWidth);
    }
    function line(x, y, u, v, c = '#92b6e2', lw = 2.2) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(u, v);
        g.strokeStyle = c;
        g.lineWidth = lw;
        g.stroke();
    }
    line(170, 222, 170, 1304);
    if (o.printed.length !== 1) line(170, 436, 963, 436);
    [339, 534, 654, 745, 830].forEach((y) => line(170, y, 963, y));
    const weekday = '日一二三四五六'[new Date(o.date + 'T12:00:00').getDay()];
    txt(
        o.date.replaceAll('-', '.') + '  周' + weekday,
        208,
        303,
        33,
        450,
        'left',
        black,
        1.8,
        '"SF Mono","Monaco","Consolas",monospace',
    );
    txt('AI 工作小票', 949, 302, 40, 600, 'right', blue, 2.6);
    if (!o.printed.length) {
        txt('暂无已完成的任务', 208, 403, 35, 500, 'left', black, 1);
        txt(o.today ? '任务完成后会自动记在这里' : '这天没有完成记录', 208, 499, 30, 450, 'left', '#58677c', 1);
    }
    o.printed.forEach(({ name, done }, j) => {
        const y = o.printed.length === 1 ? 451 : 403 + 96 * j;
        txt('0' + (j + 1), 203, y, 38, 500, 'left', black, 3);
        const logo = logos.get(name);
        if (logo) g.drawImage(logo, 293, y - 56, 78, 78);
        else {
            g.save();
            g.lineWidth = 3;
            g.strokeStyle = black;
            g.beginPath();
            g.roundRect(304, y - 43, 52, 52, 12);
            g.stroke();
            g.restore();
            txt(name === 'Claude Code' ? '✳' : '···', 330, y - 4, 36, 600, 'center');
        }
        txt(name, 401, y, 40, 500, 'left', black, 1, font, 376);
        txt('× ' + String(done).padStart(2, '0'), 950, y, 40, 500, 'right', black, 2, font, 157);
    });
    txt(o.today ? '今日完成' : '当日完成', 210, 619, 55, 650, 'left', black, 2);
    txt(String(o.total.done), 876, 634, 99, 800, 'right', black, -2, font, 380);
    txt('项', 951, 624, 53, 650, 'right');
    txt('耗时 ' + o.duration, 208, 714, 32, 500, 'left', black, 1.5, font, 288);
    txt('等待确认 ' + o.total.waiting + ' 次', 519, 714, 32, 500, 'left', black, 1.6, font, 246);
    txt('出错 ' + o.total.error + ' 次', 948, 714, 32, 500, 'right', black, 1.5, font, 161);
    txt('七日完成量', 207, 802, 35, 600, 'left', black, 2);
    txt('共 ' + o.sum + ' 项', 946, 802, 35, 550, 'right', black, 2, font, 380);
    line(198, 994, 944, 994, '#385783', 2.4);
    const crossesMonth = o.week[0].date.slice(0, 7) !== o.week.at(-1).date.slice(0, 7);
    o.week.forEach((day, k) => {
        const x = 267 + k * 101,
            h = (day.done / o.max) * 108,
            selected = day.date === o.date;
        g.fillStyle = selected ? '#284879' : '#89a3c5';
        g.fillRect(x - 32, 994 - h, 64, h);
        txt(day.done, x, 981 - h, 32, selected ? 650 : 500, 'center', black, 0, font, 90);
        txt(
            crossesMonth ? day.date.slice(5).replace('-', '/') : day.date.slice(-2),
            x,
            1030,
            crossesMonth ? 25 : 30,
            selected ? 700 : 500,
            'center',
            selected ? blue : black,
            0,
            font,
            95,
        );
    });
    grain(g);
    // A bright lower lip and darker upper edge model shallow impressions in white stock.
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,1)';
    ctx.shadowBlur = 1.45;
    ctx.shadowOffsetY = 2.15;
    ctx.shadowOffsetX = -width;
    ctx.drawImage(print, width, 0);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(29,39,67,.22)';
    ctx.shadowOffsetY = -1.25;
    ctx.shadowOffsetX = -width;
    ctx.shadowBlur = 1.5;
    ctx.drawImage(print, width, 0);
    ctx.restore();
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(print, 0, 0);
    ctx.restore();
    return page;
}
function makeSeal() {
    const c = sheet(),
        g = c.getContext('2d', { willReadFrequently: true });
    g.save();
    g.translate(763, 1230);
    g.rotate(-0.153);
    g.fillStyle = g.strokeStyle = '#253675';
    g.lineWidth = 4.3;
    g.strokeRect(-163, -40, 326, 80);
    g.font = 'bold 45px Georgia,"Times New Roman",serif';
    g.textAlign = 'center';
    g.letterSpacing = '1.5px';
    g.fillText('CHECKED IN', 0, 15, 288);
    g.restore();
    grain(g, true);
    seal.drawImage(c, 0, 0);
}

const clamp = (x) => Math.min(1, Math.max(x, 0)),
    smooth = (x) => x * x * (3 - 2 * x);
function notify(txt) {
    clearTimeout(timeout);
    $('msg').textContent = txt;
    $('msg').hidden = false;
    timeout = setTimeout(() => ($('msg').hidden = true), 1500);
}
async function prepareSound() {
    try {
        const { soundEnabled, soundVolume, doNotDisturb } = await api.invoke('get-settings');
        const level = soundEnabled && !doNotDisturb ? soundVolume : 0;
        if (!level && !audio) return;
        if (!audio) {
            audio = new AudioContext({ latencyHint: 'interactive' });
            volume = audio.createGain();
            volume.connect(audio.destination);
        }
        volume.gain.value = level;
        if (!level) return;
        if (audio.state === 'suspended') audio.resume().catch(() => {});
        if (!stampAudio) {
            stampAudio = new Audio('./assets/sounds/confirm/dragon-studio-seal-approved-570445.mp3');
            stampAudio.preload = 'auto';
        }
        stampAudio.volume = level;
    } catch (error) {
        console.warn('打卡机音效加载失败', error);
    }
}
function stampSound() {
    if (!stampAudio || !volume.gain.value) return;
    // Skip the quiet lead-in so the first impact coincides with the ink.
    stampAudio.currentTime = 0.04;
    stampAudio.play().catch(() => {
        clickSound(311, 0.13, 0.13);
        clickSound(740, 0.04, 0.04);
    });
}
function clickSound(freq, len, gain) {
    if (!audio || audio.state !== 'running' || !volume.gain.value) return;
    const t = audio.currentTime,
        g = audio.createGain(),
        p = audio.createOscillator();
    p.type = 'triangle';
    p.frequency.setValueAtTime(freq, t);
    p.frequency.exponentialRampToValueAtTime(freq * 0.31, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    p.connect(g);
    g.connect(volume);
    p.start(t);
    p.stop(t + len);
}
function sync(busy, status) {
    running = busy;
    $('status').textContent = status;
    $('press').classList.toggle('busy', busy);
    for (let b of $('press').querySelectorAll('button')) b.disabled = busy;
    $('ink').hidden = !stamped;
    $('prev').disabled = busy || !model?.previous;
    $('next').disabled = busy || !model?.next;
}
function pos(p) {
    $('card').style.transform = 'translate3d(0,' + (1 - p) * 96.4 + '%,0)';
    $('printing').style.opacity = clamp(p * 5);
}
function plonk(p) {
    $('seal').style.opacity = clamp(p * 2);
    $('seal').style.transform = 'scale(' + (1 + 0.3 * Math.pow(1 - p, 3)) + ')';
    $('face').style.transform = 'translateY(' + Math.sin(Math.PI * p) * 0.27 + 'cqw)';
}
let lastTick = 0;
function feed(t) {
    let progress = 0;
    // The rollers catch the leading edge, advance in short steps, then release.
    if (t < 0.14) progress = 0;
    else if (t < 0.39) progress = 0.135 * smooth(clamp((t - 0.14) / 0.25));
    else if (t < 0.5) progress = 0.135;
    else if (t < 1.67) {
        const k = ((t - 0.5) / 1.17) * 11,
            j = Math.floor(k);
        progress = 0.135 + (0.865 * (j + smooth(clamp((k - j) / 0.91)))) / 11;
        if (j > lastTick) {
            clickSound(910, 0.033, 0.031);
            lastTick = j;
        }
    } else progress = 1;
    pos(progress);
}
async function punch() {
    if (!model || running) return;
    $('msg').hidden = true;
    sync(true, '盖章中');
    $('punch').classList.add('pressed');
    await prepareSound();
    const start = performance.now();
    let struck = false;
    function step(now) {
        const t = reduce.matches ? 1 : (now - start) / 1000;
        if (t >= 0.08) {
            if (!struck) {
                struck = true;
                stamped = true;
                stampSound();
            }
            plonk(clamp((t - 0.08) / 0.18 + 0.35));
            pos(1 - 0.004 * Math.sin(Math.PI * clamp((t - 0.08) / 0.19)));
        }
        if (t < 0.27) return requestAnimationFrame(step);
        $('punch').classList.remove('pressed');
        sync(false, '已打卡');
    }
    requestAnimationFrame(step);
}
function output() {
    const c = sheet(),
        g = c.getContext('2d');
    g.drawImage($('paper'), 0, 0);
    g.globalCompositeOperation = 'multiply';
    if (stamped) g.drawImage($('seal'), 0, 0);
    const out = document.createElement('canvas');
    out.width = 970;
    out.height = 1402;
    out.getContext('2d').drawImage(c, -76, 0);
    return out;
}

function showModel(next, page) {
    model = next;
    paper.clearRect(0, 0, width, height);
    paper.drawImage(page, 0, 0);
    $('day').textContent = model.date.slice(5).replace('-', '.');
    $('day').title = model.date + ' · 回到今天';
    $('paper').setAttribute('aria-label', summary(model));
    model.week.forEach(({ date, done }, i) => {
        const b = $('bars').children[i];
        b.title = date + ' · 完成 ' + done + ' 项';
        b.setAttribute('aria-label', b.title);
        b.setAttribute('aria-pressed', String(model.date === date));
    });
    if (model.unsaved) notify('统计暂未保存，请检查磁盘空间');
}
function emitTicket(next, page, animate) {
    // A live refresh updates the same ticket. A new print always starts blank.
    if (!animate) {
        showModel(next, page);
        return;
    }
    const retract = model && !reduce.matches ? 0.43 : 0;
    sync(true, '出票中');
    lastTick = 0;
    if (!reduce.matches) clickSound(474, 0.085, 0.07);
    const start = performance.now();
    let changed = false;
    function step(now) {
        const t = reduce.matches ? retract + 1.67 : (now - start) / 1000;
        if (t < retract) {
            pos(1 - smooth(clamp(t / retract)));
        } else {
            if (!changed) {
                stamped = false;
                plonk(0);
                showModel(next, page);
                changed = true;
            }
            feed(t - retract);
        }
        if (t < retract + 1.67) requestAnimationFrame(step);
        else sync(false, '待打卡');
    }
    requestAnimationFrame(step);
}
// An empty selection follows today at midnight. Reading new aggregates alone
// never replays the printer or makes sounds.
let selection = '';
async function read(date = selection, animate = false) {
    if (!ready || running || reading) return;
    reading = true;
    try {
        const { report } = await invoke('read', { date });
        // A click can win the race against a background refresh on focus.
        if (running) return;
        selection = report.date === report.options[0] ? '' : report.date;
        const signature = JSON.stringify(report);
        if (!animate && signature === lastReport) return;
        const next = ticketModel(report, model?.anchor);
        const print = animate || model?.date !== next.date;
        if (print) {
            await prepareSound();
            if (running) return;
        }
        emitTicket(next, draw(next), print);
        lastReport = signature;
    } catch (e) {
        notify('暂时无法读取日报');
        console.warn('读取小票失败', e);
    } finally {
        reading = false;
    }
}
async function save() {
    $('save').disabled = true;
    try {
        const png = output().toDataURL('image/png').split(',')[1];
        if (await invoke('save', { png, date: model.date })) notify('透明小票已保存');
    } catch {
        notify('保存失败，请选择可写的 PNG 文件');
    } finally {
        $('save').disabled = running;
    }
}
for (let i = 0; i < 7; i++) {
    const b = document.createElement('button');
    b.onclick = () => read(model.week[i].date, true);
    $('bars').append(b);
}
$('punch').onclick = punch;
$('day').onclick = () => read('', true);
$('prev').onclick = () => read(model.previous, true);
$('next').onclick = () => read(model.next, true);
$('save').onclick = save;
$('copy').onclick = () => {
    api.send('copy-text', summary(model));
    notify('日报已复制');
};
$('info').onclick = async () => {
    $('info').disabled = true;
    try {
        if (await invoke('info')) {
            await read();
            notify(model?.unsaved ? '清空未能保存，请检查磁盘空间' : '工作统计已清空');
        }
    } catch {
        notify('暂时无法打开统计说明');
    } finally {
        $('info').disabled = false;
    }
};
$('close').onclick = () => invoke('close');
$('ink').onclick = punch;
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') invoke('close');
    if (!model || running || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft' && model.previous) read(model.previous, true);
    if (e.key === 'ArrowRight' && model.next) read(model.next, true);
});
let ignoring = false;
document.addEventListener('mousemove', (e) => {
    if (e.buttons) return;
    let hit = !!e.target.closest('#face,#base,#extra,button');
    if (!hit && e.target.closest('#card')) {
        const r = $('paper').getBoundingClientRect();
        const x = Math.floor(((e.clientX - r.left) * width) / r.width),
            y = Math.floor(((e.clientY - r.top) * height) / r.height);
        hit = paper.getImageData(x, y, 1, 1).data[3] > 32;
    }
    if (ignoring === hit) {
        ignoring = !hit;
        invoke('transparent', { ignore: ignoring });
    }
});
sync(true, '待机');
try {
    await Promise.all(imgs.map((img) => img.decode()));
    await document.fonts.ready;
    logos.set('Codex', inkLogo(imgs[1], false));
    logos.set('WorkBuddy', inkLogo(imgs[2], true));
    logos.set('DeepSeek Harness', imgs[3]);
    makeSeal();
    pos(0);
    plonk(0);
    ready = true;
    running = false;
    await read();
    window.addEventListener('focus', () => read());
    setInterval(() => {
        if (!document.hidden) read();
    }, 5000);
} catch (e) {
    notify('小票素材加载失败，请重新打开');
    console.warn(e);
}
