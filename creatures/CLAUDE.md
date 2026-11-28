# creatures

Notes on what was learned the hard way. See README.md for what it does.

## Rapier (JS build, 0.21)

- Heightfield layout: `ColliderDesc.heightfield(nrows, ncols, heights, scale)` has rows along **z** and columns along **x**, stored column by column, so `heights[i * (nz + 1) + j]` with i along x. `test.js` checks this with raycasts; the wrong order put the sensed ground up to 75cm off the physics ground.
- Multibody joints have no motors or limits in the JS API (still true in 0.21), so joints are impulse joints. `SphericalImpulseJoint` also lacks `configureMotorModel` here.
- Use `MotorModel.ForceBased` with `setMotorMaxForce`; stiffness is then roughly N·m/rad. `AccelerationBased` with the same numbers barely reached its targets.
- A chain of impulse joints with a light body in the middle (a 0.2kg hip link for a sideways hip joint) blew apart: joints swung past their limits and creatures collapsed. That's why every joint is a single hinge (its axis can point any way). A heavier link or more solver iterations didn't fix it reliably.
- The same goes for a light torso carrying heavy limbs: an 8-legged creature with a 3kg torso and 14kg of legs blew up even with its brain silenced. Bodies with a joint between parts more than 10× apart in mass can't be built now (`MAX_MASS_RATIO` in body.js); 30× and 100× built more bodies but broke more of them.
- A cap on how fast joint targets can move (8 rad/s) was tried against that blowup and didn't help, so it was removed.
- Rapier splits each heightfield cell into two triangles along the (i+1, j)–(i, j+1) diagonal. `groundHeight` uses the same split; bilinear blending was up to 9cm off on sharp bumps.
- Creatures used to fall forever when they wandered off the strip, because the flat ground around it was only drawn. `createWorld` adds flat colliders on every side; `test.js` checks for gaps.
- A fresh world per try (0.14ms to build) makes scores exactly repeatable. Reusing one world let the same genome's score drift by up to a centimeter.
- Every getter (`translation()`, `rotation()`) crosses into WASM and allocates. `Creature.readPoses()` reads each body once per step.

## Arbitrary bodies (the tree genome)

