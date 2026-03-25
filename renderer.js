'use strict';

void import('./renderer/app.mjs').catch((error) => {
    console.error('Renderer bootstrap failed:', error);
});
