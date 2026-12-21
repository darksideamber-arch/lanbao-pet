'use strict';
const hints = navigator.userAgentData;
const platform = hints?.platform || navigator.platform;
const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1);
const os = phone ? '' : /Win/i.test(platform) ? 'win' : /Mac/i.test(platform) ? 'mac' : '';
const platforms = document.querySelector('.platforms');
const choices = [...platforms.querySelectorAll('details')];
if (os) {
    const choice = platforms.querySelector('[data-os=' + os + ']');
    platforms.prepend(choice);
    // Mac 的传统 User Agent 不能可靠区分 Apple 芯片和 Intel。
    if (hints?.getHighEntropyValues) hints.getHighEntropyValues(['architecture','bitness']).then(info => {
        if (!['arm','x86'].includes(info.architecture) || info.bitness !== '64') return;
        const arch = info.architecture === 'arm' ? 'arm64' : 'x64';
        const file = choice.querySelector('[data-file^="' + arch + '"]');
        const recommendation = document.createElement('em');
        recommendation.textContent = '推荐';
        file.querySelector('span').append(recommendation);
    }).catch(()=>{});
}
function closeExcept(current) {
    for (const item of choices) if (item !== current) item.open = false;
}
document.addEventListener('click', event => {
    closeExcept(event.target.closest('a') ? null : event.target.closest('.platform'));
});
document.addEventListener('focusin', event => closeExcept(event.target.closest('.platform')));
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const opened = choices.find(item => item.open);
    if (opened) {
        opened.open = false;
        opened.querySelector('summary').focus();
    }
});
function openGuide(hash) {
    const item = document.getElementById(hash === '#help' ? 'system-help' : hash.slice(1));
    if (item?.matches('#help details')) item.open = true;
}
window.addEventListener('hashchange', () => openGuide(location.hash));
openGuide(location.hash);
document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener('click', () => openGuide(link.hash));
});

const bubble = document.querySelector('.bubble');
const words = ['嘿嘿，再摸一下！','今天也辛苦啦。','要不要一起喝杯咖啡？','我有新围巾了，你看！'];
let index = 0, timer;
document.getElementById('pet').onclick = () => {
    clearTimeout(timer);
    bubble.textContent = words[index++ % words.length];
    timer = setTimeout(() => { bubble.textContent = ''; }, 2800);
};


const captions = {
    idle:'Blumi 穿着圣诞装，举着金色星星', serve:'圣诞装的 Blumi 眨眼招手，抱着绿色礼物',
    coffee:'圣诞装的 Blumi 双手捧着桌上的咖啡杯', eat:'圣诞装的 Blumi 吃着姜饼人', sleep:'圣诞装的 Blumi 抱着星星睡着了'
};
const aimirCaptions = {idle:'提灯探路', serve:'拔萝卜', coffee:'坐在木码头上钓鱼', eat:'端着刚烤好的面包', sleep:'蜷在星星披肩里睡觉'};
for (const card of document.querySelectorAll('.showcase')) {
    const skin = card.querySelector('.preview img');
    const aimir = skin.id === 'aimir-skin';
    const buttons = card.querySelectorAll('[data-pose]');
    for (const button of buttons) {
        button.onclick = () => {
            const pose = button.dataset.pose;
            skin.alt = aimir ? '艾米尔' + aimirCaptions[pose] : captions[pose];
            skin.src = aimir ? 'aimir/' + pose + '.webp' : 'christmas/' + pose + (pose === 'coffee' ? '.webp' : '.png');
            for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
        };
    }
}
