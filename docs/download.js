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
function openGuide() {
    if (location.hash === '#help') document.getElementById('system-help').open = true;
    if (location.hash === '#skin-help') document.getElementById('skin-help').open = true;
}
window.addEventListener('hashchange', openGuide);
openGuide();
document.querySelectorAll('a[href="#help"], a[href="#skin-help"]').forEach(link => {
    link.onclick = () => { document.getElementById(link.hash === '#help' ? 'system-help' : 'skin-help').open = true; };
});

const bubble = document.querySelector('.bubble');
const words = ['嗨，我是蓝宝！','今天也辛苦啦。','要不要一起喝杯咖啡？','我有新围巾了，你看！'];
let index = 0, timer;
document.getElementById('pet').onclick = () => {
    clearTimeout(timer);
    bubble.textContent = words[index++ % words.length];
    timer = setTimeout(() => { bubble.textContent = ''; }, 2800);
};

const skin = document.getElementById('skin');
const captions = {
    idle:'举着金色星星的圣诞蓝宝', serve:'圣诞蓝宝眨眼招手，抱着绿色礼物',
    coffee:'圣诞蓝宝双手捧着桌上的咖啡杯', eat:'圣诞蓝宝吃着姜饼人', sleep:'圣诞蓝宝抱着星星睡着了'
};
const buttons = [...document.querySelectorAll('[data-pose]')];
for (const button of buttons) {
    button.onclick = () => {
        const pose = button.dataset.pose;
        skin.alt = captions[pose];
        skin.src = 'christmas/' + pose + '.png';
        for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
    };
}
