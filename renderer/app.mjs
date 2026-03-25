import { forceSleep } from './actions.mjs';
import { initializeRenderer } from './events.mjs';
import { setLowSpiritHandler } from './ui.mjs';

setLowSpiritHandler(forceSleep);
initializeRenderer();
