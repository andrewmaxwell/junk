// Does the CPAP cause the long wakes? They come mostly at the end of REM, and
// pressure climbs before them, but pressure climbs in every REM period. So
// this compares REM periods that ended in a long wake with ones that didn't,
// both ending between 2 and 7am.
//
// A REM period is 8+ minutes of Fitbit REM, with gaps under 15 minutes
// joined. It ended in a long wake if 20+ minutes awake started within 25
// minutes after it (or 5 before, since stages are only roughly timed).
// Usage: node health/analyze/longWakes.js

import {query} from './stats.js';

const periods = await query(`
  WITH stages AS (
    SELECT st.* FROM sleep_stages st JOIN sleep s ON s.id = st.sleep_id WHERE s.main_sleep
  ),
  rem AS (
    SELECT sleep_id, max("end") AS t, sum(epoch("end" - start)) / 60 AS rem_min
    FROM (
      SELECT *, sum(new_period::INT) OVER (PARTITION BY sleep_id ORDER BY start) AS period
      FROM (
        SELECT *, coalesce(start > lag("end") OVER (PARTITION BY sleep_id ORDER BY start)
          + INTERVAL 15 MINUTE, true) AS new_period
        FROM stages WHERE stage = 'REM'
      )
    )
    GROUP BY sleep_id, period
    HAVING rem_min >= 8 AND hour(t) BETWEEN 2 AND 6
  )
  SELECT rem_min,
    EXISTS (SELECT 1 FROM stages w WHERE w.sleep_id = rem.sleep_id AND w.stage = 'AWAKE'
      AND w."end" - w.start >= INTERVAL 20 MINUTE
      AND w.start BETWEEN t - INTERVAL 5 MINUTE AND t + INTERVAL 25 MINUTE) AS long_wake,
    (SELECT avg(mask_press) FROM cpap_minutes c WHERE c.ts BETWEEN t - INTERVAL 10 MINUTE AND t) AS pressure,
    (SELECT avg(leak) FROM cpap_minutes c WHERE c.ts BETWEEN t - INTERVAL 10 MINUTE AND t) AS leak,
    (SELECT avg(flow_lim) FROM cpap_minutes c WHERE c.ts BETWEEN t - INTERVAL 20 MINUTE AND t) AS flow_lim,
    (SELECT count(*)::INT FROM cpap_events e WHERE e.ts BETWEEN t - INTERVAL 30 MINUTE AND t) AS events
  FROM rem
`);

const measures = [
  ['pressure', 'Pressure, last 10 min (cmH2O)'],
  ['leak', 'Leak, last 10 min (L/s)'],
  ['flow_lim', 'Flow limitation, last 20 min'],
  ['events', 'CPAP events, last 30 min'],
  ['rem_min', 'REM minutes'],
];
const valid = periods.filter((p) => p.pressure != null);
const [woke, slept] = [true, false].map((w) =>
  valid.filter((p) => p.long_wake === w),
);
const mean = (rows, key) => rows.reduce((s, r) => s + r[key], 0) / rows.length;

console.log(
  `${valid.length} REM periods ending 2-7am, ${woke.length} followed by a long wake`,
);
console.table(
  measures.map(([key, label]) => ({
    measure: label,
    'long wake': +mean(woke, key).toFixed(3),
    'slept on': +mean(slept, key).toFixed(3),
  })),
);
