# creatures

Notes on what was learned the hard way. See README.md for what it does.

## Rapier (JS build, 0.21)

- Heightfield layout: `ColliderDesc.heightfield(nrows, ncols, heights, scale)` has rows along **z** and columns along **x**, stored column by column, so `heights[i * (nz + 1) + j]` with i along x. `test.js` checks this with raycasts; the wrong order put the sensed ground up to 75cm off the physics ground.
- Multibody joints have no motors in the JS API, so joints are impulse joints. `SphericalImpulseJoint` also lacks `configureMotorModel` here.
- Use `MotorModel.ForceBased` with `setMotorMaxForce`; stiffness is then roughly N·m/rad. `AccelerationBased` with the same numbers barely reached its targets.
- A chain of impulse joints with a light body in the middle (a 0.2kg hip link for a sideways hip joint) blew apart: joints swung past their limits and creatures collapsed. That's why every joint is a forward/back hinge. A heavier link or more solver iterations didn't fix it reliably.
- The same goes for a light torso carrying heavy limbs. With evolving bodies, an 8-legged creature with a 3kg torso and 14kg of legs blew up (parts at 50m/s, flung 50m down the course, scoring 52-63) even with its brain silenced. More solver iterations, PGS iterations, a half time step, angular damping and weaker motors didn't fix it; a torso as dense as the legs did, but overloaded knees past their limits in other bodies. Now the torso's mass is set equal to its limbs' (`setMass` after the limbs are built). Across 300 random bodies the fastest part then stays under about 6m/s; test.js runs 80.
- A cap on how fast joint targets can move (8 rad/s) was tried against that blowup and didn't help, so it was removed.
- At stiffness 80 a neutral creature slowly folded up and fell over; 300 holds it (`test.js` checks a neutral brain stands for a whole episode). A light torso (density 150) helps too.
- Rapier splits each heightfield cell into two triangles along the (i+1, j)–(i, j+1) diagonal. `groundHeight` uses the same split; bilinear blending was up to 9cm off on sharp bumps.
- Creatures used to fall forever when they wandered off the strip, because the flat ground around it was only drawn. `createWorld` adds flat colliders on every side; `test.js` checks for gaps.
- A fresh world per try (0.14ms to build) makes scores exactly repeatable. Reusing one world let the same genome's score drift by up to a centimeter.
- Every getter (`translation()`, `rotation()`) crosses into WASM and allocates. `Creature.readPoses()` reads each body once per step.

## Speed

- Physics is about 95% of evaluation time; the brain is about 0.01 ms per step.
- The heightfield costs about 3× a flat box ground. 0.2m cells instead of 0.1m, plus the SIMD build, took a step from 0.089 to 0.048 ms (headless Node, bumpiness 3). 0.25m cells were only slightly faster again (0.044) and make bumps more faceted.
- "Tries per second" was a misleading speed readout: it drops as creatures learn to stay up for the whole 15 seconds. The page shows simulated creature-seconds per real second instead.

- Early stopping (`scorePopulation` in evolve.js): new children walk 5 s and only the best 20 of 44 walk the full 15 s; the 4 elites reuse last generation's exact scores. 420 creature-seconds per generation instead of 720 (1.71×). Sized from 240 recorded generations (every child's score at 2.5/5/7.5/10/15 s): at 5 s/keep 20, the best child was never cut and 0.5 of the 12 parents per generation went to the 13th-best instead. Checked with training, 6 seeds: 18.3 vs 18.4 average at generation 100 (no loss per generation), and 19.2 vs 18.4 at equal creature-seconds (5 of 6 seeds ahead). Cutting at 2.5 s, or keeping 12, lost parents much more often.
- A 1/30 s step was 2.0× cheaper per episode and, with the motors as they are, evolved as far per generation over 3 seeds, but its physics fails test.js: a neutral quadruped falls over and knees swing past their limits. Motor stiffness 200-500 with damping 15-30 didn't fix that, and with damping 30 evolution did clearly worse (13.6 vs 17.9 at generation 100, 3 seeds). Dropped. Fewer solver iterations (4: 1.15×, 2: 1.36× per episode) weren't tried in training.

## Evolution

- When falling ended a creature's run, evolution without a bonus for staying upright found lunging forward and falling (about 0.8m) and stayed there. Now falling doesn't end a run. With distance alone as the score, every island learned to flip over and scoot on its back within a minute and never walked; see the comment on `UPRIGHT_BONUS` in sim.js for the measured alternatives. The comparison script evolved 2 seeds × 100 generations per option headless in Node, about 4 minutes each.
- Bodies evolve: 1-4 mirrored leg pairs of 1-3 segments, optional tail, sizes per segment. Each leg pair carries its own brain wiring, so structural mutations (duplicate/remove a pair, grow/shrink a segment or tail) keep the rest of the brain intact. Crossover only happens between identical body plans. Migration between islands was removed so islands keep distinct bodies.
- The brain is recurrent: hidden neurons also read all hidden neurons from the previous step (`memory`, 16×16).
- Brain outputs are centered on a standing pose (knees slightly bent) and the first random weights are small, so new creatures stand and twitch rather than collapse.
- An earlier version made the ground bumpier in levels as the islands improved, with new random ground every generation, and stopped scoring creatures once they tipped over. Replaced by fixed ground that gets rougher with distance and no disqualification, so creatures can get back up or scoot. Leveling on a generation's best score raced the ground ahead of the creatures (best of 48 on random ground is partly luck); retesting the previous champion worked better.
- Migrating every 10 generations let one genome take over most islands within a minute. Migration is gone now that bodies evolve.

## The live race

- Each runner has its own Rapier world at z=0, exactly like `evaluate`, and is only drawn moved over to its lane, so the race replays scores bit for bit (`test.js` checks this, with several worlds stepped in turn). One shared world with a lane per runner put each champion on bumps it never saw: a 15.2 champion walked 0.1 m.
- Champions stray 1-5 m sideways in 15 s (measured with `train.js`), so lanes can't be slices of the strip. Instead every wave's sideways frequency is a whole multiple of 2π/`TERRAIN.period` (1.6 m), the strip is ±12 m wide, and lanes sit on whole periods. `terrain.at(x, z)` is the unfaded height, which the page uses to draw the course across all lanes. Snapping the frequencies made the tallest bumps about a third lower (test.js went from 7/23/65 cm to 5/15/42 cm at 3/10/20 m).
- The ±12 m strip costs no measurable step time over ±5 m.
- Share links and `veterans.js` hold genomes from `encode` in genome.js: body genes as float64, weights as float32, exactly as they're kept. Anything rounder changes the gait. Veteran and shared scores are re-measured in the page with `evaluate`.

## Saved progress

- Each island's top 12 (all `nextGeneration` breeds from), its generation and chart are saved to localStorage as `creatures-progress`, about 500 KB for 8 islands, every 15 s and on pagehide. On load the worker breeds its first generation from them and the saved best races at once. Elites are scored again each generation, so a save from older physics just settles to the new scores; one that won't decode starts fresh.

## Working on it

- `npm run dev` live-reloads on any save in the repo, which restarts evolution from scratch.
- `node creatures/train.js <seed> <generations>` evolves one island headless and prints the champion with its encoded genome every 10 generations. Close any open page first: its 8 workers and 6 trainers on a 10-core Mac made a generation take about 20 s instead of a few.
- `node creatures/test.js` uses the npm copy of `@dimforge/rapier3d-simd-compat` (a root dev dependency); the page loads the same version from jsdelivr. Keep the versions in step.
