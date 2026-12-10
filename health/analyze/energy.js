// Can the week before predict how much energy Andrew has today?
//
// Every feature is something known by the morning of the day: the journal
// (ratings and note tags) from the previous 7 days, last night's sleep and
// the 7 nights before, where he slept, today's calendar, season, weekday, and
// weather. "Today's weather" stands in for a forecast and is its own group.
//
// Model: ridge regression on standardized features. It's tested walking
// forward in time: each month is predicted by a model trained only on the
// days before it, with the ridge penalty picked on the last 20% of those days.
// Missing values get the training mean plus a "missing" flag per group.
//
// Energy is 1-5 and mostly 4s, so "always guess the recent average" is a hard
// baseline to beat on average error. The report shows RMSE, the correlation
// between predicted and actual, and AUC for spotting low days (energy <= 2).
//
// Then the Fitbit era (Fitbit Air since 2026-09-24): does last night's HRV
// explain what the model misses?
// Usage: node health/analyze/energy.js

import {query} from './stats.js';

const watchedTags = [
  'poor_sleep',
  'insomnia',
  'good_sleep',
  'woke_early',
  'tired',
  'sleepy_day',
  'nap',
  'headache_med',
  'triptan',
  'sick',
  'stomach',
  'body_pain',
  'medical',
  'other_med',
  'travel',
  'away',
  'social',
  'church',
  'busy',
  'physical_work',
  'exercise',
  'outdoors',
  'alcohol',
  'big_meal',
  'stressed',
  'anxious',
  'low_mood',
  'happy',
  'energetic',
  'day_off',
  'screens',
  'gaming',
  'coding',
];
const tagSql = watchedTags
  .map(
    (t) =>
      `sum(list_contains(tags, '${t}')::int) over w7 AS tag7_${t},
       lag(list_contains(tags, '${t}')::int) over w AS tag1_${t}`,
  )
  .join(',\n');

const rows = await query(`
WITH cal AS (
  SELECT start::date AS day, count(*) AS n FROM calendar_events
  WHERE NOT all_day AND title NOT ILIKE '%headache%' GROUP BY 1
), d AS (
  SELECT d.*, coalesce(cal.n, 0) AS events,
    epoch(s.sunset - s.sunrise) / 3600 AS daylight_h,
    -- hours since the midnight before the night, so 22.5 = 10:30pm, 24.5 = 12:30am
    epoch(d.cpap_mask_on - (d.day - 1)::timestamp) / 3600 AS mask_on_h,
    hour(d.cpap_mask_off) + minute(d.cpap_mask_off) / 60 AS mask_off_h,
    (d.slept_km_from_home > 50)::int AS away_night
  FROM days d LEFT JOIN cal USING (day) LEFT JOIN sun s USING (day)
)
SELECT day, energy, headache, hrv_ms, resting_hr, minutes_asleep, rem_min,
  deep_min, minutes_awake,
  -- journal, the 7 days before
  lag(energy) over w AS energy_1,
  avg(energy) over w7 AS energy_7,
  avg(energy) over w28 AS energy_28,
  min(energy) over w7 AS energy_min7,
  stddev(energy) over w7 AS energy_sd7,
  lag(mood) over w AS mood_1, avg(mood) over w7 AS mood_7,
  lag(anxiety) over w AS anxiety_1, avg(anxiety) over w7 AS anxiety_7,
  lag(headache) over w AS headache_1, avg(headache) over w7 AS headache_7,
  sum((headache >= 3)::int) over w7 AS headache_days7,
  lag(exercise) over w AS exercise_1, avg(exercise) over w7 AS exercise_7,
  ${tagSql},
  -- calendar and season
  isodow(day) AS dow,
  events AS events_0, lag(events) over w AS events_1,
  daylight_h, daylight_h - lag(daylight_h, 7) over w AS daylight_change,
  -- last night and the week of nights (CPAP since 2025-05)
  cpap_usage_min AS cpap_min_0, avg(cpap_usage_min) over w7 AS cpap_min_7,
  ahi AS ahi_0, avg(ahi) over w7 AS ahi_7, leak_95 AS leak_0,
  mask_on_h AS mask_on_0, stddev(mask_on_h) over w7i AS mask_on_sd7,
  mask_off_h AS mask_off_0, avg(mask_off_h) over w7i AS mask_off_7,
  cpap_breaks AS breaks_0, awake_mid_night_min AS awake_mid_0,
  insomnia::int AS insomnia_0,
  sum((cpap_usage_min < 390)::int) over w7i AS short_nights7,
  -- steps (since 2025-12)
  lag(steps) over w AS steps_1, avg(steps) over w7 AS steps_7,
  -- where he was (Timeline since 2024-08)
  away_night AS away_0, sum(away_night) over w7 AS away_7,
  abs(tz_shift_h) AS tz_shift_0, lag(km_from_home_max) over w AS km_1,
  lag(hours_out) over w AS hours_out_1, lag(drive_min) over w AS drive_1,
  -- weather, the past week and today (a forecast stand-in)
  avg(outdoor_temp_max) over w7 AS temp_7, avg(cloud_cover) over w7 AS cloud_7,
  sum(precip_mm) over w7 AS precip_7,
  outdoor_temp_max AS temp_0, dew_point AS dew_0, cloud_cover AS cloud_0,
  precip_mm AS precip_0, pressure_change_24h AS pchange_0,
  pressure_range AS prange_0, aqi_max AS aqi_0
FROM d
WINDOW w AS (ORDER BY day),
  w7 AS (ORDER BY day ROWS BETWEEN 7 PRECEDING AND 1 PRECEDING),
  w7i AS (ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW),
  w28 AS (ORDER BY day ROWS BETWEEN 28 PRECEDING AND 1 PRECEDING)
ORDER BY day`);

