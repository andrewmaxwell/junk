// The leader boards: shared ones on a server (see server/), and this browser's own scores for when
// the server can't be reached.
import {load, save} from './storage.js';

const SERVER =
  location.hostname === 'localhost'
    ? 'http://localhost:8787'
    : 'https://penguin-popper.emailandrewmaxwell.workers.dev';
const TIMEOUT = 8000;
const KEPT = 100; // scores to remember in this browser

const request = async (path, body) => {
  const response = await fetch(SERVER + path, {
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
};

const getLocalScores = () => {
  const scores = load('scores', []);
  return Array.isArray(scores) ? scores : [];
};

const addLocalScore = (score) => {
  const scores = [...getLocalScores(), score].sort(
    (a, b) => b.seconds - a.seconds,
  );
  save('scores', scores.slice(0, KEPT));
  return scores.indexOf(score) + 1;
};

// Tells the server a game is starting, so it can vouch for the time later. Returns a function that
// reports how the game ended and gives back the score with its rank, where 1 is the best.
export const startTiming = () => {
  const starting = request('/start', {}).catch(() => null);
  return async (name, seconds) => {
    const score = {name, seconds, date: Date.now()};
    const localRank = addLocalScore(score);
    try {
      const {ticket} = await starting;
      return {...score, ...(await request('/finish', {ticket, name, seconds}))};
    } catch {
      return {...score, rank: localRank};
    }
  };
};

// Returns the boards to show, side by side.
export const getBoards = async () => {
  try {
    const {now, original} = await request('/scores');
    return [
      {title: 'Now', scores: now},
      {title: '2010', scores: original},
    ];
  } catch {
    return [
      {
        title: "This browser (can't reach the server)",
        scores: getLocalScores(),
      },
    ];
  }
};
