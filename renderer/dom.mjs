export const ipcRenderer = window.electronAPI;
export const petContainer = document.getElementById('pet-container');
export const input = document.getElementById('pet-input');
export const bubble = document.getElementById('chat-bubble-container');
export const assistantCard = document.getElementById('assistant-bubble-card');
export const userBubble = document.getElementById('user-bubble-card');
export const userBubbleContent = document.getElementById('user-bubble-content');
export const inputWrap = document.querySelector('.input-box-wrap');
export const heartIcon = document.getElementById('heart-icon');
export const petFace = document.getElementById('pet-face');
// 待机小动作、拖拽反馈都作用在这一层，和 .pet-stage 的变身动画互不抢 transform
export const motionLayer = document.querySelector('.motion-layer');
export const petStage = document.querySelector('.pet-stage');
// AI 干活状态联动的工作牌：挂在蓝宝头顶、气泡上面（见 renderer/work-status.mjs）
export const workBadge = document.getElementById('work-badge');
export const workBadgeIcon = document.getElementById('work-badge-icon');
export const workBadgeSource = document.getElementById('work-badge-source');
export const workBadgeStatus = document.getElementById('work-badge-status');
export const workBadgeDetail = document.getElementById('work-badge-detail');
export const sidePanel = document.getElementById('side-panel');
export const spiritFill = document.getElementById('spirit-fill');
export const bubbleContent = document.getElementById('bubble-content');
export const sleepButton = document.getElementById('sleep-btn');
export const eatButton = document.getElementById('eat-btn');
export const goButton = document.getElementById('go-btn');
export const formButton = document.getElementById('form-btn');
export const layers = {
    idle: document.getElementById('img-idle'),
    serve: document.getElementById('img-serve'),
    coffee: document.getElementById('img-coffee'),
    go: document.getElementById('img-go'),
    eat: document.getElementById('img-eat'),
    sleep: document.getElementById('img-sleep')
};
