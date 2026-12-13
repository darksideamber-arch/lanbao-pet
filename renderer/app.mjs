import { forceSleep } from './pet-actions.mjs';
import { initializeRenderer } from './events.mjs';
import { setLowSpiritHandler } from './ui.mjs';
import { startAutoTheme } from './theme.mjs';

setLowSpiritHandler(forceSleep);
// 每天 19:00 自动深色、07:00 回浅色
startAutoTheme();
initializeRenderer();
