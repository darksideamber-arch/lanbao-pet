(() => {
    const $ = id => document.getElementById(id);
    const studio = $('studio'), form = $('role-form'), library = $('role-library'), msg = $('studio-message');
    const skin = $('role-skin'), personality = $('role-form-id'), prompt = $('role-prompt');
    const choices = {pet:'摸头',talk:'闲聊',start:'开工',waiting:'等确认',done:'完成',error:'出错'};
    const poses = {idle:'待机',serve:'互动',coffee:'咖啡',eat:'吃饭',sleep:'睡觉'};
    const icons = {lanbao:'pet_idle',niuma:'horse_idle',caishen:'pet_caishen',zhenhuan:'pet_zhenhuan'};
    let data, pose = 'idle', busy = false;
    function node(tag, text, className = '') {
        const n = document.createElement(tag);
        n.textContent = text;
        n.className = className;
        return n;
    }
    function button(text, onClick) {
        const btn = node('button',text,'btn');
        btn.type = 'button';
        btn.onclick = onClick;
        return btn;
    }
    function preview(role, slot) {
        const id = role.skinId;
        if (id && !id.startsWith('builtin:')) return data.skins.find(s => s.id === id)?.states[slot] || '';
        const key = id?.slice(8) || role.petForm;
        let icon = icons[key];
        if (key === 'lanbao') icon = 'pet_' + (slot === 'serve' || slot === 'coffee' ? 'wait' : slot);
        if (key === 'niuma') icon = 'horse_' + (slot === 'coffee' ? 'serve' : slot);
        return 'assets/sprites/' + icon + '.webp';
    }
    function showPose() {
        const url = preview({skinId:skin.value,petForm:personality.value},pose);
        $('role-image').hidden = !url;
        if (url) $('role-image').src = url;
        for (const b of $('role-poses').children) b.setAttribute('aria-pressed',String(b.dataset.pose === pose));
    }
    for (const [key,label] of Object.entries(poses)) {
        const b = button(label, () => {pose = key; showPose();});
        b.dataset.pose = key;
        $('role-poses').append(b);
    }
    for (const [key,label] of Object.entries(choices)) {
        const field = node('label',label), input = node('input','');
        input.id = 'line-' + key;
        input.maxLength = 90;
        field.append(input);
        $('role-lines').append(field);
    }
    function edit(role) {
        msg.hidden = true;
        form.hidden = false;
        library.hidden = $('role-help').hidden = studio.querySelector('.commands').hidden = true;
        form.dataset.previous = role.name || '';
        $('role-sound-note').textContent = (role.name ? '保留这套角色的音色。' : '一并保存当前提示音搭配。') + '聊天人格会随对话发给模型，请勿填写密钥或隐私。';
        $('role-name').value = role.name || '';
        skin.replaceChildren(new Option('跟随性格',''),...PERSONA_OPTIONS.map(p=>new Option(p.name,'builtin:'+p.id)),...data.skins.map(s=>new Option(s.name,s.id)));
        skin.value = role.skinId;
        if (skin.selectedIndex < 0) skin.value = '';
        personality.replaceChildren(...PERSONA_OPTIONS.map(p=>new Option(p.name,p.id)));
        personality.value = role.petForm;
        prompt.value = role.chatPersona;
        for (const key of Object.keys(choices)) $('line-'+key).value = role.roleLines?.[key] || '';
        $('role-lines').open = !!Object.keys(role.roleLines || {}).length;
        pose = 'idle';
        showPose();
        studio.scrollTop = 0;
        $('role-name').focus();
    }
    function list() {
        form.hidden = true;
        library.hidden = $('role-help').hidden = studio.querySelector('.commands').hidden = false;
        library.replaceChildren();
        const roles = data.settings.roles || [];
        const aimir = roles.find(r => r.chatPersona === data.aimirPrompt && preview(r,'idle'));
        function entry(role, featured) {
            const row = node('div','','costume' + (featured ? ' feature' : ''));
            const image = node('img','');
            image.alt = '';
            const url = featured ? 'docs/aimir/idle.webp' : preview(role,'idle');
            if (url) image.src = url;
            else image.hidden = true;
            const info = node('div','');
            info.append(node('b',role.name),node('small',featured ? '山野行厨 · 五种动作与专属台词' : !url ? '皮肤已移除，请重新搭配' :
                (role.chatPersona?.split('\n')[0].slice(0,28) || PERSONA_OPTIONS.find(p=>p.id===role.petForm)?.name)));
            const actions = node('div','','costume-tools');
            actions.append(button(featured?'一键换上':'换上',()=>run(featured?'aimir':'use',role)));
            if (!featured) {
                actions.append(button('改搭配',()=>edit(role)),button('导出',()=>{
                    if (confirm('导出「'+role.name+'」？分享前请确认聊天人格及台词中没有私人信息。')) run('export',role);
                }),button('移除',()=>{if(confirm('移除「'+role.name+'」？图片和已收藏的人格会保留。'))run('remove',role);}));
            }
            info.append(actions);
            row.append(image,info);
            library.append(row);
        }
        const base = node('div','','costume');
        const image = node('img','');
        image.src = 'assets/sprites/pet_idle.webp';
        image.alt = '';
        const info = node('div','');
        info.append(node('b','蓝宝'),node('small','原版形象、性格与默认音色'));
        base.append(image,info,button('换回蓝宝',()=>run('default')));
        library.append(base);
        if (!aimir) entry({name:'艾米尔 · 厨子小猫'},true);
        if (roles.length) library.append(node('h3','我的套装'));
        for (const role of roles) entry(role,false);
        studio.scrollTop = 0;
    }
    async function run(action, input) {
        if (busy) return;
        busy = true;
        msg.hidden = true;
        try {
            const value = action && await api.invoke('role-studio',action,input);
            if (action === 'file' && !value) return;
            data = await api.invoke('settings-window-state');
            render(data);
            list();
            if (!studio.open) studio.showModal();
            if (value) { msg.textContent = value; msg.hidden = false; }
        } catch (err) {
            if (!studio.open) studio.showModal();
            msg.textContent = err.message.split('Error: ').pop();
            msg.hidden = false;
        } finally { busy = false; }
    }
    $('open-studio').onclick = () => run();
    $('studio-close').onclick = () => studio.close();
    $('role-import').onclick = () => run('import');
    $('role-new').onclick = () => edit(data.settings);
    $('role-cancel').onclick = list;
    skin.onchange = showPose;
    personality.onchange = showPose;
    form.onsubmit = e => {
        e.preventDefault();
        run('save',{previous:form.dataset.previous,name:$('role-name').value,petForm:personality.value,skinId:skin.value,chatPersona:prompt.value,
            roleLines:Object.fromEntries(Object.keys(choices).map(k=>[k,$('line-'+k).value]))});
    };
    api.on('role-preview',()=>run('file'));
    run('file');
})();
