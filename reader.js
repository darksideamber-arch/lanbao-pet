window.electronAPI.on('reader-text', text => {
    document.querySelector('main').textContent = text;
    window.scrollTo(0,0);
});
