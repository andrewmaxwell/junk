# Particle Life

The README explains how it works. `node test.js` covers laws, breeding and the force math.

- **The pair force is written twice**, in `interact` (`sim.js`) and `pairForce` (`creature.js`), so change both. They matched to 1.5e-5 when checked particle by particle.
- **With the third law on, forces have to cancel exactly** (net force was about 1e-10 per particle, across seams too). That's why a pair near a seam uses the law at its midpoint. Using each particle's own position would break it.
- **Trails fade by the step, not the frame.** When they faded by the frame, running at 8 steps a frame smeared swimmers into long glowing worms that weren't there.
- **Links have to keep loading.** `oldDefaults` in `main.js` is what links from before there were quilts meant by leaving a setting out.
- WebGPU canvases in `rgba16float` take sRGB-encoded values, not linear ones (0.5 showed as 128 in headless Chrome), so `showFragment` encodes either way.

## Tried and dropped

- **Particles that pass their laws on by contact.** `primordial` already evolves laws carried by matter, and long runs of a similar system (Sayama's Swarm Chemistry, arXiv 1804.03304) settled into a stable state.
- **Breeding without shared scores** raised the life score faster (10–16x in 8 generations), but most patches ended up looking alike.
- **Waiting for bigger creatures.** By eye, they're the same size after 6,000 steps as after about 600, so running longer before showing a world gains nothing.
