// Draws a creature's brain as it thinks: senses on the left, hidden neurons in
// the middle, joint targets on the right. A line's color is its weight's sign
// (orange excites, blue inhibits), and its brightness is how much signal is
// flowing along it right now. Arcs beside the hidden neurons are memory: what
// each neuron hears from the others' activity a step ago.

import {HIDDEN} from './genome.js';

const BODY_SENSES = [
  {group: 'tilt', names: ['down (forward)', 'down (up)', 'down (sideways)']},
  {group: 'speed', names: ['speed forward', 'speed up', 'speed sideways']},
  {group: 'spin', names: ['roll', 'yaw', 'pitch']},
  {
    group: 'ball',
    names: ['ball ahead', 'ball above', 'ball sideways', 'ball distance'],
  },
  {group: 'clock', names: ['clock sin', 'clock cos']},
  {group: 'constant', names: ['constant']},
];

// -1..1 → blue..white..orange
const activationColor = (a) => {
  const t = Math.max(-1, Math.min(1, a));
  const [r, g, b] =
    t >= 0
      ? [255, 255 - 105 * t, 255 - 215 * t]
      : [255 + 195 * t, 255 + 85 * t, 255];
  return `rgb(${r | 0},${g | 0},${b | 0})`;
};
const signalColor = (w, alpha) =>
  w > 0 ? `rgba(240,140,40,${alpha})` : `rgba(50,120,230,${alpha})`;

let layout = [];

// The neuron nearest a point on the canvas, for a tooltip.
export const neuronAt = (x, y) => {
  let best;
  let bestDistance = 14;
  for (const n of layout) {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < bestDistance) [best, bestDistance] = [n, d];
  }
  return best;
};

export const drawBrain = (canvas, creature) => {
  const dpr = devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
    canvas.width = width * dpr;
    canvas.height = height * dpr;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const {inputs, hidden, previous, outputs, weightsIn, memory, numInputs} =
    creature;
  const {joints, sensors} = creature;
  const groups = [
    {name: 'joint angles', names: joints.map((j) => `${j.name} angle`)},
    {
      name: 'touch',
      names: sensors.map((s) => `${s.part.name} touching the ground`),
    },
    ...BODY_SENSES.map((g) => ({name: g.group, names: g.names})),
  ];

  const left = 92;
  const right = width - 64;
  const mid = (left + right) / 2;
  const top = 8;
  const bottom = height - 8;
  // Leave a small gap between input groups so they read as groups.
  const gap = 0.6;
  const step = (bottom - top) / (numInputs - 1 + (groups.length - 1) * gap);
  const inputY = [];
  const inputNames = [];
  let y = top;
  for (const group of groups) {
    group.y0 = y;
    for (const name of group.names) {
      inputY.push(y);
      inputNames.push(name);
      y += step;
    }
    group.y1 = y - step;
    y += step * gap;
  }
  const spread = (n) =>
    Array.from({length: n}, (_, k) => top + ((k + 0.5) * (bottom - top)) / n);
  const hiddenY = spread(HIDDEN);
  const outputY = spread(joints.length);

  // Senses to hidden neurons.
  ctx.lineWidth = 1;
  for (let h = 0; h < HIDDEN; h++) {
    for (let i = 0; i < numInputs; i++) {
      const w = weightsIn[h * numInputs + i];
      const signal = Math.min(1, Math.abs(w * inputs[i]) * 1.5);
      if (signal < 0.04) continue;
      ctx.strokeStyle = signalColor(w, signal * 0.7);
      ctx.beginPath();
      ctx.moveTo(left, inputY[i]);
      ctx.lineTo(mid, hiddenY[h]);
      ctx.stroke();
    }
  }
  // Memory: arcs bulging to the left of the hidden column.
  for (let h = 0; h < HIDDEN; h++) {
    for (let k = 0; k < HIDDEN; k++) {
      const w = memory[h * HIDDEN + k];
      const signal = Math.min(1, Math.abs(w * previous[k]) * 2);
      if (signal < 0.1 || h === k) continue;
      ctx.strokeStyle = signalColor(w, signal * 0.6);
      ctx.beginPath();
      ctx.moveTo(mid, hiddenY[k]);
      const bulge = 12 + Math.abs(hiddenY[h] - hiddenY[k]) * 0.35;
      ctx.quadraticCurveTo(
        mid - bulge,
        (hiddenY[h] + hiddenY[k]) / 2,
        mid,
        hiddenY[h],
      );
      ctx.stroke();
    }
  }
  // Hidden neurons to joint targets.
  joints.forEach((j, o) => {
    for (let h = 0; h < HIDDEN; h++) {
      const w = j.wiring.out[h];
      const signal = Math.min(1, Math.abs(w * hidden[h]) * 1.5);
      if (signal < 0.04) continue;
      ctx.lineWidth = 0.5 + signal * 2;
      ctx.strokeStyle = signalColor(w, signal * 0.8);
      ctx.beginPath();
      ctx.moveTo(mid, hiddenY[h]);
      ctx.lineTo(right, outputY[o]);
      ctx.stroke();
    }
  });

  // Neurons, filled by how active they are.
  const node = (x, y, r, a) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = activationColor(a);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(30,45,60,0.45)';
    ctx.stroke();
  };
  const inputRadius = Math.min(4.5, step * 0.42);
  const outputRadius = Math.min(7, ((bottom - top) / joints.length) * 0.4);
  inputY.forEach((y, i) => node(left, y, inputRadius, inputs[i]));
  hiddenY.forEach((y, h) => node(mid, y, 6, hidden[h]));
  outputY.forEach((y, o) => node(right, y, outputRadius, outputs[o]));

  layout = [
    ...inputY.map((y, i) => ({
      x: left,
      y,
      name: inputNames[i],
      value: inputs[i],
    })),
    ...hiddenY.map((y, h) => ({
      x: mid,
      y,
      name: `hidden neuron ${h + 1}`,
      value: hidden[h],
    })),
    ...outputY.map((y, o) => ({
      x: right,
      y,
      name: `${joints[o].name} target`,
      value: outputs[o],
    })),
  ];

  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#41525f';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (const group of groups) {
    if (group.names.length) {
      ctx.fillText(group.name, left - 9, (group.y0 + group.y1) / 2);
    }
  }
  // Label every joint when they fit, or else every few.
  ctx.textAlign = 'left';
  const every = Math.ceil(12 / ((bottom - top) / joints.length));
  outputY.forEach((y, o) => {
    if (o % every === 0) ctx.fillText(joints[o].name, right + 11, y);
  });
};
