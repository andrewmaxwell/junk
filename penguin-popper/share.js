import {TOUCH} from './ui.js';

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
