# reactionDiffusion

- Diffusion is Pearson's in cell units: Da = 2e-5 / (2.5/256)² ≈ 0.2097, Db half that, dt = 1, isotropic 9-point Laplacian ((4·adjacent + diagonals − 20·center)/6). Karl Sims' popular 1.0 / 0.5 with weights 0.2 / 0.05 is the same stencil times 0.3, so his F and k also give the same pattern types, just ~1.2× larger.
- Checked against an independent CPU version in doubles (same equations, periodic edges): the GPU state matched to 6e-6 after 1500 steps of a growing maze (F 0.029, k 0.057). Redo that check if the flat step shader changes.
- Seed blobs use B = 1/2, not Pearson's 1/4. With 1/4, blobs smaller than ~8 cells die at high F (Worms died outright). Flat seeds are small and dense (26 cells apart) because big sparse ones left Mitosis and Worms 3–4% lit after 3 s.
- The common "spirals" setting F 0.014, k 0.045 dies out from these seeds, and on a small body so did (0.010, 0.047) and (0.014, 0.041) for 7 of 8 seeds. Crescents and Waves survived every seed tried in both views.
- `map.webp`, the card's map background, is a screenshot of map mode with UI hidden: 1200×900 window (4:3, like the card), speed 100, about 75 s (~450k steps), shrunk to 480×360. Re-bake it if the Lagoon colors, tone curve or map range (`MAP`) change. `bodies.webp` is made by `bakeBodies.js`.
- The 16×16 probe pass is read back twice a second to notice when B has died out. It's the only GPU→CPU readback.
- The state texture's z is a fading memory of B (trails) and w is the step when B last appeared (−1 when absent). Birth times need 32-bit floats, so on half-float GPUs the history coloring is turned off.
- Stirring is one semi-Lagrangian pass per frame, not per step: per step, bilinear resampling adds numerical diffusion comparable to Db. Once a frame it's a few percent of the real diffusion.
- The drift and stir fields are nested sines with whole-number periods across the screen, so they wrap with the torus, and `fkAt` in flat.js matches the shader for the card's plot.
- Tried and dropped: growth bands (cosine of birth time) to look like agate rings. In Coral and Mitosis they only came out as mottling, even at 3× strength.
- Map mode ignores drift and stir. `map.webp` was re-baked with the trails and newborn tint.

## Bodies (body.js)

- The body step was checked against an independent CPU version in doubles (64³, 400 steps, crowding 0): A, B and phi matched to 7e-7. Redo that if the step shader changes. It doesn't cover crowding or the slowdown near the edge of the grid.
- The same seed and chemistry give the same body, because growth's slowdown uses the radius measured on the GPU, not the value read back. Keep anything that affects growth off the CPU's timing.
- "No cell can rise above its highest neighbor" is what keeps stray specks from growing beside the body: every preset came out as one connected piece. Before it, faint phi outside the surface grew by itself wherever B was high.
- Smoothing (`hold`) has to slow down with growth. When it didn't, hollows kept filling in and Maze was a faceted ball by 37,000 steps.
- Without crowding everything is a rough ball, whatever F and k are. Crowding is what makes horns and lobes.
- DIFFUSION below ~0.4 makes patterns so fine that they line up with the grid.
- The body on screen keeps its own F and k while the map is being dragged. A sudden jump kills B on a grown body in ~80 steps.
- Tried and dropped: caching each block's neighbors in workgroup memory (no faster).
- Cost on an M4 MacBook Pro at 192³: about 0.7 ms a step for a full-size body, 1.4 ms to draw 800×800.

