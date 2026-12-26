# Particle Life

The README explains how it works. `node test.js` covers laws, breeding and the force math.

- **The pair force is written twice**, in `interact` (`sim.js`) and `pairForce` (`creature.js`), so change both. They matched to 1.5e-5 when checked particle by particle.
- **With the third law on, forces have to cancel exactly** (net force was about 1e-10 per particle, across seams too). That's why a pair near a seam uses the law at its midpoint. Using each particle's own position would break it.
- **Trails fade by the step, not the frame.** When they faded by the frame, running at 8 steps a frame smeared swimmers into long glowing worms that weren't there.
- **Links have to keep loading.** `oldDefaults` in `main.js` is what links from before there were quilts meant by leaving a setting out.
- WebGPU canvases in `rgba16float` take sRGB-encoded values, not linear ones (0.5 showed as 128 in headless Chrome), so `showFragment` encodes either way.
- **Eating, growing and splitting have to be emergent.** Andrew turned down a version where gray particles were food and bodies faded: no rule may name any of those.
- **Judge whether cells reproduce against an empty dish.** Clumps also form by themselves, so a full dish proves nothing unless the same dish without a cell stays empty. Counting splits by tracking bodies didn't work, even on the published rule.
- Particles in a world of cells turn around every step, so they're drawn at the middle of it. Drawn where they are, everything shakes.

## Tried and dropped

- **Particles that pass their laws on by contact.** `primordial` already evolves laws carried by matter, and long runs of a similar system (Sayama's Swarm Chemistry, arXiv 1804.03304) settled into a stable state.
- **Breeding without shared scores** raised the life score faster (10–16x in 8 generations), but most patches ended up looking alike.
- **Waiting for bigger creatures.** By eye, they're the same size after 6,000 steps as after about 600, so running longer before showing a world gains nothing.
- **Getting pushes and pulls to make things that reproduce.** About 5,500 worlds, with and without color changes, crowding limits, heat and sideways pushes. The best ones filled empty dishes about as fast as seeded ones. With the turning rule, 45 of the first 192 random color tables worked.
