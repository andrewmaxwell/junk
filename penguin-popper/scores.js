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
  const scores = load('popped', []);
  return Array.isArray(scores) ? scores : [];
};

const addLocalScore = (score) => {
  const scores = [...getLocalScores(), score].sort(
    (a, b) => b.popped - a.popped,
  );
  save('popped', scores.slice(0, KEPT));
  return scores.indexOf(score) + 1;
};

// The most anyone has popped in this browser, or undefined.
export const getPersonalBest = () => getLocalScores()[0]?.popped;

// Tells the server a game is starting, so it can vouch for the score later. Returns a function that
// reports how the game ended and gives back the score with its ranks, where 1 is the best. If it
// never got to the server, it only has a localRank, among this browser's scores.
export const startTiming = () => {
  const starting = request('/start', {}).catch(() => null);
  return async (name, popped, seconds) => {
    const score = {name, popped, seconds, date: Date.now()};
    const localRank = addLocalScore(score);
    try {
      const {ticket} = await starting;
      return {
        ...score,
        ...(await request('/finish', {ticket, name, popped, seconds})),
      };
    } catch {
      return {...score, localRank};
    }
  };
};

// Returns the boards to show, side by side. `rank` is which of a score's ranks goes with each.
export const getBoards = async () => {
  try {
    const {week, scores} = await request('/scores');
    return [
      {title: 'This Week', scores: week, rank: 'weekRank'},
      {title: 'All Time', scores, rank: 'rank'},
    ];
  } catch {
    return [
      {
        title: "Can't reach the server, so these are just from this browser:",
        scores: getLocalScores(),
        rank: 'localRank',
      },
    ];
  }
};
