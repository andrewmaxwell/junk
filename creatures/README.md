Creatures - 2026 - Four-legged creatures evolve tiny brains to walk across ground that gets bumpier as they improve

Each creature has a fixed body (a box torso and four legs, each with a hip and a knee) and a small neural network. Every step, the network senses its joint angles, which feet touch the ground, which way is down, how fast it's moving and spinning, and a clock signal, and picks a target angle for each joint's motor. Evolution tunes the network's weights, a few body proportions, and the clock's speed.

Evolution runs in Web Workers, one island per worker, as fast as each core allows, without drawing anything. Each island keeps its own population of 48, so different islands find different gaits; now and then an island sends its champion to the next one. The page shows each island's latest champion walking in its own lane in real time.

A creature scores the distance it walks in 15 seconds, plus a little for each second it stays upright. It stops scoring if it tips over or drops its belly to the ground. The ground starts flat, and gets one level bumpier whenever the median island's champion scores 6.

Populations are saved in IndexedDB, so reloading picks up where evolution left off. Press R to start over.

Physics is Rapier (WASM) and rendering is three.js.

## Files

- `sim.js` — terrain, the creature's body, senses and brain, and scoring. Shared by the workers and the page.
- `evolve.js` — the genetic algorithm.
- `worker.js` — one island.
- `main.js` — starts the islands, runs the live race, raises the bumpiness, saves progress.
- `storage.js` — IndexedDB save and load.
