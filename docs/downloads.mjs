import {releaseCounts} from './download-counts.mjs?v=2';
const status = document.querySelector('#updated');
const refresh = document.querySelector('#refresh');
const total = document.querySelector('#total');
const tbody = document.querySelector('tbody');
const repo = 'darksideamber-arch/lanbao-pet';
const number = n => n.toLocaleString('zh-CN');

function show(rows) {
    const max = Math.max(1,...rows.map(row=>row.total));
    tbody.replaceChildren();
    for (const row of rows) {
        const tr = tbody.insertRow();
        const title = document.createElement('th');
        title.scope = 'row';
        const link = document.createElement('a');
        link.href = 'https://github.com/' + repo + '/releases/tag/' + encodeURIComponent(row.tag);
        link.textContent = row.tag;
        title.append(link);
        tr.append(title);
        for (const key of ['adoptions','mac','setup','portable','total']) {
            const cell = tr.insertCell();
            cell.textContent = row[key] === null ? '—' : number(row[key]);
            if (key === 'total') {
                const bar = document.createElement('i');
                bar.style.setProperty('--fill', (100*row.total/max) + '%');
                cell.prepend(bar);
            }
        }
    }
    const adoptions = document.querySelector('#adoptions');
    const counted = rows.filter(row => row.adoptions !== null);
    adoptions.querySelector('strong').textContent = number(counted.reduce((sum,row)=>sum+row.adoptions,0));
    adoptions.hidden = !counted.length;
    total.querySelector('strong').textContent = number(rows.reduce((sum,row)=>sum+row.total,0));
    total.hidden = false;
}

async function update() {
    refresh.disabled = true;
    status.textContent = '正在读取 GitHub 发布记录…';
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),15000);
    try {
        const releases = [];
        for (let page=1; ;page++) {
            const url = 'https://api.github.com/repos/' + repo + '/releases?per_page=100&page=' + page;
            const res = await fetch(url, {signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-cache'});
            if (!res.ok) throw new Error('GitHub ' + res.status);
            const batch = await res.json();
            releases.push(...batch);
            if (batch.length < 100) break;
        }
        const rows = releaseCounts(releases);
        show(rows);
        status.textContent = rows.length + ' 个正式版 · 读取于 ' + new Date().toLocaleString('zh-CN',{hour12:false});
    } catch {
        status.textContent = (total.hidden ? '' : '保留上次结果。') + '暂时无法读取 GitHub 数据，请稍后刷新。';
    } finally {
        clearTimeout(timeout);
        refresh.disabled = false;
    }
}
refresh.onclick = update;
update();
