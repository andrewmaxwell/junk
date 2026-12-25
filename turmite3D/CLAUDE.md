# 3D Turmites

- Run `node --test turmite3D/turmite.test.js` after touching `turmite.js`, `highway.js` or `mesher.js`. The reference implementation in the test is deliberately slow and different (string keys, Rodrigues rotations). Don't "simplify" it to share code with `turmite.js`, or it stops being an independent check.
- Presets came from a brute-force search over all rules of up to 5 letters (300k steps each), followed by looking at the candidates. Measured, so nobody repeats it:
  - Most compact blobs look alike.
  - A mirror-symmetry score found nothing truly symmetric up to 6 letters (best ~0.74).
  - Many rules become highways within a few thousand steps. The visually distinct ones were picked: coral, highway after chaos, necklace (`ULLB`, a slow diagonal string of crystals), caterpillar (`UNLNL`) and spire (`LUDD`). The last two were later dropped from the preset list to make room for the multi-ant ones.
- The original 2023 version painted each voxel at the ant's new cell with the old cell's state, so about a third of what it showed was wrong. It also turned by stepping a counter through six fixed directions rather than relative to the ant.
- Multi-ant presets came from the same kind of search with 48 ants (20k steps, rules up to 5 letters): 776 stay compact. The sparse ones are the crystals worth looking at. `LRRL`, `UND`, `LNBLN`×24 and `UDNN`×8 keep growing slowly past 600k steps. `LLBRB` and `LLRRN` shoot off on highways by 100k–300k.
- Ants must not start stacked on one cell: they advance it together, and when the stack size is a multiple of the number of states nothing ever changes (`LRUD` with 48 ants at the origin built 0 voxels). That's why several ants start at the images of (3, 1, 2).
- Tried and removed: three.js `GTAOPass` (screen-space ambient occlusion). It cost about 8 ms a frame at 1280×720 on an M4 and was barely visible next to the per-vertex AO and shadows.
- Tone mapping is off on purpose. Neutral tone mapping in `OutputPass` crushed the dark background and shadows, and the lights are set so lit colors stay under 1.
- Ages are in ticks, which count steps in either direction, not in steps. That's what lets time run backward without a history. The slider steps the live world to where it's dragged rather than replaying from 0.
- The state after a change is fully given by the rule, the ants, `taps` (step and cell of every changed voxel, in order) and the final step. Links hold exactly that.
- With several ants, each finds its cells partly prepared by the others, so `highway.js` checks an ant's path against everyone's recent cells. Checking only its own missed every multi-ant highway.
- Once a voxel is changed, ants can run off at 5,000 cells/s (at the default 10k steps/s). So the camera leaves them out (`withoutRunaways` in `main.js`). Leaving out just the ants on proven highways wasn't enough, because some ride along another ant's trail, and neither was going by the median face, because the trails can outweigh the sculpture. In Cage they usually hit the memory budget before step 0.
- Tried and dropped: coloring by when a voxel was first built instead of last visited. It looked almost the same.
- Ray tracing (WebGPU, soft skylight and bounced color) looked much better in an offline mockup. Andrew chose to leave it for a later pass (2026-12-25).
