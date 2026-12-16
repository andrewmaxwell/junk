// Run with: node precompute.js  -> writes results.json (today's layout + best layout per display option and per room orientation)
// The search jobs run in parallel on worker threads; this same file is the worker.
import fs from 'node:fs';
import os from 'node:os';
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from 'node:worker_threads';
import * as HT from './model.js';

if (!isMainThread) {
  parentPort.on('message', async (job) =>
    parentPort.postMessage(await HT.runSearchJob(workerData, job)),
  );
} else {
  const R = JSON.parse(fs.readFileSync(new URL('room.json', import.meta.url)));
  const t = Date.now();
  const workers = Array.from(
    {length: os.availableParallelism()},
    () => new Worker(new URL(import.meta.url), {workerData: R}),
  );
  // hand each idle worker the next job; resolve with the summaries in job order
  const run = (jobs) =>
    new Promise((resolve, reject) => {
      const out = new Array(jobs.length);
      let next = 0,
        done = 0;
      const feed = (w) => {
        if (next >= jobs.length) return;
        const k = next++;
        w.once('message', (summary) => {
          out[k] = summary;
          if (++done === jobs.length) resolve(out);
          else feed(w);
        });
        w.postMessage(jobs[k]);
      };
      for (const w of workers) {
        w.once('error', reject);
        feed(w);
      }
    });
  const {scenarios, layouts} = await HT.searchAll(R, run);
  await Promise.all(workers.map((w) => w.terminate()));
  for (const [id, s] of Object.entries(scenarios))
    console.log(
      id,
      s.orient,
      s.total.toFixed(1),
      s.hard ? 'HARD ' + s.issues.join(' | ') : '',
    );
  console.log(Date.now() - t, 'ms');
  const out = {
    generated: new Date().toISOString(),
    locks: R.locks ?? null,
    symmetricFront: !!R.symmetricFront,
    equilateralFronts: !!R.equilateralFronts,
    current: HT.summarize(R, HT.current(R)),
    scenarios,
    layouts,
  };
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
}
