# creatures

Notes on what was learned the hard way. See README.md for what it does.

## Rapier (JS build, 0.21)

- Heightfield layout: `ColliderDesc.heightfield(nrows, ncols, heights, scale)` has rows along **z** and columns along **x**, stored column by column, so `heights[i * (nz + 1) + j]` with i along x. `test.js` checks this with raycasts; the wrong order put the sensed ground up to 75cm off the physics ground.
- Multibody joints have no motors in the JS API, so joints are impulse joints. `SphericalImpulseJoint` also lacks `configureMotorModel` here.
- Use `MotorModel.ForceBased` with `setMotorMaxForce`; stiffness is then roughly N·m/rad. `AccelerationBased` with the same numbers barely reached its targets.
- A chain of impulse joints with a light body in the middle (a 0.2kg hip link for a sideways hip joint) blew apart: joints swung past their limits and creatures collapsed. That's why legs only have hip and knee for now. A heavier link or more solver iterations didn't fix it reliably.
- At stiffness 80 a neutral creature slowly folded up and fell over; 300 holds it (`test.js` checks a neutral brain stands for a whole episode). A light torso (density 150) helps too.
- Every getter (`translation()`, `rotation()`) crosses into WASM and allocates. `Creature.readPoses()` reads each body once per step.

## Speed

- Physics is about 95% of evaluation time; the brain is about 0.01 ms per step.
- The heightfield costs about 3× a flat box ground. 0.2m cells instead of 0.1m, plus the SIMD build, took a step from 0.089 to 0.048 ms (headless Node, bumpiness 3). 0.25m cells were only slightly faster again (0.044) and make bumps more faceted.
- "Tries per second" was a misleading speed readout: it drops as creatures learn to stay up for the whole 15 seconds. The page shows simulated creature-seconds per real second instead.

## Evolution

- Without the upright bonus, evolution found lunging forward and falling (about 0.8m) and stayed there.
- Brain outputs are centered on a standing pose (knees slightly bent) and the first random weights are small, so new creatures stand and twitch rather than collapse.
- Leveling up on each generation's best score raced to bumpiness 12 in about 3 minutes while champions mostly fell in the live race (best of 48 on one patch of ground is partly luck). The 5th-best score was too strict (still flat after 3 minutes). Retesting last generation's champion on new ground (it's always first in the next population) gives bumpiness 3 by about 3 minutes, with most champions still walking.
- Migrating every 10 generations let one genome take over most islands within a minute; every 30 keeps them distinct.

## Working on it

- `npm run dev` live-reloads on any save in the repo, which restarts evolution from scratch.
- `node creatures/test.js` uses the npm copy of `@dimforge/rapier3d-simd-compat` (a root dev dependency); the page loads the same version from jsdelivr. Keep the versions in step.
