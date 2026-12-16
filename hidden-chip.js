// 勿扰时的「小图标」：桌面顶部边栏里的小蓝宝，点一下退出勿扰、把蓝宝叫回来。
'use strict';

const chip = document.getElementById('chip');
chip.addEventListener('click', () => {
    window.electronAPI.invoke('hidden-chip-restore').catch((error) => console.error(error));
});
