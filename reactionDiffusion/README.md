Reaction Diffusion - Two chemicals grow 3D bodies: coral, horned mazes, studded pollen and sponges. Turn them, carve them and watch them heal.

This is the Gray-Scott model. Chemical A is fed in everywhere at rate F. Where it meets B, two B's turn an A into a third B, and B is removed at rate F + k. Both chemicals spread out, B half as fast as A. Depending on F and k, the result is spots that keep dividing, labyrinths, worms, holes, or restless crescents and waves.

The page opens on a small ball with a few dabs of B on it. The chemistry runs only on its surface, and **wherever there's enough B, the surface grows outward**. Growing stretches the surface, which makes room for the pattern to divide, which decides where it grows next.

That growth is my addition, not part of Gray-Scott, and it isn't a model of any real animal. It's two rules:

- **Growth** is how fast the surface moves outward where there's B. It never shrinks back.
- **Crowding** makes tips grow faster than hollows, roughly the way the outermost polyps of a coral get the most food. At 0 every body stays a rough ball. Turned up, bumps become horns and lobes.

Growth slows to a stop as a body reaches the edge of its grid: 288 cells across, or 160 on phones. The pattern keeps running after that.

- Drag to turn it, scroll or pinch to zoom, click or tap to add B. Right-drag, shift-drag or **Drag to: Carve** cuts into it, and B creeping in from the edges of the cut heals it.
- **The map** shows the body that grows at each F (up) and k (right). Drag to a spot and let go to grow it. The gray ones are covered in B and the dark red ones lost all of it, so neither has a pattern. The dots are the named patterns.
- Space pauses. After 30 seconds with no input it tours the patterns and colors, and touching it takes back control.
- The link keeps the pattern (or F and k), growth, crowding, colors and the random seed. A body grows the same way every time from the same link, on the same size of grid, until you touch it.

It needs WebGPU. If the graphics card can't keep up, growth slows down before the picture does.

Diffusion rates, grid spacing and time step are Pearson's (Da = 2×10⁻⁵, Db = 10⁻⁵, 256 cells per 2.5 units, dt = 1), so F and k mean the same here as in his 1993 paper and Robert Munafo's Xmorphia catalog, except that both diffusion rates are 0.55 times his, which makes the same patterns 0.74 times the size, so more fits.

The light is worked out from the body itself: a warm lamp with soft shadows, a cool one behind, the glow of the room, and light bouncing from one part of the body to another in its own color. B is drawn standing up from the surface a little more than it really does, to make the pattern crisper.
