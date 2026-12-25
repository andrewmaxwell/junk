3D Turmites - Ants that build cages, stars, coral and highways out of voxels from one tiny rule. Run time backward and they un-build them, down to nothing. Change a single voxel first, and they never find their way back.

# 3D Turmites

An ant walks a 3D grid of cells. Each cell has a state, and the rule gives one letter per state:

- **L / R** turn left or right
- **U / D** pitch up or down
- **N** carry straight on
- **B** turn back

Each step the ant reads its cell's state, turns by that state's letter, advances the cell to the next state (wrapping to 0), and steps forward. The ant keeps track of which way is up, so "left" is always its own left. A rule of only L and R never leaves the plane, so `RL` is exactly Langton's ant, highway and all.

The rule is the row of letters at the bottom, in the colors of their states. Tap one to change it and see what that does, or type a rule (2–16 letters), pick a preset, or roll a random one. Random only offers rules that build a real sculpture with one ant and aren't on a highway by step 30,000, though plenty get there later.

Drag to orbit and scroll or pinch to zoom. Space pauses, ← and → run time backward and forward, and `,` and `.` take one step. **Copy link** puts the rule, the ants, the step, every voxel you changed and the coloring in the URL, so it reopens the same sculpture, paused.

## Time runs both ways

Every step can be undone exactly: step back, set the cell back one state, and undo the turn that state called for. So **◀** needs no recording. The ants walk their own path in reverse and take the sculpture apart, voxel by voxel, until the world is empty.

Click a voxel first and it moves on by one state, as if an ant had passed. The first ant to reach it on the way back turns the wrong way, and from then on it's undoing steps that never happened. Instead of un-building, ants often run off on highways. It's the same reason a broken glass doesn't jump back onto the table, even though nothing in the laws of motion forbids it: going back only works if every last detail is right.

Keep going back past step 0 and there's a past. The empty world is only a moment. Langton's ant arrives along a highway that it's taking up behind it, enters a tangle, clears that away exactly, and then starts building. Its highway ends at step −9,977 and the next begins at step 9,977. `LRUD` is just as symmetric, around ±93,476, but most rules have a past nothing like their future.

The slider goes anywhere in between, by running the steps one way or the other.

## Highways

Many rules wander chaotically for a while and then lock into a *highway*, a pattern that repeats while moving in a straight line forever. When that happens the page says when it began and how it repeats, and the camera rides along. `RL` does it after about 10,000 steps, `LRUD` after about 93,000 and `LRULL` after about 400,000. `RLRUUUL` starts early but takes 25,436 steps to repeat.

Ants often repeat themselves for a while in the middle of chaos, so repetition isn't enough. A highway is only announced once every cell the ant needs next is either one the repeating stretch has already prepared or an empty one, all the way out. For one ant, that proves it never ends. With several, two highways could still cross later. A rule like `RRLDDDULRRLLLL`, which draws an ever-growing triangle, never counts.

## Sound

**Sound** plays the state each ant reads as one sample, 44,100 steps a second. Chaos has no pattern, so it hisses like white noise. A highway repeats, and anything that repeats fast enough is a tone: Langton's ant repeats every 104 steps, which makes 424 Hz, a little above concert A flat. Slower speeds play lower. The ants of a symmetric formation all read the same thing, so they sound as one until you change a voxel.

## Several ants

**Ants** starts 2, 4, 8, 24 or 48 ants as mirror images or rotations of the first, a few cells from the origin. Each step they all read their cells before any of them writes, so the result doesn't depend on their order, and the sculpture keeps the symmetry of the formation until you change a voxel: 48 ants have the full symmetry of the cube. A mirrored ant is left-handed, so its L is a right turn. The same rule usually builds something quite different with more ants: `LRRL` never leaves the plane with one ant, and builds an octahedral cage with 48.

## Color

**Age** colors each voxel by when an ant last visited it, from indigo for the longest ago through magenta and orange to pale yellow for the latest. The colors go by order rather than by time, so each covers about the same share of what's in view. While time runs backward, "latest" means the voxels most recently un-stepped. **State** gives each cell state its own color instead, the same as its letter in the rule.

## Notes

- A single ant starts at the origin facing +x with +y up.
- It pauses when it would draw more faces than the device's budget (3M on desktop, 1M on touch devices), store more than 2,000 chunks (600 on touch devices; each is 160 KB), or reach ±32,000 cells. Running the other way always works.
- Corners hemmed in by neighbors are darkened with per-vertex ambient occlusion, and one light, up and to the left of the viewer, casts soft shadows. The ants glow through the sculpture so you can always find them, and voxels you changed are outlined in blue.

## Code

- `turmite.js`: the ants and an unbounded grid of 32³ chunks holding each cell's state and when it was last visited. `run` steps forward and `back` undoes steps. One ant runs about 24M steps/s in Node.
- `highway.js`: finds highways and checks that the way ahead is clear.
- `mesher.js`: builds one mesh per chunk, with only the faces that touch empty cells. Each vertex carries its cell's state, age and ambient occlusion, about 0.7 ms per chunk.
- `sound.js`, `soundWorklet.js`: play the ants' reads.
- `main.js`: three.js scene, the shader that turns state and age into color, camera, controls and URL state.
- `node --test turmite3D/turmite.test.js` checks the ants, states and ages cell for cell against a slow, independent version that turns with rotation matrices, for every formation, and that running backward retraces a fresh run exactly, through step 0 and out the other side. It checks the highways of 18 rules against the periods in [Hamann's paper on 3D ants](https://wpmedia.wolfram.com/sites/13/2018/02/14-3-4.pdf) (2003), that a reported highway really goes on, that 48 ants keep the cube's symmetry, and that the mesher emits exactly one outward-facing quad per exposed face.
