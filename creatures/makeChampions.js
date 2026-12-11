// Picks the veterans that race from the first second (champions.js) out of
// long headless training runs:
//
//   node creatures/train.js 11 5000 > runs/11.jsonl   (one per seed, in parallel)
//   node creatures/makeChampions.js runs/*.jsonl
//
// From each run it scores the last few checkpoints on paths none of them saw
// and keeps the run's best, then writes the best few runs to champions.js
// with the physics fingerprint they were trained under. Retrain whenever
// test.js says the physics has changed.
import RAPIER from '@dimforge/rapier3d-simd-compat';
import {readFileSync, writeFileSync} from 'node:fs';
import {decode, describe} from './genome.js';
import {evaluate, makeTerrain, physicsFingerprint} from './sim.js';

const KEEP = 3; // veterans in the race
const CHECKPOINTS = 5; // last few of each run, every 10 generations
const VETERAN_PATHS = Array.from({length: 30}, (_, k) => 2e6 + k);

await RAPIER.init();
const terrain = makeTerrain();
const physics = physicsFingerprint(RAPIER, terrain);

const runs = [];
for (const file of process.argv.slice(2)) {
  const lines = readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l));
  let best;
  for (const line of lines.slice(-CHECKPOINTS)) {
    const genome = await decode(line.genome);
    const {fitness} = evaluate(RAPIER, terrain, genome, VETERAN_PATHS);
    if (!best || fitness > best.fitness) best = {...line, fitness};
  }
  if (!best) continue;
  console.log(
    `${file}: generation ${best.generation}, ${(-best.fitness).toFixed(2)} m on ${VETERAN_PATHS.length} new paths, ${best.body}`,
  );
  runs.push(best);
}
runs.sort((a, b) => b.fitness - a.fitness);

const veterans = runs.slice(0, KEEP).map((r) => ({
  seed: r.seed,
  generations: r.generation + 1,
  hours: +(r.seconds / 3600).toFixed(1),
  fitness: r.fitness,
  genome: r.genome,
}));
for (const v of veterans) describe(await decode(v.genome)); // still whole
writeFileSync(
  new URL('./champions.js', import.meta.url),
  `// Veterans: champions evolved for hours headless, which race from the first
// second while the islands start from scratch. Written by makeChampions.js;
// don't edit by hand. \`physics\` is the fingerprint they were trained under,
// and the page leaves them out if it no longer matches. \`fitness\` is minus
// their average distance from the ball on these ${VETERAN_PATHS.length} paths.
export const physics = ${JSON.stringify(physics)};
export const paths = ${JSON.stringify(VETERAN_PATHS)};
export const veterans = ${JSON.stringify(veterans, null, 2)};
`,
);
console.log(`Wrote ${veterans.length} veterans to champions.js`);
