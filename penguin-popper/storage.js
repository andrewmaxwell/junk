// Remembers things in this browser. Storage can be blocked, and what's in it can be anything, so
// neither of these is allowed to break the game.
export const load = (key, fallback) => {
  try {
    return (
      JSON.parse(localStorage.getItem(`penguin-popper-${key}`)) ?? fallback
    );
  } catch {
    return fallback;
  }
};

export const save = (key, value) => {
  try {
    localStorage.setItem(`penguin-popper-${key}`, JSON.stringify(value));
  } catch {
    // it just won't be remembered
  }
};
