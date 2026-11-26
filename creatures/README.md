Creatures - 2026 - Four-legged creatures evolve tiny brains and learn to walk, flailing at first, on ground that gets bumpier as they improve

Every visit starts from random brains, so the first minute is mostly flailing and falling over. Within a minute or two the islands find real gaits, and the ground starts getting bumpier.

Tap a creature (or its row) to follow it and watch its brain think. Drag a creature to shove it and see whether its gait recovers. Drag empty space to look around; scroll or pinch to zoom.

## How it works

Each creature has a fixed body, a box torso and four legs with a hip and a knee each, and a small neural network: 24 senses, 16 hidden neurons, and 8 outputs. Every step it senses its joint angles, which feet touch the ground, which way is down, how fast it's moving and spinning, and a clock, and picks a target angle for each joint's motor. Evolution tunes the network's weights, a few body proportions, and the clock's speed.

In the brain view, a line's color is its weight's sign (orange excites, blue inhibits) and its brightness is how much signal is flowing along it at that moment. A neuron's fill is its current activity. Point at or tap a neuron to read its name and value.

Evolution runs in Web Workers, one island per worker (up to 8, or 4 on phones), without drawing anything. On an M4 Mac they simulate around 500 to 2000 creature-seconds per second, depending on how long creatures last before falling. Each island keeps its own population of 48: the best 4 survive unchanged, and the rest are mutated children of the top 12. Every 30 generations an island sends its champion to the next one. The page shows each island's latest champion walking in its own lane, in real time, on fresh ground.

A creature's score is the meters it walks forward in 15 seconds, plus 0.05 for each second it stays upright, so standing still beats lunging forward and falling on its face. It stops scoring when it tips more than 60° or drops its belly to the ground. Islands score each generation on new ground, so nobody memorizes one set of bumps. The ground gets one level bumpier when the median island's champions, each retested on the next generation's new ground, have averaged a score of 5 over the last 5 generations. (A generation's best score alone is partly luck: with 48 tries on one patch of ground, someone gets a good run. Leveling on it raced the ground ahead until nearly every champion fell in the race.) Each level raises the tallest bumps by about 2cm; legs are about 60cm long. The chart shows each island's best score over time, with a dashed line at each new level.

The page's live race is not a replay: champions walk on different ground than they were scored on, so a champion can fall in the race after scoring well. A creature you shove is marked as shoved, since its distance is no longer its own.

Physics is Rapier (the SIMD WASM build) and rendering is three.js, both from jsdelivr.

## Files

- `sim.js`: terrain, the creature's body, senses and brain, and scoring. Shared by the workers and the page.
- `evolve.js`: the genetic algorithm.
- `worker.js`: one island.
- `main.js`: starts the islands, raises the bumpiness, runs the live race, grabbing and the camera.
- `brainView.js`, `chart.js`: the brain view and the progress chart.
- `test.js`: physics checks, run with `node creatures/test.js`.
