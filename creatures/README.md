Creatures - 2026 - Creatures evolve their bodies and tiny brains and learn to walk, flailing at first, on ground that gets bumpier the farther they go

Every visit starts from random bodies and brains, so the first minute is mostly flailing and falling over. Within a minute or two the islands find real gaits and start reaching the bumpy ground.

Tap a creature (or its row) to follow it and watch its brain think. Drag a creature to shove it and see whether its gait recovers. Drag empty space to look around; scroll or pinch to zoom.

## How it works

Each creature has a box torso with 1 to 4 mirrored pairs of legs, each leg made of 1 to 3 segments, and maybe a tail of 1 to 3 segments. The torso's length, width and height, where each pair of legs attaches, each segment's length and thickness, and which way each knee bends all evolve. Every joint is a hinge that swings forward and back. Now and then a child's body plan changes: it copies a pair of legs, loses one, gains or loses a leg segment, or grows or loses a tail.

Its brain has 16 hidden neurons. Every step it senses its joint angles, which feet touch the ground, which way is down, how fast it's moving and spinning, and a clock, and picks a target angle for each joint's motor. The hidden neurons also hear what they were all doing a step earlier, which gives the brain a short memory. Each leg carries its own wiring to and from the hidden neurons, so when a pair of legs is copied, the new legs start out moving like the old ones. Motors are stronger for heavier bodies on fewer legs.

In the brain view, a line's color is its weight's sign (orange excites, blue inhibits) and its brightness is how much signal is flowing along it at that moment. Arcs beside the hidden neurons are memory. A neuron's fill is its current activity. Point at or tap a neuron to read its name and value.

Evolution runs in Web Workers, one island per worker (up to 8, or 4 on phones), without drawing anything. On an M4 Mac they simulate about 2,000 creature-seconds per second, so each island tries a generation of 48 creatures every 2.5 seconds or so. Each island starts from its own random body plan and keeps its own population of 48: the best 4 survive unchanged, and the rest are mutated children of the top 12. Islands never trade creatures, so each keeps its own kind of body instead of all copying one winner. The page shows each island's latest champion walking in its own lane, in real time.

A creature's score is how many meters forward it gets in 15 seconds, however it gets there, plus 0.3 for each second it spends upright. Falling over doesn't end its run: it keeps trying, and may get back up or scoot along on the ground. Its row says "down" while it's tipped more than 60°. The bonus is there because without it, flipping onto its back and scooting won every time: in headless runs, champions were upright about 6% of the time after 100 generations. With a bonus of 0.3 they walk, upright 99–100% of the time, and get farther too (4.8 and 9.4 m against 5.7 and 5.9 m). A bonus of 0.1 wasn't enough, and counting only distance gained while upright didn't help.

The ground never changes. It's flat for the first 3 meters, then rolling hills start, then shorter and choppier bumps join in at 6 and 10 meters, so the farther a creature gets, the rougher and less predictable the going: the tallest bumps are about 4cm at 5 m, 11cm at 10 m, 32cm at 15 m, and taller than a leg (about 60cm) past 25 m. Lines mark every 5 meters. Every try is exactly repeatable on the same ground, so a champion keeps its score. Off the strip the ground is flat in every direction.

The chart shows each island's best score over time.

The live race isn't an exact replay: champions were scored in the middle of the strip, and each walks the race in its own lane, over different bumps, so a champion can do better or worse than its score. A creature you shove is marked as shoved, since its distance is no longer its own.

Physics is Rapier (the SIMD WASM build) and rendering is three.js, both from jsdelivr.

## Files

- `genome.js`: the genes, body-plan mutations, and labels like "6 legs, tail".
- `sim.js`: terrain, building a body from genes, senses, brain, and scoring. Shared by the workers and the page.
- `evolve.js`: the genetic algorithm.
- `worker.js`: one island.
- `main.js`: starts the islands, runs the live race, grabbing and the camera.
- `brainView.js`, `chart.js`: the brain view and the progress chart.
- `test.js`: physics and evolution checks, run with `node creatures/test.js`.
