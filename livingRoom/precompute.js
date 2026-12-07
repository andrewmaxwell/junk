// Run with: node precompute.js  -> writes results.json (today's layout + best layout per display option and per room orientation)
import fs from 'node:fs';
import * as HT from './model.js';
const R = JSON.parse(fs.readFileSync(new URL('room.json', import.meta.url)));
const out = {
  generated: new Date().toISOString(),
  locks: R.locks ?? null,
  current: HT.summarize(R, HT.current(R)),
  scenarios: {},
  layouts: {},
};
for (const d of R.displays) {
  const t = Date.now(),
    {orient, layouts} = await HT.searchDisplay(R, d);
  out.layouts[d.id] = layouts;
  out.scenarios[d.id] = {orient, ...layouts[orient]};
  const best = layouts[orient];
  console.log(
    d.id,
    orient,
    best.total.toFixed(1),
    best.hard ? 'HARD ' + best.issues.join(' | ') : '',
    Date.now() - t,
    'ms',
  );
}
const output = new URL('results.json', import.meta.url).pathname,
  temporary = output + '.' + process.pid + '.tmp';
try {
  fs.writeFileSync(
    temporary,
    JSON.stringify(out, (k, v) =>
      typeof v === 'number' ? Math.round(v * 100) / 100 : v,
    ),
  );
  fs.renameSync(temporary, output);
} finally {
  fs.rmSync(temporary, {force: true});
}
