// 藏起来时的蓝宝小头像 / 小脸：
//   - 待命模式：按住可以拖到屏幕任意位置；点一下（没拖）恢复蓝宝
//   - 隐藏模式：点一下恢复蓝宝
'use strict';

const chip = document.getElementById('chip');

chip.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    try { chip.setPointerCapture(event.pointerId); } catch (error) {}
    window.electronAPI.send('chip-pointer-down');
});

function release() {
    window.electronAPI.send('chip-pointer-up');
}

chip.addEventListener('pointerup', release);
chip.addEventListener('pointercancel', release);
