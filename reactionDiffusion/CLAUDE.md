# reactionDiffusion

- There was a flat 2D view (WebGL2, with a live map of every F and k) until December 2026. Andrew had it removed: two very different modes in one app was confusing, and 3D is the interesting one. It's in git before that if it's ever wanted.
- Diffusion is Pearson's in cell units: Da = 2e-5 / (2.5/256)² ≈ 0.2097, Db half that, dt = 1, times DIFFUSION. Karl Sims' popular 1.0 / 0.5 with weights 0.2 / 0.05 is the same stencil times 0.3, so his F and k also give the same pattern types.
- `bodies.webp` is made by `bakeBodies.js`. Re-bake it if the growth rules, lighting, Reef colors or `MAP` change.
- The common "spirals" setting F 0.014, k 0.045 dies out on a small ball, as do (0.010, 0.047) and (0.014, 0.041). The starting ball is 23 cells whatever the grid: at 13, Crescents died on phones. All 11 presets survived 12 seeds each on the phone grid.

## Simulation

- The step was checked against an independent CPU version in doubles (96³, 304 steps, crowding 0, two presets). A, B and phi were within 1.3e-3 everywhere and B typically within 3e-5; the difference is from packing cells into 16-bit fractions. Redo that if the step shader changes. It doesn't cover crowding.
- The same seed and chemistry give the same body, because growth's slowdown uses the radius measured on the GPU and lists are remade every 8th step of the clock, however many steps a frame runs. Keep anything that affects growth off the CPU's timing.
- "No cell can rise above its highest neighbor" is what keeps stray specks from growing beside the body: every preset came out as one connected piece at both grid sizes.
- Smoothing (`hold`) has to slow down with growth. When it didn't, hollows kept filling in and Maze was a faceted ball by 37,000 steps.
- Without crowding everything is a rough ball, whatever F and k are. Its reach scales with the grid, which is what makes big lobes that each carry fine pattern. With a fixed reach, a bigger grid just gave more, smaller bumps.
- DIFFUSION below ~0.4 makes patterns so fine that they line up with the grid.
- The body on screen keeps its own F and k while the map is being dragged. A sudden jump kills B on a grown body in ~80 steps.
- A step costs about 1.2 ms for a 210-cell-wide ball on an M4 MacBook Pro. Tried without a real gain: caching neighbors in workgroup memory, linear instead of block-ordered memory, bigger workgroups, direct dispatch, listing single cells instead of blocks (slower). Unrolling the neighbor loop helped 15%.
- 320³ also works but takes nearly twice as long to grow.

## Drawing

- Each frame is drawn at half the picture's width and height, aimed slightly differently every time, and `blendShader` rebuilds the full size over ~16 frames, following the body as it turns. A single frame looks soft and noisy, so anything that takes a picture has to draw a couple dozen first.
- Steps per frame follow `stats.ms`, how long the GPU takes over a frame. On an M4 MacBook Pro that holds 60 fps at 1440×900 in Chrome (speeds 1 and 4) and Safari (speed 1).
