Reaction Diffusion - Two chemicals grow 3D bodies: coral, horned mazes, studded pollen and sponges. Turn them, carve them and watch them heal, or see the same chemistry flat.

This is the Gray-Scott model. Chemical A is fed in everywhere at rate F. Where it meets B, two B's turn an A into a third B, and B is removed at rate F + k. Both chemicals spread out, B half as fast as A. Depending on F and k, the result is spots that keep dividing, labyrinths, worms, holes, or restless crescents and waves.

## Bodies

The page opens on a small ball with a few dabs of B on it. The chemistry runs only on its surface, and **wherever there's enough B, the surface grows outward**. Growing stretches the surface, which makes room for the pattern to divide, which decides where it grows next.

That growth is my addition, not part of Gray-Scott, and it isn't a model of any real animal. It's two rules:

- **Growth** is how fast the surface moves outward where there's B. It never shrinks back.
- **Crowding** makes tips grow faster than hollows, roughly the way the outermost polyps of a coral get the most food. At 0 every body stays a rough ball. Turned up, bumps become horns and lobes.

Growth slows to a stop as a body reaches the edge of its grid (192 cells across, or 128 on phones). The pattern keeps running after that.

- Drag to turn it, scroll or pinch to zoom, click or tap to add B. Right-drag, shift-drag or **Drag to: Carve** cuts into it, and B creeping in from the edges of the cut heals it.
- **The map** shows the body that grows at each F (up) and k (right). Drag to a spot and let go to grow it. The gray ones are covered in B and the dark red ones lost all of it, so neither has a pattern. The dots are the named patterns.
- **See it flat** switches to the same F and k on a flat sheet.
- It needs WebGPU. Without that, the page shows the flat view.

## Flat

- **Pattern** glides F and k to a named spot and scatters fresh seeds over what's already on screen, so you can watch one pattern turn into the next.
- Each part of the screen sits at slightly different, slowly wandering F and k, so even patterns that would freeze keep reorganizing, and a slow swirling flow carries everything along. The card gives the range of F and k on screen. Neither is part of Gray-Scott: **No drift or stirring** turns both off.
- **The map** shows the pattern at each F and k, and dragging on it changes them live. The dashed line is k = √F/2 − F: to its left, A and B can settle into a smooth uniform blend; to its right, pure A is the only uniform state, and B survives only as patterns, if at all.
- **Map of every F, k** (or M) runs that whole map at once, the way Pearson's 1993 figure catalogued it. Tap a spot to use its F and k everywhere.
- Drag to paint B. Right-drag or shift-drag erases. Newborn B glows, and B that has just left a spot leaves a fading trail.
- If B dies out everywhere, it says so and scatters new seeds.

## Both

Space pauses. After 30 seconds with no input it tours the patterns and colors, and touching it takes back control.

The link keeps the pattern (or F and k), growth, crowding, colors and the random seed. A body grows the same way every time from the same link, on the same size of grid, until you touch it. The flat view starts from the same seeds, but how it unfolds also depends on the size and speed of the screen. Links from before there were bodies open the flat view.

Both views use Pearson's diffusion rates, grid spacing and time step (Da = 2×10⁻⁵, Db = 10⁻⁵, 256 cells per 2.5 units, dt = 1), so F and k mean the same here as in his paper and Robert Munafo's Xmorphia catalog. On bodies both diffusion rates are 0.55 times that, which makes the same patterns 0.74 times the size, so more fits.
