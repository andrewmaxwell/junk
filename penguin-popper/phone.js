// Named plainly because Andrew's ad blocker refused this file as fullScreen.js, which stopped the game.

import {TOUCH} from './ui.js';

// Hides the browser's own bars on a phone, and turns the page sideways even if rotation is locked.
// iPhones don't allow this, so there index.html lays the game on its side instead.
export const goFullScreen = async () => {
  if (!TOUCH || document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen({navigationUI: 'hide'});
    await screen.orientation.lock('landscape');
  } catch {
    // it's still playable
  }
};

// Opens the phone's own share menu, or on a computer, copies the message. Returns what to tell the
// player about it, if anything.
export const share = async (text) => {
  const url = location.origin + location.pathname;
  if (TOUCH && navigator.share) {
    await navigator.share({text, url}).catch(() => {}); // they changed their mind
    return null;
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    return 'Copied!';
  } catch {
    return "Couldn't copy";
  }
};