const num = (v) =>
  v === null || v === undefined || v === 'NaN' ? null : Number(v);
for (const r of rows) for (const k in r) if (k !== 'day') r[k] = num(r[k]);
for (const r of rows)
  for (let i = 1; i <= 6; i++) r[`dow_${i}`] = +(r.dow === i);

const groups = {
  'energy history': [
    'energy_1',
    'energy_7',
    'energy_28',
    'energy_min7',
    'energy_sd7',
  ],
  'other ratings': [
    'mood_1',
    'mood_7',
    'anxiety_1',
    'anxiety_7',
    'headache_1',
    'headache_7',
    'headache_days7',
    'exercise_1',
    'exercise_7',
  ],
  'note tags': watchedTags.flatMap((t) => [`tag7_${t}`, `tag1_${t}`]),
  'weekday, season, calendar': [
    'dow_1',
    'dow_2',
    'dow_3',
    'dow_4',
    'dow_5',
    'dow_6',
    'daylight_h',
    'daylight_change',
    'events_0',
    'events_1',
  ],
  'where he was': [
    'away_0',
    'away_7',
    'tz_shift_0',
    'km_1',
    'hours_out_1',
    'drive_1',
  ],
  'past week weather': ['temp_7', 'cloud_7', 'precip_7'],
  "today's weather": [
    'temp_0',
    'dew_0',
    'cloud_0',
    'precip_0',
    'pchange_0',
    'prange_0',
    'aqi_0',
  ],
  'CPAP sleep': [
    'cpap_min_0',
    'cpap_min_7',
    'ahi_0',
    'ahi_7',
    'leak_0',
    'mask_on_0',
    'mask_on_sd7',
    'mask_off_0',
    'mask_off_7',
    'breaks_0',
    'awake_mid_0',
    'insomnia_0',
    'short_nights7',
  ],
  steps: ['steps_1', 'steps_7'],
};

// Ridge regression via the normal equations (features are few).
const solve = (A, b) => {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
};

