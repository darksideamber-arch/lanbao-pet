'use strict';
(() => {
    const $ = id => document.getElementById(id);
    const dialog = $('workshop'), canvas = dialog.querySelector('canvas');
    const labels = { idle:'待机', serve:'互动', eat:'吃饭', sleep:'睡觉', coffee:'咖啡' };
    const keys = Object.keys(labels);
    const defaults = () => ({ zoom: 100, panX: 0, panY: 0 });
    const invoke = (action, data) => window.electronAPI.invoke('skin-workshop', action, data);
    const empty = 'assets/sprites/pet_idle.webp';
    let images = {}, slot = 'idle', previous = '', busy = false;

    function message(text, error = false) {
        $('skin-result').textContent = text;
        $('skin-result').classList.toggle('error', error);
        if (text) $('skin-result').scrollIntoView({block:'nearest'});
    }

    async function run(task) {
        if (busy) return;
        busy = true;
        message('');
        try { await task(); }
        catch (error) { message(error.message.split('Error: ').pop(), true); }
        finally { busy = false; }
    }

    function button(title, action, cls = '') {
        const btn = document.createElement('button');
        btn.className = 'btn ' + cls;
        btn.textContent = title;
        btn.onclick = () => run(action);
        return btn;
    }

    function dispose(group) {
        for (const image of Object.values(group)) URL.revokeObjectURL(image.img.src);
    }

    function switchView(editing, title) {
        $('gallery').hidden = editing;
        $('editor').hidden = !editing;
        $('workshop-title').textContent = title;
        if (!dialog.open) dialog.showModal();
        dialog.scrollTop = 0;
    }

    async function gallery() {
        const data = await window.electronAPI.invoke('settings-window-state');
        const list = $('gallery');
        list.replaceChildren();
        switchView(false, '我的皮肤');
        dispose(images);
        images = {};
        const files = { lanbao:'pet_idle', niuma:'horse_idle', caishen:'pet_caishen', zhenhuan:'pet_zhenhuan' };
        const preview = id => 'assets/sprites/' + files[id] + '.webp';
        const builtins = PERSONA_OPTIONS.map(p => ({ id:'builtin:' + p.id, name:p.name, preview:preview(p.id) }));
        for (const item of [{ id:'', name:'跟随性格', preview:preview(data.settings.petForm) }, ...builtins, ...data.skins]) {
            const row = document.createElement('div');
            row.className = 'item';
            const thumb = new Image();
            thumb.src = item.preview || item.states.idle + '?v=' + Date.now();
            const name = document.createElement('span');
            name.textContent = item.name;
            const selected = item.id === data.settings.skinId;
            row.append(thumb, name, button(selected ? '使用中' : '使用', async () => {
                await invoke('apply', item);
                await gallery();
            }));
            if (!item.preview) {
                row.append(button('编辑', () => edit(item)), button('导出', async () => {
                    if (await invoke('export', item)) message('皮肤包已导出');
                }), button('删除', async () => {
                    if (!confirm('将「' + item.name + '」移到废纸篓？正在使用时会恢复默认皮肤。')) return;
                    await invoke('remove', item);
                    await gallery();
                }, 'remove'));
            }
            list.append(row);
        }
        list.append(button('＋ 添加皮肤', () => edit(), 'primary'));
    }

    async function edit(item) {
        dispose(images);
        images = {};
        slot = 'idle';
        previous = item?.id || '';
        $('skin-name').value = previous;
        switchView(true, previous ? '编辑皮肤' : '添加皮肤');
        render();
        if (previous) await decode(await invoke('read', item));
    }

    async function decode(files) {
        const next = {};
        try {
            for (const [key, bytes] of Object.entries(files)) {
                const type = await invoke('inspect', bytes);
                const img = new Image();
                img.src = URL.createObjectURL(new Blob([bytes], {type:'image/' + (type === 'jpg' ? 'jpeg' : type)}));
                next[key] = { img, bytes, ...defaults() };
                await img.decode();
            }
        } catch (error) {
            dispose(next);
            throw error;
        }
        for (const key of Object.keys(next)) if (images[key]) URL.revokeObjectURL(images[key].img.src);
        Object.assign(images, next);
        render();
    }

    function draw(target, source) {
        const ctx = target.getContext('2d');
        const side = target.width;
        ctx.clearRect(0,0,side,side);
        if (!source) return;
        const { img, zoom, panX, panY } = source;
        const factor = side / Math.max(img.naturalWidth, img.naturalHeight) * zoom / 100;
        const width = img.naturalWidth * factor, height = img.naturalHeight * factor;
        ctx.drawImage(img, (side-width)/2 + side*panX/100, (side-height)/2 + side*panY/100, width, height);
    }

    function render() {
        const selected = images[slot];
        draw(canvas, selected || images.idle);
        $('slots').replaceChildren();
        for (const key of keys) {
            const btn = button(labels[key], () => { slot = key; render(); });
            const img = new Image();
            img.src = (images[key] || images.idle)?.img.src || empty;
            if (!images[key]) img.style.opacity = '0.45';
            btn.prepend(img);
            btn.setAttribute('aria-pressed', String(key === slot));
            $('slots').append(btn);
        }
        $('adjust').disabled = $('reset-crop').disabled = $('clear-slot').disabled = !selected;
        $('only-save').disabled = $('use-now').disabled = !images.idle;
        $('hint').textContent = selected ? '点击或拖入图片，替换' + labels[slot] + '图' : '点击选择，或将图片、ZIP 拖到这里';
        $('slot-help').textContent = slot === 'idle' ? '待机图必填。其他状态留空时，自动使用待机图。' :
            labels[slot] + (selected ? '已设置独立图片。' : '使用待机图，可点击上方预览另选图片。');
        for (const key of Object.keys(defaults())) $(key).value = (selected || defaults())[key];
    }

    async function importFiles(list) {
        const files = [...list];
        if (!files.length) return;
        if (files.length > 5) throw Error('最多同时选择五张图片');
        const pack = files.length === 1 && /\.zip$/i.test(files[0].name);
        const incoming = {};
        if (pack) {
            if (files[0].size > 32*1024*1024) throw Error('皮肤包不能超过 32 MB');
            Object.assign(incoming, await invoke('unpack', new Uint8Array(await files[0].arrayBuffer())));
            slot = 'idle';
        } else {
            for (const file of files) {
                if (file.size > 8*1024*1024) throw Error('单张图片不能超过 8 MB');
                const key = files.length === 1 ? slot : file.name.split('.')[0].toLowerCase();
                if (!keys.includes(key) || incoming[key]) throw Error('请按状态逐张上传，或将多张图片命名为 idle、serve、eat、sleep、coffee');
                incoming[key] = new Uint8Array(await file.arrayBuffer());
            }
        }
        await decode(incoming);
        if (pack) {
            for (const key of keys) if (images[key] && !incoming[key]) {
                URL.revokeObjectURL(images[key].img.src);
                delete images[key];
            }
            render();
        }
        if (!$('skin-name').value) $('skin-name').value = files[0].name.replace(/\.[^.]+$/, '').slice(0,64);
    }

    async function save(use) {
        const files = {};
        const name = $('skin-name').value.trim();
        if (!name) throw Error('请先给皮肤起个名字');
        for (const [key, image] of Object.entries(images)) {
            if (image.zoom === 100 && !image.panX && !image.panY) files[key] = image.bytes;
            else {
                const output = document.createElement('canvas');
                output.width = output.height = 1024;
                draw(output, image);
                const blob = await new Promise(resolve => output.toBlob(resolve));
                files[key] = new Uint8Array(await blob.arrayBuffer());
            }
        }
        await invoke('save', { name, previous, files, use });
        await gallery();
        message(use ? '已保存并换上新皮肤' : '已保存皮肤');
    }

    $('skin-add').onclick = () => run(() => edit());
    $('skin-manage').onclick = () => run(gallery);
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    $('skin-close').onclick = () => { if (!busy) dialog.close(); };
    dialog.onclose = () => { dispose(images); images = {}; };
    $('back').onclick = () => run(gallery);
    $('skin-drop').onclick = () => $('skin-file').click();
    $('skin-file').onchange = e => {
        const files = [...e.target.files];
        e.target.value = '';
        run(() => importFiles(files));
    };
    dialog.ondragover = e => { e.preventDefault(); $('skin-drop').classList.add('over'); };
    dialog.ondragleave = () => $('skin-drop').classList.remove('over');
    dialog.ondrop = e => {
        e.preventDefault();
        $('skin-drop').classList.remove('over');
        const files = [...e.dataTransfer.files];
        run(async () => { if ($('editor').hidden) await edit(); await importFiles(files); });
    };
    for (const key of Object.keys(defaults())) $(key).oninput = () => {
        if (busy || !images[slot]) return;
        images[slot][key] = Number($(key).value);
        draw(canvas, images[slot]);
    };
    $('clear-slot').onclick = () => {
        if (busy || !images[slot]) return;
        URL.revokeObjectURL(images[slot].img.src);
        delete images[slot];
        render();
    };
    $('reset-crop').onclick = () => run(() => { Object.assign(images[slot], defaults()); render(); });
    $('only-save').onclick = () => run(() => save(false));
    $('use-now').onclick = () => run(() => save(true));
})();
