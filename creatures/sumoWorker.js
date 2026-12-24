// One sumo stable, evolving for as long as the page is open.

import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-simd-compat@0.21.0/dist/rapier.mjs';
import {runStable} from './sumoEvolve.js';

// Listen before RAPIER finishes loading so no message is missed.
const waiting = [];
onmessage = ({data}) => waiting.push(data);
await RAPIER.init();
const hear = runStable(RAPIER, waiting.shift(), postMessage);
waiting.forEach(hear);
onmessage = ({data}) => hear(data);