// Turns rows into a standardized matrix using the training rows' stats.
// Each group with any missing values gets one "missing" column.
const prep = (train, feats, groupsUsed) => {
  const stats = feats.map((f) => {
    const v = train.map((r) => r[f]).filter((x) => x !== null);
    const mean = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
    const sd =
      Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) || 1;
    return {f, mean, sd};
  });
  const flags = groupsUsed.map((g) => groups[g]);
  return (r) => [
    ...stats.map(({f, mean, sd}) => (r[f] === null ? 0 : (r[f] - mean) / sd)),
    ...flags.map((fs) => +fs.some((f) => r[f] === null)),
  ];
};

const fit = (train, groupsUsed, lambda) => {
  const feats = groupsUsed.flatMap((g) => groups[g]);
  const toX = prep(train, feats, groupsUsed);
  const X = train.map(toX);
  const yMean = train.reduce((a, r) => a + r.energy, 0) / train.length;
  const p = X[0].length;
  const A = Array.from({length: p}, () => Array(p).fill(0));
  const b = Array(p).fill(0);
  X.forEach((x, i) => {
    const y = train[i].energy - yMean;
    for (let j = 0; j < p; j++) {
      b[j] += x[j] * y;
      for (let k = j; k < p; k++) A[j][k] += x[j] * x[k];
    }
  });
  for (let j = 0; j < p; j++) {
    A[j][j] += lambda;
    for (let k = 0; k < j; k++) A[j][k] = A[k][j];
  }
  const beta = solve(A, b);
  const names = [...feats, ...groupsUsed.map((g) => `${g} missing`)];
  return {
    predict: (r) => yMean + toX(r).reduce((a, x, j) => a + x * beta[j], 0),
    coefs: names.map((n, j) => [n, beta[j]]),
  };
};

const lambdas = [3, 10, 30, 100, 300, 1000, 3000];
const rmse = (ps) =>
  Math.sqrt(ps.reduce((a, [p, y]) => a + (p - y) ** 2, 0) / ps.length);
const pickLambda = (train, groupsUsed) => {
  const cut = Math.floor(train.length * 0.8);
  const [a, b] = [train.slice(0, cut), train.slice(cut)];
  let best;
  for (const l of lambdas) {
    const m = fit(a, groupsUsed, l);
    const e = rmse(b.map((r) => [m.predict(r), r.energy]));
    if (!best || e < best.e) best = {l, e};
  }
  return best.l;
};

// Walk forward a month at a time from `from`, training on rows since `since`.
const walkForward = (groupsUsed, since, from) => {
  const data = rows.filter((r) => r.energy !== null && r.day >= since);
  const months = [
    ...new Set(data.filter((r) => r.day >= from).map((r) => r.day.slice(0, 7))),
  ];
  const out = [];
  for (const m of months) {
    const train = data.filter((r) => r.day < `${m}-01`);
    const test = data.filter((r) => r.day.startsWith(m));
    const model = fit(train, groupsUsed, pickLambda(train, groupsUsed));
    for (const r of test) out.push({r, pred: model.predict(r)});
  }
  return out;
};

const pearson = (x, y) => {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b) / n;
  const my = y.reduce((a, b) => a + b) / n;
  let sxy = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sx += (x[i] - mx) ** 2;
    sy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sx * sy);
};
// AUC: how often a low day gets a lower prediction than a not-low day.
const auc = (out) => {
  const lo = out.filter((o) => o.r.energy <= 2).map((o) => o.pred);
  const hi = out.filter((o) => o.r.energy > 2).map((o) => o.pred);
  let s = 0;
  for (const a of lo) for (const b of hi) s += a < b ? 1 : a === b ? 0.5 : 0;
  return s / (lo.length * hi.length);
};
const report = (label, out) => {
  const p = out.map((o) => o.pred);
  const y = out.map((o) => o.r.energy);
  const base = out.map((o) => [o.r.energy_28 ?? 3.8, o.r.energy]);
  console.log(
    `${label.padEnd(44)} n=${String(out.length).padStart(4)}  RMSE ${rmse(out.map((o) => [o.pred, o.r.energy])).toFixed(3)} (28-day avg ${rmse(base).toFixed(3)})  r ${pearson(p, y).toFixed(2)}  low-day AUC ${auc(out).toFixed(2)}`,
  );
  return out;
};

