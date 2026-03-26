export const ipcRenderer = window.electronAPI;
export const petContainer = document.getElementById('pet-container');
export const input = document.getElementById('pet-input');
export const bubble = document.getElementById('chat-bubble-container');
export const userBubble = document.getElementById('user-bubble-card');
export const userBubbleContent = document.getElementById('user-bubble-content');
export const inputWrap = document.querySelector('.input-box-wrap');
export const heartIcon = document.getElementById('heart-icon');
export const petFace = document.getElementById('pet-face');
export const petStage = document.querySelector('.pet-stage');
export const sidePanel = document.getElementById('side-panel');
export const spiritFill = document.getElementById('spirit-fill');
export const bubbleContent = document.getElementById('bubble-content');
export const sleepButton = document.getElementById('sleep-btn');
export const eatButton = document.getElementById('eat-btn');
export const goButton = document.getElementById('go-btn');
export const layers = {
    idle: document.getElementById('img-idle'),
    serve: document.getElementById('img-serve'),
    coffee: document.getElementById('img-coffee'),
    go: document.getElementById('img-go'),
    eat: document.getElementById('img-eat'),
    sleep: document.getElementById('img-sleep')
};
