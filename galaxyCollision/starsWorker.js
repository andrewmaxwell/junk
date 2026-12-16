// Makes one galaxy's particles off the main thread, so picking an encounter
// never freezes the page. Each galaxy has its own seed, so the result is the
// same however the work is split up.
import {makeParticles, seed} from './galaxies.js';

onmessage = ({data: {id, galaxy, stars, seed: s, start}}) => {
  seed(s);
  const made = makeParticles(galaxy, stars, start);
  postMessage({id, ...made}, [
    made.pos.buffer,
    made.vel.buffer,
    made.colors.buffer,
    made.mass.buffer,
    made.associations.buffer,
  ]);
};
