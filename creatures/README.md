Creatures - 2026 - Creatures evolve their bodies and tiny brains and learn to walk, flailing at first, on ground that gets bumpier the farther they go

Every visit starts from random bodies and brains, so the first minute is mostly flailing and falling over. Within a minute or two the islands find real gaits and start reaching the bumpy ground. The grey runner is a veteran, evolved for a few hundred generations ahead of time, so you can see where they're headed.

Tap a creature (or its row) to follow it and watch its brain think. Drag a creature to shove it and see whether its gait recovers. Drag empty space to look around; scroll or pinch to zoom. **Share** in the brain panel makes a link that brings that exact creature back in the grey lane, for anyone. Progress is saved in your browser, so a reload carries on where it left off; **Start over** clears it.

## How it works

Each creature has a box torso with 1 to 4 mirrored pairs of legs, each leg made of 1 to 3 segments, and maybe a tail of 1 to 3 segments. The torso's length, width and height, where each pair of legs attaches, each segment's length and thickness, and which way each knee bends all evolve. Every joint is a hinge that swings forward and back. Now and then a child's body plan changes: it copies a pair of legs, loses one, gains or loses a leg segment, or grows or loses a tail.

Its brain has 16 hidden neurons. Every step it senses its joint angles, which feet touch the ground, which way is down, how fast it's moving and spinning, and a clock, and picks a target angle for each joint's motor. The hidden neurons also hear what they were all doing a step earlier, which gives the brain a short memory. Each leg carries its own wiring to and from the hidden neurons, so when a pair of legs is copied, the new legs start out moving like the old ones. Motors are stronger for heavier bodies on fewer legs.

In the brain view, a line's color is its weight's sign (orange excites, blue inhibits) and its brightness is how much signal is flowing along it at that moment. Arcs beside the hidden neurons are memory. A neuron's fill is its current activity. Point at or tap a neuron to read its name and value.

Evolution runs in Web Workers, one island per worker (up to 8, or 4 on phones), without drawing anything. On an M4 Mac, 8 islands simulate about 1,700–2,400 creature-seconds per second (the page's "× real time"). A generation needs only 420 creature-seconds of its 48 × 15, so each island tries a generation every 2 seconds or so: every new creature walks 5 seconds, and only the 20 best so far walk the rest. The others were almost sure to miss out on being parents anyway, and in test runs this got as far per generation as scoring everyone fully, 1.7× faster. The 4 best from the last generation aren't run again, since they'd score exactly the same. Each island starts from its own random body plan and keeps its own population of 48: the best 4 survive unchanged, and the rest are mutated children of the top 12. Islands never trade creatures, so each keeps its own kind of body instead of all copying one winner. The page shows each island's latest champion walking in its own lane, in real time, beside the grey guest.

A creature's score is how many meters forward it gets in 15 seconds, however it gets there, plus 0.3 for each second it spends upright. Falling over doesn't end its run: it keeps trying, and may get back up or scoot along on the ground. Its row says "down" while it's tipped more than 60°. The bonus is there because without it, flipping onto its back and scooting won every time: in headless runs, champions were upright about 6% of the time after 100 generations. With a bonus of 0.3 they walk, upright 99–100% of the time, and get farther too (4.8 and 9.4 m against 5.7 and 5.9 m). A bonus of 0.1 wasn't enough, and counting only distance gained while upright didn't help.

The ground never changes. It's flat for the first 3 meters, then rolling hills start, then shorter and choppier bumps join in at 6 and 10 meters, so the farther a creature gets, the rougher and less predictable the going: the tallest bumps are about 1cm at 5 m, 6cm at 10 m, 15cm at 15 m and 33cm at 25 m. Lines mark every 5 meters. Every try is exactly repeatable on the same ground, so a champion keeps its score.

The chart shows each island's best score over time.

The live race is an exact replay. Each runner gets a physics world of its own, built just like the one it was scored in, so unless you shove it, it ends the race with exactly the score it was picked for: a row reading "3.1 / 9.4" has 3.1 so far and will finish on 9.4. (Earlier, all the runners shared one world, each in its own lane over different bumps, and a champion that scored 15.2 could walk 0.1 m.) To draw them side by side anyway, the ground repeats exactly every 1.6 meters sideways, and each runner is drawn a whole number of those apart, so the ground you see under a creature is the ground it's walking on, even when it wanders into another lane. Runners don't touch each other. A creature you shove is marked as shoved, since its score is no longer its own.

Shared links carry the creature's genes bit for bit in the part of the URL after the `#`, which never reaches a server. Rounded genes wouldn't do: a gait is chaotic enough that a creature a millionth off can fall where the original walked. A shared creature or veteran is scored again in your browser, since another browser's math could in principle send it down a different path.

Physics is Rapier (the SIMD WASM build) and rendering is three.js, both from jsdelivr.

## Files

- `genome.js`: the genes, body-plan mutations, labels like "6 legs, tail", and the encoding for share links.
- `sim.js`: terrain, building a body from genes, senses, brain, and scoring. Shared by the workers and the page.
- `evolve.js`: the genetic algorithm.
- `worker.js`: one island.
- `main.js`: starts the islands, runs the live race, the course, grabbing, sharing and the camera.
- `brainView.js`, `chart.js`: the brain view and the progress chart.
- `veterans.js`: the champions evolved ahead of time for the grey lane.
- `train.js`: evolves one island headless, run with `node creatures/train.js <seed> <generations>`.
- `test.js`: physics, replay and evolution checks, run with `node creatures/test.js`.
