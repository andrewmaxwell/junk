import test from 'node:test';
import assert from 'node:assert/strict';
import {rainSoon, pickActions} from '../advice.js';

const now = new Date(2026, 10, 22, 14, 3);
// 15-minute slots from 2pm, wet where the pattern has a 1.
const slots = (pattern, snowfall = 0) =>
  [...pattern].map((c, i) => ({
    time: new Date(2026, 10, 22, 14, i * 15),
    precipitation: c === '1' ? 0.5 : 0,
    snowfall: c === '1' ? snowfall : 0,
  }));
const title = (pattern, snowfall) =>
  rainSoon({minutely: slots(pattern, snowfall), now})?.title;

test('rain starting soon', () => {
  assert.equal(title('001111111111'), 'Rain in ~25 min');
  assert.equal(title('011111111111'), 'Rain in ~10 min');
  assert.equal(title('001111111111', 0.3), 'Snow in ~25 min');
  // A lone sprinkle isn't the rain starting.
  assert.equal(title('010000111111'), 'Rain around 3:30');
});

test('rain stopping soon', () => {
  assert.equal(title('111100000000'), 'Rain stopping in ~55 min');
  // A one-slot lull isn't the rain stopping.
  assert.equal(title('101111100000'), 'Rain stopping around 3:45');
});

test('nothing to say', () => {
  assert.equal(title('000000000000'), undefined);
  assert.equal(title('111111111111'), undefined);
  // Starts more than two hours out.
  assert.equal(title('000000000001'), undefined);
  assert.ok(!rainSoon({minutely: [], now}));
});

// Hourly rows from 2pm for five days: a pleasant 65° by day, too cold to walk
// in at 10° where `cold` says so.
const hours = (cold, edit = () => ({})) =>
  Array.from({length: 120}, (_, h) => {
    const time = new Date(2026, 10, 22, 14 + h);
    return {
      time,
      temperature_2m: cold(time) ? 10 : 65,
      dew_point_2m: cold(time) ? 0 : 45,
      wind_speed_10m: 5,
      wind_gusts_10m: 8,
      cloud_cover: 100,
      shortwave_radiation: 0,
      direct_radiation: 0,
      diffuse_radiation: 0,
      direct_normal_irradiance: 0,
      uv_index: 0,
      precipitation: 0,
      precipitation_probability: 0,
      weather_code: 3,
      is_day: 1,
      us_aqi: 20,
      ...edit(time),
    };
  });
const titles = (upcoming) =>
  pickActions({current: upcoming[0], upcoming, now}).map((a) => a.title);
const day = (d, h) => new Date(2026, 10, d, h);

test('a good walk says when it ends', () => {
  assert.match(titles(hours((t) => t >= day(22, 17))).at(-1), /walk till 5pm$/);
  assert.match(titles(hours(() => false)).at(-1), /walk now$/);
});

test('with no good walk by tomorrow, name the next one', () => {
  assert.match(
    titles(hours((t) => t < day(25, 0))).at(-1),
    /^Good walk Wed \d+[ap]m$/,
  );
  assert.equal(titles(hours(() => true)).at(-1), 'No good walk today');
});

test('an alert for the hour we are in says now', () => {
  const stormAt = (hour) =>
    hours(
      () => false,
      (t) =>
        t.getTime() === day(22, hour).getTime() ? {weather_code: 95} : {},
    );
  assert.equal(titles(stormAt(14))[0], 'Storms now');
  assert.equal(titles(stormAt(16))[0], 'Storms at 4pm');
});