- Joint limits hold on a single hinge with any axis (checked with pendulums), and Rapier's angle sign matches `jointAngle`. What fails is long chains of light parts: with the muscles off, joints in a 40-70 g tentacle sagged 0.4-0.7 rad past their limits under gravity alone. More solver iterations only shrink this: silent random bodies stopped by the guard were 15% at 6 iterations, 9% at 12, 6% at 16, 4% at 24 (0.039, 0.055, 0.066, 0.090 ms/step). Internal PGS passes per iteration do it more cheaply (see Creep).
- Muscle torque is 300 kPa × π r³ for a joint r thick, so short thick parts are strong but light. Their springs had natural frequencies of about 300 rad/s, beyond what a 60 Hz step can follow, so each muscle is capped at 5 Hz for what it swings (critically damped). (Its measured effect on energy used the broken energy formula below.)
- Energy test: a silent creature's energy (motion, spin and height) shouldn't rise once it settles. Compute spin energy from `principalInertia()` in `principalInertiaLocalFrame()`: `effectiveAngularInertia()` returns a view into Rapier's memory that the next getter (`worldCom()`) overwrites, which made kinetic energy swing wildly and even go negative. Every energy number recorded before that fix (0.3 J/kg for a lone box, 0.2 J/kg for the worst 5% of bodies, the 4× from capping muscles) was mostly that error. Measured properly at 6 × 6 iterations: worst 0.24 J/kg, 95th percentile 0.03.
- Energy budget: energy gained minus the most the muscles could have done (strongest torque × |angle change|, per step) should never rise. It rose at most 0.07 J/kg for any champion checked or 300 random bodies, so no energy exploit is known. A 15 kg ball with two plate wings launched its center 2.2 m at a peak 266 W/kg: within budget, and about what the best jumping animals (bushbabies) manage.
- Shaking: brains used to switch joint targets every step (27-49 reversals/s for every veteran), so joints shook at about 12 Hz and creatures moved by vibrating. Those gaits lost 80-90% of their distance with the same brain at 120 or 240 Hz physics. A 30 ms first-order muscle activation (`ACTIVATION_SECONDS`) cut joint shaking from 0.07-0.19 to 0.002-0.08 rad and slow swings grew to about 0.5 rad. 60 ms was no more robust and evolved less far (4 seeds).
- Phantom spin: with smoothing, one champion still only worked at 60 Hz. Its 0.5 kg torso, between 2-3 kg balls, had a joint jammed at its limit; Rapier reported the torso spinning at 20-28 rad/s while it barely turned, and contacts pushed on that. The guard now compares each part's angular velocity with how far it really turned over the step before a check, averaged over about a second (`MAX_PHANTOM_SPIN`). At 12 × 1 iterations, champions that held up at finer physics peaked at 1.2-3.9, ones that didn't at 9-24, and random bodies up to 18, so the limit was 8. At 6 × 6, random bodies peak at 4.8 (150 twitching, 150 silent), and with a limit of 8 three of four champions evolved to sit at 5.4-7.5, pressing against it. At 5, four seeds evolved to 3.1-18.2 m at 2.7-5.5, and three of four kept 10-13 m at 240 Hz or 24 iterations.
- Re-scoring champions under stricter physics (24 iterations, 4 substeps) is NOT an exploit test. The six tree champions dropped from 11-17 m to 0.2-5.6 m, but so did the old quadruped veterans, honest walkers: going from 6 to 12 iterations alone took the best from 20.6 m to 1.3 m. Every evolved gait is tuned to the exact simulation it grew up in. It's still a useful hint, not a verdict: with the same 60 Hz brain at 120 Hz physics the shaking veterans kept 7-18% of their distance, and after smoothing and the phantom-spin guard, champions kept 18-87% (6 seeds).
- Creep: a champion built as a cylinder on four 7 kg balls drifted 0.13 m/s with its brain silenced, never slowing, on flat ground. Each pair of sibling balls was squeezed together by its muscles while one rested on the ground, and the contact solver turned the squeeze into a crawl. Neither the phantom spin guard (1.3) nor the energy test can see it. More internal PGS passes per solver iteration fixed it; from 5 to 15 s it drifted 1.38 m at 12 × 1 iterations, 0.60 at 24 × 1, 0.60 with 2 substeps, 0.14 at 12 × 4, 0.36 at 8 × 4, 0.22 at 6 × 6. 6 × 6 costs the same as 12 × 1 (0.058 vs 0.056 ms/step) and the guard stopped 6 of 100 silent random bodies instead of 15. It's kept in `creeper.js` for test.js.
- Moving a body away from its joint with `setTranslation` doesn't separate the joint: Rapier pulls it back within the step without adding velocity. test.js shows the guard a spoiled state directly instead.
- `copies()` once multiplied a repeated part's children by every copy, though they only grow from the last one; `describe` said 11 parts for a 7-part body. test.js checks parts built against `partCount`.
- Repeated copies once grew from 2 × `top` below the last copy's center instead of its end (`top`), so every link after the first floated a half-length away on an invisible joint: a quarter of all parts, up to 60 cm off. The overlap check and the guard can't see this, since the joint holds its anchors exactly; test.js now checks every part hangs from its parent's surface.
- Random bodies grow a part at a time, keeping only parts that leave a buildable body. Drawing a whole random tree and rejecting it built only 14% (median 3 parts); growing builds every one (median 8).

## Speed

- Physics is about 90% of evaluation time. Tree bodies run about 0.06 ms per step at 6 solver iterations × 6 internal passes (median 8 parts).
- The heightfield costs about 3× a flat box ground. 0.2m cells instead of 0.1m, plus the SIMD build, took a step from 0.089 to 0.048 ms (headless Node, bumpiness 3). 0.25m cells were only slightly faster again (0.044) and make bumps more faceted.
- "Tries per second" was a misleading speed readout: it drops as creatures learn to stay up for the whole 15 seconds. The page shows simulated creature-seconds per real second instead.

