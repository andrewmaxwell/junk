Particle Life - A quilt of 16 little universes, each with its own laws for which colors chase which, full of creatures nobody designed. Tap one to spread its laws, switch on Newton's third law and watch them all run down, or drop a cell in a dish and watch it eat, grow and split, though no rule tells it to. 200,000 particles on WebGPU.

Every pair of particles closer than `core` (a fraction of the interaction radius) pushes apart, whatever their colors, and the push grows the closer they get (like 1/distance, capped). Past the core, out to the pair's reach, each color is pulled toward or pushed away from each other color by its own attraction (-1 to 1), strongest halfway out and fading to zero at both ends. Reaches run from `minReach` to 1 times the radius, so red might feel blue from far away but only notice other reds up close, which makes layered things like cells with insides. That table of attractions and reaches is a law.

The core is what keeps blobs from collapsing. With a push that stays bounded, a blob of thousands of particles pulling inward always wins, and they pile into a single point; with one that grows as they get closer, packing them tighter always costs more than the pull can pay. `repulsion` and `force` (under world › physics) are tuned together: weaker repulsion lets dense blobs come back, and too much of either, or too high a `density`, makes the steps overshoot and the whole world boil. If it boils, lower `force` or `density`.

## Why they swim

Laws aren't symmetric: red can chase blue while blue runs from red. So a creature's inner pushes don't cancel out, and what's left over moves it. Real matter can't do that by itself, because every action has an equal and opposite reaction (Newton's third law). Things that burn energy in a fluid can act as if they did: [oil droplets](https://www.nature.com/articles/s41557-020-00575-0) in soapy water chase each other the same way.

The **Newton's third law** switch replaces each pair's two attractions and reaches with their averages, so both feel the same. Nothing can swim from then on, but big creatures fizz in place for a while before they settle into still, atom-like crystals. The average speed fell by 90% within 10 seconds in one opening quilt (`reef`), while the liveliest one (`garden`) took about a minute. They come back to life when the law is switched off. [Field Life](https://arxiv.org/abs/2611.32844) found the same with a version of particle life made of fields.

Tap a creature up close to follow it and see its forces. Each colored arrow is the total push on that color from the rest of the creature, and the white one is all of them added up. It leaves out pushes from things outside the creature, but it still points within 45° of where the creature is going for about nine in ten of them, over four worlds. With the third law on it's zero.

## The quilt

The world is a square that wraps around at its edges, so creatures can keep swimming. It's divided into 4x4 patches, each with its own law, with no walls between them. A pair follows the law at the point halfway between them, so both feel the same one, and laws blend over a seam two radii wide.

Tap a patch when zoomed out and its law spreads to the others with changes: small ones next to it, bigger ones further away. The back button undoes that. **Fill with one** gives every patch the law in the middle of the screen, and **Make a quilt** surrounds a law with 15 variations.

Left alone, the quilt breeds itself (`breeds by itself`). Every 150 steps, the dullest patch that's had its law for at least 900 steps gets a changed copy of one of the four fittest, or one time in seven, a random law. It stops for a while after a tap, and patches on screen are left alone when zoomed in. How lively a patch is comes from the GPU, cell by cell (cells are one radius wide):

- `speed`: the particles' average speed, as a fraction of the radius per step.
- `together`: how much of that is whole cells moving together (Σ over cells of |Σ velocity| ÷ Σ |velocity|). Particles jiggling in place cancel out, and a swimming clump doesn't.
- `clumping`: Σ count² ÷ particles, divided by what particles scattered at random would give (cell mean + 1).

The score is `speed × together × min(clumping, 6)`. It was calibrated by eye against about 130 random worlds: the dullest froth scores under 0.005, and worlds full of swimmers score over 0.015. It favors speed, so it isn't the same as beauty. Patches with similar laws share their score, or else one good law's descendants take over. Over 9,000 steps (two and a half minutes), the average scores of two random quilts went from 0.012 to 0.045 and from 0.018 to 0.035, while their patches' laws stayed 0.56 and 0.63 apart on average (unrelated ones are 0.67 apart). One that wasn't bred stayed where it was.

**New laws** tries 48 laws, 16 at a time, and keeps the 16 liveliest, marking down look-alikes. The first 16 are random, and after that half are changed copies of the best so far. The opening quilts in the `preset` menu were bred this way and picked by eye. The other presets are single laws.

There are 200,000 particles, or 100,000 on phones and tablets. The world's size comes from the particle count and `density` (particles per radius × radius square), not from the window. Density 12 is the default. At 6 most worlds were a thin gas with few creatures, and at around 30 most were a fine froth.

## Cells

**Cells** (top left) is another kind of world, with a different rule. Nothing pushes or pulls. Every particle always moves at the same speed, and each step it turns around, then turns a little more for each neighbor, left or right depending on which side has more of them. That's the [primordial particle system](https://pmc.ncbi.nlm.nih.gov/articles/PMC5346932/) of Schmickl, Stefanec and Crailsheim (2016), where every neighbor adds 17°. A clump of about 35 particles closes into a ring that takes in loose particles, stretches, and pinches in two. The rule doesn't mention food, bodies or splitting. The `original` preset is their rule, in one color.

Here a law sets the turn for each pair of colors: 17° × (1 + attraction), for neighbors within the pair's reach. So the same table that makes swimmers makes cells that are picky about which colors they take in, and some that keep one color in their skin and another in the middle. In the law grid, green turns more and red turns less.

Tap to start a cell. That only squeezes the loose particles there together, and what they do next is up to them. **Empty dish** starts over with no cells. **New laws** tries 48 laws and keeps the 16 that clumped the most after getting one cell, compared with before. Those quilts don't breed by themselves, and tapping a patch doesn't spread its law, but **Make a quilt** and **Fill with one** still do.

Particles never appear or vanish, so a colony grows until it has used up the loose ones it can use. One dish was still full of cells after 150,000 steps, about 10 minutes at `speed` 4. `density` is a trade-off: in a test of 100 laws, cells multiplied about twice as fast at 2.1 as at 1.8, but at 2.1 two thirds of the dishes that were given no cell started some by themselves, and at 1.8 one in eight. Dishes on this page start out evenly spread, which makes that rarer.

The laws in the `dish` and `colonies` presets were bred, then checked at one of those densities in three pairs of dishes each. The dish that was given one cell always ended up with at least two, and the one without stayed empty.

## Using it

Drag to stir. Scroll or pinch to zoom. Drag with two fingers, the right button or shift held to pan. Double-click to see the whole world. The **More** panel has the rest:

- `tool`: `stir`, `pull` or `push` particles, `paint` them another color, or `pan`.
- The grid of laws in the middle of the screen: each row is a color, each column is the color it reacts to, green pulls and red pushes, and the size of the square is how far it reaches. Click or tap a square to make it pull more. Right-click, shift-click or long-press to make it push more. Scroll over it to change its reach. Click a color along the top to paint with it.
- `world` and `look`. Settings that only matter to swimmers are hidden for cells. Changing the particle count or density scatters the particles again, changing the number of colors finds new laws, and the rest change the world live.

The link in the address bar holds the laws, the settings, where the particles started, and the view. It starts the world over from the beginning, so the same kinds of creatures grow, but not exactly the same ones (and cells you started by tapping aren't in it): the GPU adds up forces in a different order each time, and the tiny differences grow. Links from before there were quilts still work.

## The picture

Particles are soft dots stretched back along their velocity (`streaks`), added up in linear light. Loose particles are dim and crowded ones bright, so creatures stand out from the dust. `trails` fade by the step rather than by the frame, so running faster doesn't smear them, and they stay put in the world while the camera moves. Bright bodies get a glow, which is weaker from far away. Cells are filled in with a wide, faint disk around each crowded particle. Tone mapping keeps the hue, so dense bodies glow in their own color, and on an HDR screen the brightest go past white.

Time runs at 60 steps a second times `speed` whatever the screen's refresh rate, and particles are drawn partway between steps, so slow motion is smooth. If the GPU can't keep up, time slows down.

## Code

- `sim.js` runs it on the GPU. Each step, particles are counted into grid cells one radius wide (atomic adds), a prefix sum turns the counts into where each cell starts, particles are copied into their cell's run, and then each one reads its 3x3 block of cells, adds up the forces, and moves (`interact`), or turns and moves in a world of cells (`steer`). `measure` computes the stats above, and `catchNear` hands over the particles around a creature.
- `laws.js` has what a law is: random ones, changed ones, and packing 16 into a link.
- `breed.js` decides which patch gets which law next.
- `creature.js` finds the creature around a point and adds up its inner forces, with the same force as `sim.js`. `forces.js` draws them and puts them into words.
- `render.js` draws the streaks, the trails, the glow, and the tone mapping. `palette.js` has the colors.
- `input.js` handles the camera (zoom, pinch, pan, glide, follow), the pointer tools, and taps.
- `matrix.js` is the grid that shows and edits a law.
- `main.js` has the settings, the main loop, the bar and panel, and the URL hash.
- `presets.js` has the hand-picked worlds as URL hashes.

`node test.js` tests the parts that don't need a GPU.
