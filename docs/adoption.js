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
    const ink = '#302e2b', brass = '#805e32', brand = '#008efa';
    const face = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    let artwork, fileName;

    function load(src) {
        const image = new Image();
        image.src = src;
        return image.decode().then(() => image).catch(() => null);
    }
    function text(value, x, y, size, weight = 500, color = ink, align = 'center', family = face, maxWidth = 1080) {
        ctx.fillStyle = color;
        ctx.font = weight + ' ' + size + 'px ' + family;
        ctx.textAlign = align;
        ctx.fillText(value, x, y, maxWidth);
    }
    function line(x1,y1,x2,y2) {
        ctx.beginPath();
        ctx.moveTo(x1,y1);
        ctx.lineTo(x2,y2);
        ctx.stroke();
    }
    function rounded(x,y,w,h,r) {
        const p = new Path2D();
        p.roundRect(x,y,w,h,r);
        return p;
    }
    function gradient(x1,y1,x2,y2,...colors) {
        const fill = ctx.createLinearGradient(x1,y1,x2,y2);
        colors.forEach((color,i) => fill.addColorStop(i/(colors.length-1),color));
        return fill;
    }
    function stroke(path,color,width) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke(path);
    }
    function raised(path,fill,color,blur,y) {
        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = blur;
        ctx.shadowOffsetY = y;
        ctx.fillStyle = fill;
        ctx.fill(path);
        ctx.restore();
    }
    // Low relief on the leather, much finer fibres across the paper.
    function grain() {
        const {width:w,height:h} = canvas;
        const paper = ctx.getImageData(0,0,w,h);
        const pixels = paper.data;
        const rough = new Float32Array(w*h);
        for (let i=0;i<rough.length;i++) rough[i] = Math.random() - .5;
        for (let i=0;i<rough.length;i++) {
            const x=i%w, y=Math.floor(i/w);
            const leather = x<62 || x>w-62 || y<62 || y>h-62;
            const texture = rough[i] + .42*(rough[i-1]||0) + .44*(rough[i+w-1]||0);
            const d = leather ? 37*texture : 19*texture;
            pixels[4*i] += d;
            pixels[4*i+1] += d;
            pixels[4*i+2] += d;
        }
        ctx.putImageData(paper,0,0);
    }
    function cover() {
        ctx.clearRect(0,0,1080,1300);
        const edge = rounded(0,0,1080,1300,52);
        ctx.fillStyle = gradient(0,0,810,1300,'#b68960','#916040','#7d5036','#5e3928');
        ctx.fill(edge);
        stroke(rounded(4,5,1072,1291,48),'#341a10a6',8);
        stroke(rounded(8,9,1064,1282,44),'#ffe4b781',4);
        stroke(rounded(48,49,984,1202,19),'#44220f92',5);
        stroke(rounded(46,46,988,1208,21),'#ffdbab49',3);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.setLineDash([13,10]);
        const seam = rounded(28,28,1024,1244,29);
        ctx.translate(0,2);
        stroke(seam,'#3f2315c7',6);
        ctx.translate(0,-2);
        stroke(seam,'#efd8b4',3.3);
        ctx.restore();
    }
    function paperStock() {
        const sheet = new Path2D();
        sheet.moveTo(62,78);
        sheet.arcTo(62,62,78,62,16);
        sheet.arcTo(1018,62,1018,78,16);
        sheet.lineTo(1018,934);
        sheet.arc(1018,954,20,-Math.PI/2,Math.PI/2,true);
        sheet.arcTo(1018,1238,1002,1238,16);
        sheet.arcTo(62,1238,62,1222,16);
        sheet.lineTo(62,974);
        sheet.arc(62,954,20,Math.PI/2,-Math.PI/2,true);
        sheet.closePath();
        raised(sheet,gradient(75,70,950,1238,'#fffef8','#f9f7ef','#fffdf7','#f5f1e7'),'#281506c9',18,9);
        ctx.save();
        ctx.clip(sheet);
        ctx.fillStyle = gradient(0,954,0,1240,'#faf6eb','#f7f1e4','#f2ebdd');
        ctx.fillRect(62,954,956,286);
        // A shallow centre fold and individual fibres in the paper.
        ctx.fillStyle = gradient(488,0,601,0,'#a77f4800','#8e693609','#ffffff2e','#ffffff00');
        ctx.fillRect(488,62,113,1176);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#6258410e';
        for (let i=0;i<14500;i++) {
            const x = Math.random()*1080, y = Math.random()*1300;
            line(x,y,x+Math.random()*9-2,y+Math.random()*8-6);
        }
        ctx.strokeStyle = '#a28b70';
        ctx.lineWidth = 2;
        ctx.setLineDash([12,11]);
        line(102,954,978,954);
        ctx.restore();
        stroke(sheet,'#ffffffca',2);
    }
    function ornament(x,y) {
        ctx.save();
        ctx.translate(x,y);
        ctx.fillStyle = '#b08b4f';
        ctx.fill(new Path2D('M0 -16 Q2 -3 13 0 Q2 3 0 16 Q-2 3 -13 0 Q-2 -3 0 -16Z'));
        ctx.restore();
    }
    function heading() {
        ctx.save();
        ctx.shadowColor = '#fff';
        ctx.shadowOffsetY = 3;
        text('蓝 宝 领 养 证',540,206,85,800);
        text('A D O P T I O N    C E R T I F I C A T E',540,268,25,650,brass);
        ctx.restore();
        ctx.strokeStyle = '#b09561';
        ctx.lineWidth = 2;
        line(135,259,225,259);
        line(855,259,945,259);
        ornament(245,259);
        ornament(835,259);
    }
    function photo(pet) {
        ctx.save();
        ctx.translate(335,567);
        ctx.rotate(-.08);
        const print = rounded(-207,-228,414,456,4);
        raised(print,'#fffefa','#41291350',23,14);
        raised(print,'#fffefa','#361b0e42',5,4);
        ctx.fillStyle = gradient(0,-207,0,149,'#dbd4c7','#efe9dd','#f6f3ec');
        ctx.fillRect(-186,-207,372,355);
        ctx.save();
        ctx.beginPath();
        ctx.rect(-186,-207,372,355);
        ctx.clip();
        ctx.fillStyle = '#ffffff80';
        for (let y=-185;y<148;y+=30) {
            for (let x=-164;x<184;x+=30) {
                ctx.beginPath();ctx.arc(x,y,2.4,0,Math.PI*2);ctx.fill();
            }
        }
        if (pet) ctx.drawImage(pet,-225,-174,450,300);
        else text('Blumi',0,15,87,800,brand);
        ctx.restore();
        stroke(rounded(-186,-207,372,355,1),'#73593f2a',2);
        text('B L U M I',-64,203,29,700,ink,'center','Menlo, Consolas, monospace');
        // Bent steel wire hooks over the top of the print.
        ctx.translate(-116,-216);
        ctx.rotate(.23);
        const wire = new Path2D('M22 14 V-20 A22 22 0 0 0 -22 -20 V70 A16 16 0 0 0 10 70 V-4');
        ctx.lineCap = 'round';
        ctx.shadowColor = '#33230f66';
        ctx.shadowOffsetY = 5;
        ctx.shadowOffsetX = 3;
        ctx.shadowBlur = 5;
        stroke(wire,'#79562c',10);
        ctx.shadowColor = 'transparent';
        stroke(wire,gradient(-15,-35,14,66,'#fff1bd','#b7803c','#ffeca7','#c08e48','#ffe6a0'),7);
        ctx.restore();
    }
    function seal() {
        ctx.save();
        ctx.translate(487,742);
        ctx.rotate(-.24);
        const dye = '#a93626';
        ctx.globalAlpha = .84;
        const circle = r => {
            const p = new Path2D();
            p.arc(0,0,r,0,Math.PI*2);
            return p;
        };
        stroke(circle(100),dye,6);
        stroke(circle(90),dye,2);
        ctx.setLineDash([2,6]);
        stroke(circle(81),dye,3);
        ctx.setLineDash([]);
        text('★',0,-32,33,700,dye);
        text('ADOPTED',0,12,29,800,dye,'center','Georgia, serif',137);
        ctx.strokeStyle = dye;
        ctx.lineWidth = 2;
        line(-65,-21,65,-21);
        line(-65,24,65,24);
        text('BLUMI',0,53,22,700,dye,'center','Georgia, serif');
        ctx.restore();
    }
    function records(logo,date,platform) {
        const field = (name,value,top) => {
            text(name,612,top,30,550,'#6b6156','left');
            if (value) text(value,612,top+68,42,650,ink,'left',face,332);
            else if (logo) ctx.drawImage(logo,608,top+15,188,64);
            else text('Blumi',612,top+68,55,800,brand,'left');
            ctx.strokeStyle = '#bbad97';
            ctx.lineWidth = 2;
            line(612,top+91,948,top+91);
        };
        field('桌宠姓名','',368);
        field('领养日期',date,527);
        const os = platform.startsWith('Mac') ? 'Mac' : 'Windows';
        field('桌宠版本',(platform ? os+'  ·  ' : '')+version.replace(/^Blumi /,'v'),686);
    }
    function support() {
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#b8a78c';
        line(144,1033,365,1033);
        line(715,1033,936,1033);
        text('售后保障服务',540,1047,42,700);
        text(email,540,1131,51,650,ink);
        text('安装或使用遇到问题，欢迎来信反馈。',540,1197,32,500,'#5b5248');
    }
    function draw([pet,logo], date, platform) {
        cover();
        paperStock();
        heading();
        photo(pet);
        records(logo,date,platform);
        seal();
        text('从今天起，我就住在你的桌面啦！',540,901,44,600);
        support();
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