- Early stopping (`scorePopulation` in evolve.js): new children walk 5 s and only the best 20 of 44 walk the full 15 s; the 4 elites reuse last generation's exact scores. 420 creature-seconds per generation instead of 720 (1.71×). Sized from 240 recorded generations (every child's score at 2.5/5/7.5/10/15 s): at 5 s/keep 20, the best child was never cut and 0.5 of the 12 parents per generation went to the 13th-best instead. Checked with training, 6 seeds: 18.3 vs 18.4 average at generation 100 (no loss per generation), and 19.2 vs 18.4 at equal creature-seconds (5 of 6 seeds ahead). Cutting at 2.5 s, or keeping 12, lost parents much more often.
- A 1/30 s step was 2.0× cheaper per episode and, with the motors as they are, evolved as far per generation over 3 seeds, but its physics fails test.js: a neutral quadruped falls over and knees swing past their limits. Motor stiffness 200-500 with damping 15-30 didn't fix that, and with damping 30 evolution did clearly worse (13.6 vs 17.9 at generation 100, 3 seeds). Dropped. Fewer solver iterations (4: 1.15×, 2: 1.36× per episode) weren't tried in training.

## Evolution

- Score is distance only, measured at the center of mass. Earlier versions with fixed quadrupeds needed a bonus for staying upright (0.3 per second), or every island flipped over and scooted on its back; with arbitrary bodies there's no upright to reward, and flopping is allowed.
- Crossover is gone: it only ever applied to identical body plans, which tree bodies rarely share. Migration between islands was removed so islands keep distinct bodies.
- The brain is recurrent: hidden neurons also read all hidden neurons from the previous step (`memory`, 16×16).
- Brain outputs are centered on each joint's evolved resting angle, and the first random weights are small, so new creatures twitch rather than thrash.
- An earlier version made the ground bumpier in levels as the islands improved, with new random ground every generation, and stopped scoring creatures once they tipped over. Replaced by fixed ground that gets rougher with distance and no disqualification, so creatures can get back up or scoot. Leveling on a generation's best score raced the ground ahead of the creatures (best of 48 on random ground is partly luck); retesting the previous champion worked better.
- Migrating every 10 generations let one genome take over most islands within a minute. Migration is gone now that bodies evolve.

## The live race

- Each runner has its own Rapier world at z=0, exactly like `evaluate`, and is only drawn moved over to its lane, so the race replays scores bit for bit (`test.js` checks this, with several worlds stepped in turn). One shared world with a lane per runner put each champion on bumps it never saw: a 15.2 champion walked 0.1 m.
- Champions stray 1-5 m sideways in 15 s (measured with `train.js`), so lanes can't be slices of the strip. Instead every wave's sideways frequency is a whole multiple of 2π/`TERRAIN.period` (1.6 m), the strip is ±12 m wide, and lanes sit on whole periods. `terrain.at(x, z)` is the unfaded height, which the page uses to draw the course across all lanes. Snapping the frequencies made the tallest bumps about a third lower (test.js went from 7/23/65 cm to 5/15/42 cm at 3/10/20 m).
- The ±12 m strip costs no measurable step time over ±5 m.
- Share links hold genomes from `encode` in genome.js: deflated JSON, exact because brain weights are kept as float32 values written as plain numbers. Anything rounder changes the gait. Shared scores are re-measured in the page with `evaluate`.
- Bundled veterans (champions evolved ahead of time, racing in the grey lane) were removed: they had to be retrained after every physics change, and a veteran from another simulation felt inconsistent next to the islands.
- The flat ground plane is drawn first with `depthWrite: false`. As an ordinary surface 5 mm under the course, it flickered against the course where the bumps fade in (5-15 m), the two surfaces fighting over depth.

## Saved progress

- Each island's top 12 (all `nextGeneration` breeds from), its generation and chart are saved to localStorage as `creatures-progress`, about 500 KB for 8 islands, every 15 s and on pagehide. On load the worker breeds its first generation from them and the saved best races at once. Elites are scored again each generation, so a save from older physics just settles to the new scores; one that won't decode starts fresh.
- Saves carry a physics fingerprint: the exact score of `randomGenome(makeRandom(1))`, computed at load (one 15 s episode, a few tens of ms). Any change to physics, bodies or brains changes it, and a save with another fingerprint starts over. Nobody has to remember to bump a version.

## Working on it

- `npm run dev` live-reloads on any save in the repo, which restarts evolution from scratch.
- `node creatures/train.js <seed> <generations>` evolves one island headless and prints the champion with its encoded genome every 10 generations. Close any open page first: its 8 workers and 6 trainers on a 10-core Mac made a generation take about 20 s instead of a few.
- `node creatures/test.js` uses the npm copy of `@dimforge/rapier3d-simd-compat` (a root dev dependency); the page loads the same version from jsdelivr. Keep the versions in step.
