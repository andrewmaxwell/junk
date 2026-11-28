Creatures - 2026 - Strange creatures evolve their bodies and tiny brains from scratch and learn to crawl, roll, slither or walk

Every visit starts from random bodies and brains: piles of boxes, balls, capsules and cylinders hinged together any which way, mostly flopping and toppling. Within a few minutes each island finds its own way to get somewhere, and since each starts from a different random body, they get there differently: inchworms, lurching ball clusters, tumbling stick bundles. The grey runner is a veteran, evolved for 150 generations ahead of time, so you can see where they're headed.

Tap a creature (or its row) to follow it and watch its brain think. Drag a creature to shove it and see whether its gait recovers. Drag empty space to look around; scroll or pinch to zoom. **Share** in the brain panel makes a link that brings that exact creature back in the grey lane, for anyone. Progress is saved in your browser, so a reload carries on where it left off; **Start over** clears it.

## How it works

A creature's genes are a tree of parts (`genome.js`). Each part is a box, capsule, ball or cylinder with its own length, width and depth, from 2 to 70 cm, spread evenly on a log scale as sizes are in nature. It grows out of some spot on its parent's surface, pointing away from the parent's center and then turned a little, and swings on a hinge whose axis can point any way, within limits that also evolve. Or it's fused solid to its parent. A part can repeat up to 5 times, each copy growing from the tip of the last and turned the same way again, so chains curl into spines, tails and tentacles, and copies can taper. It can be mirrored, which copies it and everything below it to the other side of its parent. Any part can have up to 4 children, and a creature has at most 20 parts in all and fits in a 2 m box. Mutations nudge any number, and now and then add, remove, copy or reshape a part, change its repeats, or switch its mirror or fusing on or off. Children whose bodies can't be built (parts overlapping, too big, or a joint between parts that weigh more than 10 times as much as each other) are bred again.

Parts weigh what their size says at 1000 kg/m³, about what animals weigh. Each joint has a muscle as strong as muscle as thick as the joint could be: 300 kPa, about vertebrate muscle's peak, across its cross-section, so a joint 4 cm thick manages about 60 N·m. A muscle is a damped spring toward the angle the brain picks, too soft to swing what it moves faster than 5 times a second. Parts collide with each other and with the ground, except the two parts at each joint.

Its brain has 16 hidden neurons. Every step it senses each joint's angle, whether each part touches the ground, which way is down for its first part (the root), how fast it's moving and spinning, and a clock, and picks a target angle for each joint. The hidden neurons also hear what they were all doing a step earlier, which gives the brain a short memory. Every copy of every part carries its own wiring to and from the hidden neurons, so mirrored limbs can learn to move out of step, and when a part is copied the copy starts out moving like the original.

In the brain view, a line's color is its weight's sign (orange excites, blue inhibits) and its brightness is how much signal is flowing along it at that moment. Arcs beside the hidden neurons are memory. A neuron's fill is its current activity. Point at or tap a neuron to read its name and value.

Evolution runs in Web Workers, one island per worker (up to 8, or 4 on phones), without drawing anything. On an M4 Mac, 8 islands simulate about 1,700–2,400 creature-seconds per second (the page's "× real time"). A generation needs only 420 creature-seconds of its 48 × 15, so each island tries a generation every couple of seconds: every new creature gets 5 seconds, and only the 20 best so far finish the run. The others were almost sure to miss out on being parents anyway, and in test runs this got as far per generation as scoring everyone fully, 1.7× faster. The 4 best from the last generation aren't run again, since they'd score exactly the same. Each island starts from its own random body plan and keeps its own population of 48: the best 4 survive unchanged, and the rest are mutated children of the top 12. Islands never trade creatures, so each keeps its own kind of body instead of all copying one winner. The page shows each island's latest champion in its own lane, in real time, beside the grey guest.

A creature's score is how far its center of mass moves forward in 15 seconds, however it gets there: walking, rolling, inching, flopping. Falling over forward counts too, which is why creatures fit in a 2 m box, and so does rolling: parts are perfectly rigid, so once something round gets going it rolls without the losses a real one would have. What doesn't count is breaking the physics. A physics engine can be fooled, and evolution is very good at finding out how, so a guard watches every run: if any part goes faster than 20 m/s, a joint's two halves come more than 5 cm apart, or a joint bends a third of a radian past its limits, the creature scores nothing. With these settings a random body with a silent brain trips it 10–15% of the time, mostly long chains of light parts that Rapier can't hold together; evolution drops those. And a silent creature can't gain energy beyond the nudge Rapier's contacts give anything landing on the ground (about 0.3 J/kg, as if lifted 3 cm), which `test.js` checks across 120 random bodies.

The ground never changes. It's flat for the first 3 meters, then rolling hills start, then shorter and choppier bumps join in at 6 and 10 meters, so the farther a creature gets, the rougher and less predictable the going: the tallest bumps are about 1cm at 5 m, 6cm at 10 m, 15cm at 15 m and 33cm at 25 m. Lines mark every 5 meters. Every try is exactly repeatable on the same ground, so a champion keeps its score.

The chart shows each island's best score over time.

The live race is an exact replay. Each runner gets a physics world of its own, built just like the one it was scored in, so unless you shove it, it ends the race with exactly the score it was picked for: a row reading "3.1 / 9.4 m" has moved 3.1 m so far and will finish on 9.4 m. To draw them side by side anyway, the ground repeats exactly every 1.6 meters sideways, and each runner is drawn a whole number of those apart, so the ground you see under a creature is the ground it's really on, even when it wanders into another lane. Runners don't touch each other. A creature you shove is marked as shoved, since its score is no longer its own.

Shared links carry the creature's genes exactly, as deflated JSON in the part of the URL after the `#`, which never reaches a server. They're about 10,000 characters. Rounded genes wouldn't do: a gait is chaotic enough that a creature a millionth off can fall where the original walked. A shared creature or veteran is scored again in your browser, since another browser's math could in principle send it down a different path.

Physics is Rapier (the SIMD WASM build) and rendering is three.js, both from jsdelivr.

## Files

- `genome.js`: the genes, mutations, labels like "9 parts, 6 joints", and the encoding for share links.
- `body.js`: turns genes into parts with sizes, poses, joints and muscles, and says why a body can't be built.
- `sim.js`: terrain, building a body in the physics engine, senses, brain, the physics guard and scoring. Shared by the workers and the page.
- `evolve.js`: the genetic algorithm, with early stopping.
- `worker.js`: one island.
- `main.js`: starts the islands, runs the live race, the course, grabbing, sharing and the camera.
- `brainView.js`, `chart.js`: the brain view and the progress chart.
- `veterans.js`: the champions evolved ahead of time for the grey lane.
- `train.js`: evolves one island headless, run with `node creatures/train.js <seed> <generations>`.
- `test.js`: physics, replay and evolution checks, run with `node creatures/test.js`.
