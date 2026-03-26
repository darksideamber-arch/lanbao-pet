import { ipcRenderer, petStage } from './dom.mjs';

let windowDragState = null;
let dragAnimationFrame = null;

function flushWindowDrag() {
    dragAnimationFrame = null;

    if (!windowDragState) return;

    ipcRenderer.send('drag-window', {
        x: windowDragState.nextWindowX,
        y: windowDragState.nextWindowY
    });
}

function scheduleWindowDrag() {
    if (dragAnimationFrame !== null) return;

    dragAnimationFrame = window.requestAnimationFrame(flushWindowDrag);
}

function stopWindowDrag() {
    if (!windowDragState) return;

    windowDragState = null;
    document.body.classList.remove('dragging-window');
    window.removeEventListener('mousemove', handleWindowDrag);
    window.removeEventListener('mouseup', stopWindowDrag);
    window.removeEventListener('blur', stopWindowDrag);
}

function handleWindowDrag(event) {
    if (!windowDragState) return;

    windowDragState.nextWindowX =
        windowDragState.windowStartX + (event.screenX - windowDragState.pointerStartX);
    windowDragState.nextWindowY =
        windowDragState.windowStartY + (event.screenY - windowDragState.pointerStartY);

    scheduleWindowDrag();
}

function startWindowDrag(event) {
    if (event.button !== 0) return;
    if (event.target instanceof HTMLTextAreaElement) return;

    windowDragState = {
        pointerStartX: event.screenX,
        pointerStartY: event.screenY,
        windowStartX: window.screenX,
        windowStartY: window.screenY,
        nextWindowX: window.screenX,
        nextWindowY: window.screenY
    };

    document.body.classList.add('dragging-window');
    window.addEventListener('mousemove', handleWindowDrag);
    window.addEventListener('mouseup', stopWindowDrag);
    window.addEventListener('blur', stopWindowDrag);
}

export function bindWindowDrag() {
    petStage.addEventListener('mousedown', startWindowDrag);
}
