'use strict';
const hints = navigator.userAgentData;
const platform = hints?.platform || navigator.platform;
const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1);
const os = phone ? '' : /Win/i.test(platform) ? 'win' : /Mac/i.test(platform) ? 'mac' : '';
if (os) {
    const card = document.querySelector('[data-os=' + os + ']');
    card.parentElement.prepend(card);
    const badge = document.createElement('span');
    badge.className = 'tag';
    badge.textContent = '当前系统';
    card.querySelector('h3').append(badge);
    // Intel Mac 和 Apple 芯片的传统 UA 可能相同，未确认架构时保留两个选项。
    if (hints?.getHighEntropyValues) hints.getHighEntropyValues(['architecture','bitness']).then(info => {
        const arm = info.architecture === 'arm';
        if ((!arm && info.architecture !== 'x86') || info.bitness !== '64') return;
        const selected = card.querySelector(arm ? '.download[data-file^="arm64"]' : '.download[data-file^="x64"]');
        for (const a of card.querySelectorAll('.download')) a.classList.add(a === selected ? 'chosen' : 'alt');
        badge.textContent = arm ? '推荐 ARM64' : '推荐 x64';
    }).catch(()=>{});
}
let index = 0;
document.getElementById('pet').onclick = () => {
    const words = ['今天也辛苦啦！','休息一下，喝口水吧。','有事叫我，我在呢。','嗨，我是蓝宝！'];
    document.querySelector('.bubble').textContent = words[index++ % words.length];
};
