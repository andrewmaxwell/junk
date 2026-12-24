// Evolves sumo stables headless in Node, one worker thread each:
//
//   node creatures/trainSumo.js <seed> <seconds> <file>
//
// Writes a line of JSON for each generation's champion: its stable, body,
// share of wins against the six founders and encoded genome.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {appendFileSync, writeFileSync} from 'node:fs';
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from 'node:worker_threads';
import {veterans} from './champions.js';
import {decode, describe, encode} from './genome.js';
import {makeRandom} from './random.js';
import {makeFounders, runStable} from './sumoEvolve.js';

await RAPIER.init();
if (isMainThread) {
  const [seed, seconds, file] = process.argv.slice(2);
  writeFileSync(file, '');
  const founders = makeFounders(
    RAPIER,
    await Promise.all(veterans.map((v) => decode(v.genome))),
    makeRandom(+seed),
  );
  const workers = founders.map(
    (_, stable) =>
      new Worker(new URL(import.meta.url), {
        workerData: {stable, seed: +seed * 100 + stable, founders},
      }),
  );
  for (const worker of workers) {
    worker.on('message', async ({stable, generation, genome, exam}) => {
      for (const other of workers) other.postMessage({stable, genome});
      const line = {stable, generation, exam, body: describe(genome)};
      line.genome = await encode(genome);
      appendFileSync(file, `${JSON.stringify(line)}\n`);
    });
  }
  setTimeout(() => process.exit(), seconds * 1000);
} else {
  const hear = runStable(RAPIER, workerData, (data) =>
    parentPort.postMessage(data),
  );
  parentPort.on('message', hear);
}
