// The shared leader boards.
//
// A score is how many penguins someone popped. The server can't count those, but it can time the
// game: it writes down when each one starts, and turns away any time longer than has really gone by
// since. And only so many penguins show up in that time, so it turns away any score above that.
import {penguinsBy} from '../game.js';
import {cleanName} from './nameFilter.js';

const ROWS = 15; // on each board
const WEEK = 7 * 24 * 60 * 60 * 1000;
const SLACK = 5; // seconds of forgiveness, for a slow connection when the game started
const LONGEST_GAME = 3 * 60 * 60 * 1000; // a ticket is good for this long, pauses included

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

const reply = (body, status = 200) =>
  Response.json(body, {status, headers: HEADERS});

const start = async (_, {DB}) => {
  const now = Date.now();
  const ticket = crypto.randomUUID();
  await DB.batch([
    DB.prepare('DELETE FROM games WHERE seconds IS NULL AND started < ?').bind(
      now - LONGEST_GAME,
    ),
    DB.prepare('INSERT INTO games (ticket, started) VALUES (?, ?)').bind(
      ticket,
      now,
    ),
  ]);
  return reply({ticket});
};

const finish = async (request, {DB}) => {
  const body = await request.json().catch(() => null);
  const {ticket, popped, seconds, name} = body ?? {};
  const isCount = (value) => Number.isInteger(value) && value >= 0;
  if (typeof ticket !== 'string' || !isCount(popped) || !isCount(seconds))
    return reply({error: 'Bad request'}, 400);
  // the time was rounded down, and the first penguin doesn't wait
  if (popped > penguinsBy(seconds + 1) + 1)
    return reply({error: "There weren't that many penguins"}, 403);

  // Checking the ticket and using it up in one statement means it can't be used twice.
  const now = Date.now();
  const game = await DB.prepare(
    `UPDATE games SET seconds = ?1, name = ?2, date = ?3, popped = ?7
     WHERE ticket = ?4 AND seconds IS NULL
       AND started >= ?3 - ?5 AND started <= ?3 - (?1 - ?6) * 1000
     RETURNING id`,
  )
    .bind(seconds, cleanName(name), now, ticket, LONGEST_GAME, SLACK, popped)
    .first();
  if (!game) return reply({error: 'That game never happened'}, 403);

  const {better, betterThisWeek} = await DB.prepare(
    `SELECT COUNT(*) AS better, COUNT(IIF(date >= ?2, 1, NULL)) AS betterThisWeek
     FROM games WHERE popped > ?1`,
  )
    .bind(popped, now - WEEK)
    .first();
  return reply({id: game.id, rank: better + 1, weekRank: betterThisWeek + 1});
};

const scores = async (_, {DB}) => {
  const bestSince = (date) =>
    DB.prepare(
      `SELECT id, name, popped, seconds, date FROM games
       WHERE popped IS NOT NULL AND date >= ?
       ORDER BY popped DESC, date LIMIT ?`,
    ).bind(date, ROWS);
  const [week, allTime] = await DB.batch([
    bestSince(Date.now() - WEEK),
    bestSince(0),
  ]);
  return reply({week: week.results, scores: allTime.results});
};

const routes = {
  'POST /start': start,
  'POST /finish': finish,
  'GET /scores': scores,
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS')
      return new Response(null, {status: 204, headers: HEADERS});
    const route = routes[`${request.method} ${new URL(request.url).pathname}`];
    if (!route) return reply({error: 'Not found'}, 404);
    const visitor = request.headers.get('CF-Connecting-IP') ?? 'local';
    const {success} = await env.LIMIT.limit({key: visitor});
    if (!success) return reply({error: 'Slow down'}, 429);
    return route(request, env);
  },
};
