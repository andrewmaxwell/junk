import {TOUCH} from './ui.js';

// Fills a phone's screen, sideways, since the browser's own bars leave so little of it. iPhones
// don't allow this, so there it does nothing.
export const goFullScreen = async () => {
  if (!TOUCH || document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen({navigationUI: 'hide'});
    await screen.orientation.lock('landscape');
  } catch {
    // it's still playable
  }
};