const all = Object.keys(groups);
const without = (...gs) => all.filter((g) => !gs.includes(g));

console.log('== 2023 onward (CPAP and steps blank before they started)');
const full = report('everything', walkForward(all, '2022-04-01', '2023-01'));
report(
  'energy history only',
  walkForward(['energy history'], '2022-04-01', '2023-01'),
);
for (const g of all) {
  report(`  without ${g}`, walkForward(without(g), '2022-04-01', '2023-01'));
}

console.log('\n== CPAP era, 2025-09 onward (trained from 2022)');
const cpapEra = (o) => o.filter((x) => x.r.day >= '2025-09-01');
report('everything', cpapEra(full));
report(
  '  without CPAP sleep',
  cpapEra(walkForward(without('CPAP sleep'), '2022-04-01', '2025-09')),
);
report(
  'energy history only',
  cpapEra(walkForward(['energy history'], '2022-04-01', '2025-09')),
);

console.log('\n== Biggest weights, model fit on every day');
const data = rows.filter((r) => r.energy !== null && r.day >= '2022-04-01');
const final = fit(data, all, pickLambda(data, all));
for (const [n, b] of final.coefs
  .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  .slice(0, 25)) {
  console.log(`${n.padEnd(28)} ${b > 0 ? '+' : ''}${b.toFixed(3)}`);
}

// Fitbit era: residuals from the walk-forward model vs last night's HRV.
const rank = (a) => {
  const s = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const r = Array(a.length);
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j + 1 < s.length && s[j + 1][0] === s[i][0]) j++;
    for (let k = i; k <= j; k++) r[s[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
};
const spearman = (x, y) => pearson(rank(x), rank(y));
const permP = (x, y, n = 10000) => {
  const r0 = Math.abs(spearman(x, y));
  const yy = [...y];
  let c = 0;
  for (let k = 0; k < n; k++) {
    for (let j = yy.length - 1; j > 0; j--) {
      const i = Math.floor(Math.random() * (j + 1));
      [yy[j], yy[i]] = [yy[i], yy[j]];
    }
    if (Math.abs(spearman(x, yy)) >= r0) c++;
  }
  return (c + 1) / (n + 1);
};

console.log('\n== Fitbit era: last night vs today (Spearman, permutation p)');
const fb = full.filter((o) => o.r.hrv_ms !== null);
const line = (label, x, y) =>
  console.log(
    `${label.padEnd(44)} n=${x.length}  rho ${spearman(x, y).toFixed(2)}  p=${permP(x, y).toFixed(3)}`,
  );
const resid = fb.map((o) => o.r.energy - o.pred);
const fbMeasures = [
  ['hrv_ms', 'HRV'],
  ['resting_hr', 'resting heart rate'],
  ['minutes_asleep', 'minutes asleep'],
  ['rem_min', 'REM minutes'],
  ['deep_min', 'deep minutes'],
  ['minutes_awake', 'minutes awake'],
];
for (const [k, label] of fbMeasures) {
  line(
    `${label} vs energy`,
    fb.map((o) => o.r[k]),
    fb.map((o) => o.r.energy),
  );
  line(
    `${label} vs what the model missed`,
    fb.map((o) => o.r[k]),
    resid,
  );
  line(
    `${label} vs headache`,
    fb.map((o) => o.r[k]),
    fb.map((o) => o.r.headache),
  );
}
const noHeadache = fb.filter((o) => o.r.headache === 0);
line(
  'HRV vs energy, headache-free days',
  noHeadache.map((o) => o.r.hrv_ms),
  noHeadache.map((o) => o.r.energy),
);
line(
  'model prediction vs energy',
  fb.map((o) => o.pred),
  fb.map((o) => o.r.energy),
);
