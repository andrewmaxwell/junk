// The leader boards, kept in this browser.
const KEY = 'penguin-popper-scores';
const KEPT = 100;

// Storage can be blocked, and what's in it can be anything, so start over if it can't be read.
export const getScores = () => {
  try {
    const scores = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(scores) ? scores : [];
  } catch {
    return [];
  }
};

// Returns how the new score ranks, where 1 is the best.
export const addScore = (name, seconds) => {
  const score = {name, seconds, date: Date.now()};
  const scores = [...getScores(), score].sort((a, b) => b.seconds - a.seconds);
  try {
    localStorage.setItem(KEY, JSON.stringify(scores.slice(0, KEPT)));
  } catch {
    // it still gets a rank, it just won't be remembered
  }
  return scores.indexOf(score) + 1;
};
