// Makes one galaxy's stars off the main thread, so picking an encounter never
// freezes the page. Each galaxy has its own seed, so the result is the same
// however the work is split up.
import {makeStars, seed} from './galaxies.js';

onmessage = ({data: {id, galaxy, count, seed: s, firstCloud}}) => {
  seed(s);
  const pos = new Float32Array(count * 4);
  const vel = new Float32Array(count * 4);
  const colors = new Uint32Array(count);
  const clouds = makeStars(galaxy, count, pos, vel, colors, 0, firstCloud);
  postMessage({id, pos, vel, colors, clouds}, [
    pos.buffer,
    vel.buffer,
    colors.buffer,
    clouds.pos.buffer,
    clouds.vel.buffer,
  ]);
};
