'use strict';
(() => {
    const byId = id => document.getElementById(id);
    const dialog = byId('adoption');
    if (!dialog?.showModal) return;
    const canvas = dialog.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const tag = byId('tag-body');
    const rear = byId('rear-thread'), front = byId('front-thread');
    const save = byId('save-card'), confirm = byId('confirm-adoption');
    const message = byId('card-message');
    const email = byId('support').href.slice('mailto:'.length);
    const release = document.querySelector('footer span a');
    const version = release.pathname.split('/').pop();
    const receipt = release.href.replace('/releases/tag/', '/releases/download/') + '/Blumi-adoption.txt';
    const key = 'blumi:adoption:' + version;
    const pad = value => String(value).padStart(2, '0');
    let artwork, date, issued, opening = 0;

    function previousDate() {
        try {
            const value = localStorage.getItem(key);
            if (/^\d{4}\.\d{2}\.\d{2}$/.test(value)) return value;
        } catch { /* Private browsing can restrict storage. */ }
        return issued;
    }

    // Only a confirmed download requests the public, version-specific receipt.
    // No account, device identifier, or adoption date is sent to GitHub.
    function issue() {
        if (previousDate()) return;
        issued = date;
        try { localStorage.setItem(key, date); } catch { /* Deduplicate in this tab. */ }
        fetch(receipt, {
            mode:'no-cors', credentials:'omit', referrerPolicy:'no-referrer',
            cache:'no-store', keepalive:true
        }).catch(() => { /* Statistics must never interrupt an installer download. */ });
    }

    function load(img, name) {
        return new Promise((resolve, reject) => {
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = 'adoption/' + name + '.webp?v=3';
        });
    }
    function prepare() {
        artwork ??= Promise.all([load(rear,'rear'),load(new Image(),'card'),load(front,'cord')])
            .catch(() => { artwork = null; return null; });
        return artwork;
    }

    function draw(card) {
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(card,0,0);
        // Coordinates of the blank date line on the original 3× printed tag.
        ctx.save();
        ctx.scale(3,3);
        ctx.translate(355,278);
        ctx.rotate(.044);
        ctx.font = '600 19px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        if ('letterSpacing' in ctx) ctx.letterSpacing = '.8px';
        const label = '领养日期   ' + date + '     ·     ' + version.toUpperCase();
        ctx.fillStyle = '#fff';
        ctx.fillText(label,0,387.4,480);
        ctx.fillStyle = '#78614b';
        ctx.fillText(label,0,386,480);
        const creator = document.querySelector('footer .creator').textContent;
        ctx.font = 'italic 600 15px "Avenir Next", "Segoe UI", sans-serif';
        ctx.fillStyle = '#826b52';
        ctx.fillText(creator,0,646);
        const offset = Math.ceil(ctx.measureText(creator).width/2) + 14;
        ctx.fillStyle = '#bba88f';
        ctx.fillRect(-offset-54,640,54,1);
        ctx.fillRect(offset,640,54,1);
        ctx.restore();
        canvas.setAttribute('aria-label', [
            'Blumi 领养证',date,version,'功能介绍','AI 监工','工作陪伴','记事提醒','角色工厂',
            '我帮你盯进度、记要事，你来选今天的工作搭档。售后保障服务',email,creator
        ].join('，'));
    }

    function platformName(link) {
        const arm = link.pathname.includes('-arm64');
        if (link.pathname.endsWith('.dmg')) return arm ? 'Mac · Apple 芯片' : 'Mac · Intel';
        return ['Windows',arm ? 'ARM64' : 'x64',link.pathname.endsWith('-setup.exe') ? '安装版' : '便携版',
            link.hasAttribute('download') ? '备用下载' : ''].filter(Boolean).join(' · ');
    }
    async function receive(link) {
        const id = ++opening;
        const now = new Date();
        const previous = previousDate();
        date = previous || [now.getFullYear(),pad(now.getMonth()+1),pad(now.getDate())].join('.');
        const platform = link ? platformName(link) : '';
        const subject = ['Blumi ' + version,platform,'问题反馈'].filter(Boolean).join(' · ');
        const body = '遇到的问题或建议：\n\n如何重现（选填）：\n\n' + [version,platform].filter(Boolean).join(' · ');
        byId('card-feedback').href = byId('tag-email').href = 'mailto:' + email + '?subject=' +
            encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
        byId('card-platform').textContent = platform || 'Blumi · ' + version;
        message.textContent = '正在准备领养证…';
        dialog.querySelector('.paper').style.visibility = 'hidden';
        save.disabled = true;
        confirm.hidden = true;
        confirm.removeAttribute('href');
        confirm.removeAttribute('download');
        function enableDownload() {
            if (!link || id !== opening || !dialog.open) return;
            confirm.hidden = false;
            confirm.href = link.href;
            if (link.hasAttribute('download')) confirm.download = link.download;
            confirm.textContent = save.disabled ? '直接下载' : previous ? '再次下载' : '领养并下载';
        }
        dialog.showModal();
        // Let slow connections bypass a stalled preview, without counting a missing certificate.
        const fallback = setTimeout(enableDownload, 5000);
        const images = await prepare();
        clearTimeout(fallback);
        if (id !== opening || !dialog.open) return;
        if (!images) {
            message.textContent = link ? '领养证暂时加载失败，仍可下载安装包。' : '领养证加载失败，请稍后重试。';
            enableDownload();
            return;
        }
        draw(images[1]);
        dialog.querySelector('.paper').style.visibility = '';
        save.disabled = false;
        enableDownload();
        message.textContent = '';
        swing(-.45);
    }

    const platforms = document.querySelector('.platforms');
    platforms.addEventListener('toggle', event => { if (event.target.open) prepare(); }, true);
    platforms.addEventListener('click', event => {
        const link = event.target.closest('a[data-file], a[download][href$=".exe"]');
        if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
            event.altKey || event.shiftKey) return;
        event.preventDefault();
        receive(link);
    });
    confirm.onclick = event => {
        if (event.defaultPrevented || !confirm.hasAttribute('href')) return;
        if (!save.disabled) issue();
        confirm.textContent = '再次下载';
        message.textContent = '已请求下载，请查看浏览器的下载列表。';
    };
    byId('get-card').hidden = false;
    byId('get-card').onclick = () => receive();
    dialog.querySelector('.dismiss').onclick = () => dialog.close();
    dialog.addEventListener('click', event => {
        const r = dialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    byId('copy-address').onclick = async () => {
        try {
            await navigator.clipboard.writeText(email);
            message.textContent = '已复制邮箱 ' + email;
        } catch { message.textContent = '请手动复制邮箱 ' + email; }
    };
    save.onclick = () => {
        const output = document.createElement('canvas');
        output.width = canvas.width;
        output.height = canvas.height;
        const g = output.getContext('2d');
        for (const layer of [rear,canvas,front]) g.drawImage(layer,0,0);
        const fileName = 'Blumi-领养证-' + date + '.png';
        output.toBlob(blob => {
            if (!blob) { message.textContent = '图片生成失败，请重试。'; return; }
            const a = document.createElement('a');
            a.download = fileName;
            a.href = URL.createObjectURL(blob);
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href),30000);
        });
    };

    // Rotate just the paper around the eyelet. PNG export always uses its resting pose.
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let angle = 0, frame, drag;
    function render() { tag.style.transform = 'rotate(' + angle + 'rad)'; }
    function swing(velocity) {
        cancelAnimationFrame(frame);
        let last = performance.now();
        function tick(t) {
            const dt = Math.min((t-last)/1000,.03);
            last = t;
            velocity += (-94*angle-5.35*velocity)*dt;
            angle += velocity*dt;
            if (reduced.matches || !dialog.open || (Math.abs(angle)<.0005 && Math.abs(velocity)<.005)) angle = 0;
            else frame = requestAnimationFrame(tick);
            render();
        }
        frame = requestAnimationFrame(tick);
    }
    tag.onpointerdown = e => {
        if (!e.isPrimary || e.button !== 0 || reduced.matches || e.target.closest('a')) return;
        cancelAnimationFrame(frame);
        drag = {id:e.pointerId,x:e.clientX,start:angle};
        tag.setPointerCapture(e.pointerId);
    };
    tag.onpointermove = e => {
        if (drag?.id !== e.pointerId) return;
        angle = Math.max(-.10,Math.min(.10,drag.start+(drag.x-e.clientX)/tag.clientWidth*1.6));
        render();
    };
    tag.onlostpointercapture = () => {
        drag = null;
        swing(Math.abs(angle)<.012 ? -.92 : 0);
    };
    if (location.hash === '#adopt') receive();
})();
