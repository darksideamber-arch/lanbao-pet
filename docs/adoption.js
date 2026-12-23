'use strict';
(() => {
    const dialog = document.querySelector('#adoption');
    if (!dialog?.showModal) return;
    const canvas = dialog.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const byId = id => document.getElementById(id);
    const save = byId('save-card'), message = byId('card-message');
    const email = byId('support').href.slice('mailto:'.length);
    const version = document.querySelector('footer span a').textContent.trim();
    const pad = value => String(value).padStart(2, '0');
    const ink = '#153565', blue = '#215fa9', rule = '#a6c0e3';
    const face = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    let artwork, fileName;

    function load(src) {
        const image = new Image();
        image.src = src;
        return image.decode().then(() => image).catch(() => null);
    }
    function text(value, x, y, size, weight = 500, color = ink, align = 'center', family = face) {
        ctx.fillStyle = color;
        ctx.font = weight + ' ' + size + 'px ' + family;
        ctx.textAlign = align;
        ctx.fillText(value, x, y);
    }
    function line(x1,y1,x2,y2) {
        ctx.beginPath();
        ctx.moveTo(x1,y1);
        ctx.lineTo(x2,y2);
        ctx.stroke();
    }
    function sparkle(x,y,r) {
        ctx.save();
        ctx.translate(x,y);
        ctx.scale(r,r);
        ctx.fillStyle = '#f6b935';
        ctx.fill(new Path2D('M0 -1 Q.12 -.12 .79 0 Q.12 .12 0 1 Q-.12 .12 -.79 0 Q-.12 -.12 0 -1Z'));
        ctx.restore();
    }
    function grain() {
        const paper = ctx.getImageData(0,0,canvas.width,canvas.height);
        const data = paper.data;
        for (let i=0; i<data.length; i+=4) {
            const d = 16 * (Math.random() + Math.random() - 1);
            data[i] += d;
            data[i+1] += d;
            data[i+2] += d;
        }
        ctx.putImageData(paper,0,0);
    }
    function draw([pet,logo], date, platform) {
        ctx.fillStyle = '#fdfdf9';
        ctx.fillRect(0,0,1080,1300);
        ctx.fillStyle = '#edf5ff';
        ctx.fillRect(0,993,1080,307);
        ctx.strokeStyle = blue;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.roundRect(28,28,1024,1244,28);
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = rule;
        line(80,171,1000,171);
        if (logo) ctx.drawImage(logo,80,77,190,65);
        else text('Blumi',80,137,72,850,blue,'left');
        text('DESKTOP  COMPANION',540,125,29,600,blue,'center','Menlo, Consolas, monospace');
        text('蓝宝领养证',540,306,108,800);
        text('A D O P T I O N    C E R T I F I C A T E',540,372,29,650,blue);
        sparkle(183,265,44);
        sparkle(897,265,44);
        ctx.fillStyle = '#eaf2fb';
        for (let y=428;y<782;y+=32) {
            for (let x=92;x<995;x+=32) ctx.fillRect(x,y,5,5);
        }
        if (pet) ctx.drawImage(pet,98,353,768,512);
        else text('Blumi',540,662,154,900,blue);
        sparkle(206,542,28);
        sparkle(242,500,14);
        ctx.save();
        ctx.translate(850,732);
        ctx.rotate(-.21);
        ctx.fillStyle = '#fdfdf9df';
        ctx.fillRect(-155,-53,310,106);
        ctx.globalAlpha = .91;
        ctx.strokeStyle = blue;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.roundRect(-153,-51,306,102,9);
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeRect(-142,-40,284,80);
        text('ADOPTED',0,20,56,800,blue,'center','Menlo, Consolas, monospace');
        ctx.restore();
        text('从今天起，我就住在你的桌面啦！',540,875,46,650);
        text(date,82,951,34,550,blue,'left','Menlo, Consolas, monospace');
        text([version,platform].filter(Boolean).join('  ·  '),998,951,34,550,blue,'right');
        ctx.setLineDash([14,12]);
        ctx.lineWidth = 3;
        line(30,993,1050,993);
        ctx.setLineDash([]);
        text('售后保障服务',540,1072,41,700);
        text(email,540,1154,55,650,blue);
        text('安装遇到问题，或有新点子？欢迎来信。',540,1220,33,500,ink);
        grain();
    }
    async function receive(platform) {
        const now = new Date();
        const date = [now.getFullYear(),pad(now.getMonth()+1),pad(now.getDate())].join('.');
        fileName = '蓝宝领养证-' + date + '.png';
        const subject = [version, platform,'问题反馈'].filter(Boolean).join(' · ');
        const body = '遇到的问题或建议：\n\n如何重现（选填）：\n\n' + [version,platform].filter(Boolean).join(' · ');
        byId('card-feedback').href = 'mailto:' + email + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
        canvas.setAttribute('aria-label', ['蓝宝领养证',date,version,platform,'售后保障服务',email].filter(Boolean).join('，'));
        message.textContent = '';
        save.disabled = true;
        artwork ??= Promise.all([load('adopt-blumi.webp'),load('blumi-wordmark.png')]);
        draw(await artwork,date,platform);
        save.disabled = false;
        if (!dialog.open) dialog.showModal();
    }
    const getCard = byId('get-card');
    getCard.hidden = false;
    getCard.onclick = () => receive('');
    document.querySelector('.platforms').addEventListener('click', event => {
        const link = event.target.closest('a[data-file], a[download][href$=".exe"]');
        if (!link || event.defaultPrevented || event.button !== 0) return;
        const mac = link.closest('[data-os="mac"]');
        const arm = link.pathname.endsWith('arm64.dmg') || link.pathname.includes('-arm64');
        const platform = mac ? (arm ? 'Mac · Apple 芯片' : 'Mac · Intel') : (arm ? 'Windows ARM64' : 'Windows x64');
        // Leave file navigation entirely to the browser, including mirror links.
        receive(platform);
    });
    dialog.querySelector('.dismiss').onclick = () => dialog.close();
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    byId('copy-address').onclick = async () => {
        try {
            await navigator.clipboard.writeText(email);
            message.textContent = '已复制邮箱 ' + email;
        } catch {
            message.textContent = '请手动复制邮箱 ' + email;
        }
    };
    save.onclick = () => {
        canvas.toBlob(blob => {
            if (!blob) { message.textContent = '图片生成失败，请重试。'; return; }
            const a = document.createElement('a');
            a.download = fileName;
            a.href = URL.createObjectURL(blob);
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        });
    };
    if (location.hash === '#adopt') receive('');
})();
