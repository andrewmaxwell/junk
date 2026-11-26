// Draws a creature's brain as it thinks: senses on the left, hidden neurons in
// the middle, joint targets on the right. A line's color is its weight's sign
// (orange excites, blue inhibits), and its brightness is how much signal is
// flowing along it right now.

import {BRAIN} from './sim.js';

const GROUPS = [
  {name: 'joint angles', size: 8},
  {name: 'feet down', size: 4},
  {name: 'tilt', size: 3},
  {name: 'speed', size: 3},
  {name: 'spin', size: 3},
  {name: 'clock', size: 2},
  {name: 'constant', size: 1},
];

const OUTPUT_LABELS = [
  'FL hip',
  'FL knee',
  'FR hip',
  'FR knee',
  'BL hip',
  'BL knee',
  'BR hip',
  'BR knee',
];

// -1..1 → blue..white..orange
const activationColor = (a, alpha = 1) => {
  const t = Math.max(-1, Math.min(1, a));
  const [r, g, b] =
    t >= 0
      ? [255, 255 - 105 * t, 255 - 215 * t]
      : [255 + 195 * t, 255 + 85 * t, 255];
  return `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
};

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

  const {inputs, hidden, outputs, genome} = creature;
  const left = 92;
  const right = width - 56;
  const mid = (left + right) / 2;
  const top = 8;
  const bottom = height - 8;
  // Leave a small gap between input groups so they read as groups.
  const gaps = GROUPS.length - 1;
  const inputStep = (bottom - top) / (BRAIN.inputs - 1 + gaps * 0.6);
  const inputY = [];
  let y = top;
  for (const group of GROUPS) {
    group.y0 = y;
    for (let i = 0; i < group.size; i++) {
      inputY.push(y);
      y += inputStep;
    }
    group.y1 = y - inputStep;
    y += inputStep * 0.6;
  }
  const hiddenY = Array.from(
    {length: BRAIN.hidden},
    (_, h) => top + ((h + 0.5) * (bottom - top)) / BRAIN.hidden,
  );
  const outputY = Array.from(
    {length: BRAIN.outputs},
    (_, o) => top + ((o + 0.5) * (bottom - top)) / BRAIN.outputs,
  );

  // Connections, drawn faintly by weight and brightly by signal.
  ctx.lineWidth = 1;
  for (let h = 0; h < BRAIN.hidden; h++) {
    for (let i = 0; i < BRAIN.inputs; i++) {
      const w = genome[BRAIN.w1 + h * BRAIN.inputs + i];
      const signal = Math.min(1, Math.abs(w * inputs[i]) * 1.5);
      if (signal < 0.04) continue;
      ctx.strokeStyle =
        w > 0
          ? `rgba(240,140,40,${signal * 0.7})`
          : `rgba(50,120,230,${signal * 0.7})`;
      ctx.beginPath();
      ctx.moveTo(left, inputY[i]);
      ctx.lineTo(mid, hiddenY[h]);
      ctx.stroke();
    }
  }
  for (let o = 0; o < BRAIN.outputs; o++) {
    for (let h = 0; h < BRAIN.hidden; h++) {
      const w = genome[BRAIN.w2 + o * (BRAIN.hidden + 1) + h];
      const signal = Math.min(1, Math.abs(w * hidden[h]) * 1.5);
      if (signal < 0.04) continue;
      ctx.lineWidth = 0.5 + signal * 2;
      ctx.strokeStyle =
        w > 0
          ? `rgba(240,140,40,${signal * 0.8})`
          : `rgba(50,120,230,${signal * 0.8})`;
      ctx.beginPath();
      ctx.moveTo(mid, hiddenY[h]);
      ctx.lineTo(right, outputY[o]);
      ctx.stroke();
    }
  }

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
  inputY.forEach((y, i) =>
    node(left, y, Math.min(4.5, inputStep * 0.42), inputs[i]),
  );
  hiddenY.forEach((y, h) => node(mid, y, 6, hidden[h]));
  outputY.forEach((y, o) => node(right, y, 7, outputs[o]));

  layout = [
    ...inputY.map((y, i) => ({
      x: left,
      y,
      name: BRAIN.inputNames[i],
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
      name: BRAIN.outputNames[o],
      value: outputs[o],
    })),
  ];

  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#41525f';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (const group of GROUPS) {
    ctx.fillText(group.name, left - 9, (group.y0 + group.y1) / 2);
  }
  ctx.textAlign = 'left';
  outputY.forEach((y, o) => ctx.fillText(OUTPUT_LABELS[o], right + 11, y));
};
