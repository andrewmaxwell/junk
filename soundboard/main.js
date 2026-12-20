import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {parseScene} from './scn.js';
import {eqDb, lowCutDb} from './eq.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = document.querySelector('svg');
const world = svg.querySelector('#world');
const tip = document.querySelector('#tip');

const el = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent?.append(e);
  return e;
};
const text = (parent, x, y, str, cls) => {
  const t = el('text', {x, y, class: cls}, parent);
  t.textContent = str;
  return t;
};

// ---- formatting ----

const db = (v) =>
  v === -Infinity
    ? '−∞'
    : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
const hz = (f) =>
  f >= 1000
    ? `${+(f / 1000).toFixed(f >= 10000 ? 1 : 2)}k`
    : `${Math.round(f)}`;
const pan = (p) => (p === 0 ? 'C' : p < 0 ? `L${-p}` : `R${p}`);
const ms = (v) => `${+v.toFixed(2)}`;

// X32 fader law: dB → travel 0..1
const faderPos = (d) =>
  d >= -10
    ? (d + 30) / 40
    : d >= -30
      ? (d + 50) / 80
      : d >= -60
        ? (d + 70) / 160
        : d >= -90
          ? (d + 90) / 480
          : 0;

const COLORS = {
  OFF: '#5a636e',
  RD: '#e5484d',
  GN: '#46a758',
  YE: '#f5d90a',
  BL: '#3e63dd',
  MG: '#d6409f',
  CY: '#05a2c2',
  WH: '#e8e8e8',
};
const colorOf = (c) => COLORS[c.replace(/i$/, '')] ?? COLORS.OFF;

// ---- layout ----

// Strip columns, left to right. A column only appears if some strip on the
// page uses it (see layout()).
const COL_WIDTHS = {
  name: 150,
  preamp: 104,
  gate: 140,
  insPre: 56,
  dynPre: 150,
  eq: 160,
  dynPost: 150,
  insPost: 56,
  fader: 130,
};
const HEADERS = {
  name: 'Strip',
  preamp: 'Preamp',
  gate: 'Gate',
  insPre: 'Insert',
  dynPre: 'Comp (pre EQ)',
  eq: 'Low cut + EQ',
  dynPost: 'Comp',
  insPost: 'Insert',
  fader: 'Mute · fader',
};
const GAP = 14;
const BH = 54; // block height
const PITCH = 64; // row spacing
const CW = 64; // send grid column width
const MUTE_W = 30; // the mute part at the left of the fader block

const TAP_STYLE = {
  'IN/LC': {color: '#b48cf0', label: 'after low cut'},
  '<-EQ': {color: '#5b9cf0', label: 'before EQ'},
  'EQ->': {color: '#3cc8c8', label: 'after EQ'},
  PRE: {color: '#f0a050', label: 'pre fader'},
  POST: {color: '#7ed37e', label: 'post fader'},
  GRP: {color: '#e070c0', label: 'subgroup'},
};
const TAP_ORDER = Object.keys(TAP_STYLE);

let col = {};
let STRIP_END = 0;
let GRID_X = 0;
let TAPS = {};

const layout = (strips) => {
  const dynPre = (s) => s.dyn?.on && s.dyn.pos === 'PRE';
  const need = {
    name: true,
    preamp: strips.some((s) => s.kind !== 'bus' && s.kind !== 'main'),
    gate: strips.some((s) => s.gate?.on),
    insPre: strips.some((s) => s.insert?.on && s.insert.pos === 'PRE'),
    dynPre: strips.some(dynPre),
    eq: true,
    dynPost: strips.some((s) => s.dyn && !dynPre(s)),
    insPost: strips.some((s) => s.insert?.on && s.insert.pos !== 'PRE'),
    fader: true,
  };
  col = {};
  let x = 0;
  for (const [name, w] of Object.entries(COL_WIDTHS)) {
    if (!need[name]) continue;
    col[name] = {x, w};
    x += w + GAP;
  }
  STRIP_END = x - GAP;
  GRID_X = STRIP_END + 40;

  // Where along a strip each send tap takes its signal. The low cut is drawn
  // on the EQ graph, but on the X32 it's part of the input stage, so IN/LC
  // comes right after the preamp. Mute comes before the pre-fader tap: a muted
  // channel's monitor sends go silent too.
  const after = (c) => col[c].x + col[c].w + GAP / 2;
  const at = {
    'IN/LC': after(col.preamp ? 'preamp' : 'name'),
    '<-EQ': col.eq.x - GAP / 2,
    'EQ->': after('eq'),
    PRE: col.fader.x + MUTE_W,
    POST: STRIP_END + GAP / 2,
    GRP: STRIP_END + GAP / 2,
  };
  TAPS = Object.fromEntries(
    TAP_ORDER.map((t) => [t, {...TAP_STYLE[t], x: at[t]}]),
  );
};

const rawFor = new WeakMap(); // hoverable element → {title, raw lines}

// A processing block. A stage that's switched off shrinks to a slim dashed
// label on the wire, with no settings.
const block = (
  row,
  c,
  {cls = '', title, lines = [], raw = [], off, h = BH},
) => {
  const {x, w} = col[c];
  const g = el(
    'g',
    {class: `block ${cls} ${off ? 'off' : ''}`, transform: `translate(${x},0)`},
    row,
  );
  if (off) {
    el('rect', {x: 10, y: BH / 2 - 9, width: w - 20, height: 18, rx: 9}, g);
    text(g, w / 2, BH / 2 + 4, title, 'title centered');
  } else {
    el('rect', {width: w, height: h, rx: 5}, g);
    text(g, 8, 15, title, 'title');
    lines.forEach((l, i) => text(g, 8, 28 + i * 11, l, 'detail'));
  }
  rawFor.set(g, {title, raw});
  return g;
};

// The strip's tone: the EQ curve with the preamp low cut folded in. The low
// cut's share is shaded so it's clear which part it does.
const eqCurve = (g, w, bands, lc) => {
  const x0 = 8;
  const x1 = w - 8;
  const y0 = 20;
  const y1 = BH - 5;
  const mid = (y0 + y1) / 2;
  const range = 15; // dB at the top/bottom edge
  const lo = Math.log10(20);
  const hi = Math.log10(20000);
  const fx = (f) => x0 + ((Math.log10(f) - lo) / (hi - lo)) * (x1 - x0);
  const fy = (d) =>
    mid - (Math.max(-range, Math.min(range, d)) / range) * (y1 - y0) * 0.5;
  const lcDb = (f) => (lc ? lowCutDb(lc.freq, lc.slope, f) : 0);
  el('line', {x1: x0, x2: x1, y1: mid, y2: mid, class: 'zero'}, g);
  for (const f of [100, 1000, 10000]) {
    el('line', {x1: fx(f), x2: fx(f), y1: y0, y2: y1, class: 'grid'}, g);
  }
  const freqs = Array.from(
    {length: 81},
    (_, i) => 10 ** (lo + ((hi - lo) * i) / 80),
  );
  if (lc) {
    let d = `M${x0},${mid}`;
    for (const f of freqs)
      d += `L${fx(f).toFixed(1)},${fy(lcDb(f)).toFixed(1)}`;
    el('path', {d: `${d}L${x1},${mid}Z`, class: 'lcfill'}, g);
  }
  let d = '';
  freqs.forEach((f, i) => {
    d += `${i ? 'L' : 'M'}${fx(f).toFixed(1)},${fy(eqDb(bands, f) + lcDb(f)).toFixed(1)}`;
  });
  el('path', {d, class: 'curve'}, g);
  for (const b of bands) {
    if (b.type === 'LCut' || b.type === 'HCut' || b.gain !== 0) {
      el(
        'circle',
        {cx: fx(b.freq), cy: fy(eqDb(bands, b.freq) + lcDb(b.freq)), r: 2},
        g,
      );
    }
  }
};

const isUnused = (s) =>
  s.kind === 'bus' || s.kind === 'mtx'
    ? !s.name.trim()
    : !s.name.trim() || /do not use/i.test(s.name);

const keyOf = (s) => `${s.kind}${s.n}`;

// ---- FX units ----

const FX_NAMES = {
  PLAT: 'Plate',
  HALL: 'Hall',
  VREV: 'Vintage',
  ROOM: 'Room',
  AMBI: 'Ambience',
  CHAM: 'Chamber',
  DLY: 'Delay',
  GEQ2: 'Dual GEQ',
  WAVD: 'Wave designer',
  ENH2: 'Enhancer',
};

// The parameters worth seeing at a glance. For PLAT, HALL and VREV fields 6–8
// are output level, low cut and high cut (see soundboard/CLAUDE.md).
const fxLines = (f) => {
  const p = f.par;
  const name = FX_NAMES[f.type] ?? f.type;
  if (['PLAT', 'HALL', 'VREV', 'ROOM', 'AMBI', 'CHAM'].includes(f.type)) {
    return [
      name,
      `pre ${p[0]} ms`,
      `decay ${p[1]} s`,
      `LC ${p[6]} HC ${p[7]}`,
      `out ${p[5]} dB`,
    ];
  }
  if (f.type === 'DLY') {
    return [
      name,
      `${p[1]} ms · ${p[0]}%`,
      `offset ${p[5]} ms`,
      `fb ${p[9]}/${p[10]}%`,
      `LC ${p[6]} HC ${p[7]}`,
    ];
  }
  return [name];
};

// ---- outputs ----

// What's plugged into each output, where known. Keyed by the output's label
// (e.g. 'Out 6', 'P16 3', 'USB 1'). Shown on the output chips.
const DESTINATIONS = {};

const OUT_X0 = 40; // gap between the grid and the outputs panel
const OUT_W = 330;

// Merge runs like Aux out 1, 2, 3 into one chip "Aux out 1–3"
const groupOutputs = (list) => {
  const idOf = (o) =>
    o.kind === 'aes' || o.kind === 'rec'
      ? [o.label.slice(0, -2), o.label.slice(-1)]
      : o.kind === 'fx'
        ? [o.label.replace(/\S+$/, (t) => FX_NAMES[t] ?? t), null]
        : [o.label.replace(/ \d+$/, ''), o.n];
  const groups = [];
  for (const o of list) {
    const [prefix, id] = idOf(o);
    const last = groups.at(-1);
    if (
      last &&
      id !== null &&
      last.prefix === prefix &&
      last.tap === o.tap &&
      (typeof id === 'string' || id === last.ids.at(-1) + 1)
    ) {
      last.ids.push(id);
      last.items.push(o);
    } else {
      groups.push({prefix, tap: o.tap, ids: [id], items: [o]});
    }
  }
  for (const g of groups) {
    const {prefix, ids} = g;
    g.label =
      ids[0] === null
        ? prefix
        : ids.length === 1
          ? `${prefix} ${ids[0]}`
          : typeof ids[0] === 'string'
            ? `${prefix} ${ids.join('/')}`
            : `${prefix} ${ids[0]}–${ids.at(-1)}`;
    const dest = DESTINATIONS[g.items[0].label];
    if (dest) g.label += ` → ${dest}`;
  }
  return groups;
};

// ---- dynamics graphics ----

const GRAPH = 44; // size of a transfer-curve square

// Input level (across) → output level (up), with a faint 1:1 diagonal and a
// dot at the threshold
const transferGraph = (g, x, y, fn, thr, lo) => {
  const sx = (d) => x + ((d - lo) / -lo) * GRAPH;
  const sy = (d) =>
    y + GRAPH - ((Math.max(lo, Math.min(0, d)) - lo) / -lo) * GRAPH;
  el('rect', {x, y, width: GRAPH, height: GRAPH, class: 'graphbg'}, g);
  el('line', {x1: sx(lo), y1: sy(lo), x2: sx(0), y2: sy(0), class: 'unity'}, g);
  let d = '';
  for (let i = 0; i <= 80; i++) {
    const v = lo + (-lo * i) / 80;
    d += `${i ? 'L' : 'M'}${sx(v).toFixed(1)},${sy(fn(v)).toFixed(1)}`;
  }
  el('path', {d, class: 'transfer'}, g);
  el('circle', {cx: sx(thr), cy: sy(fn(thr)), r: 2.2, class: 'thr'}, g);
};

// Compressor or expander, with makeup gain. The knee setting (0–5) is drawn
// as about 2 dB of soft knee per step, a guess at the board's curve.
const compCurve = (d) => {
  const {thr: T, ratio: R, gain} = d;
  const W = d.knee * 2;
  return (x) => {
    let y;
    if (d.mode === 'EXP') y = x < T ? T + (x - T) * R : x;
    else if (2 * (x - T) < -W) y = x;
    else if (W && 2 * Math.abs(x - T) <= W)
      y = x + ((1 / R - 1) * (x - T + W / 2) ** 2) / (2 * W);
    else y = T + (x - T) / R;
    return y + gain;
  };
};

// Gates cut by their range below the threshold, expanders slope down to it,
// and duckers cut above it
const gateCurve =
  ({mode, thr: T, range}) =>
  (x) => {
    if (mode === 'DUCK') return x >= T ? x - range : x;
    if (x >= T) return x;
    const n = {EXP2: 2, EXP3: 3, EXP4: 4}[mode];
    return n ? Math.max(x - range, T + (x - T) * n) : x - range;
  };

// How fast it acts: what it does through a 200 ms burst of loud sound (shaded),
// over 800 ms on a square-root time scale so fast attacks still show. A
// compressor dips while the burst lasts; a gate opens.
const envelopeGraph = (g, x, y, w, h, {attack, hold, release}, opens) => {
  const total = 800;
  const burst = 200;
  const tx = (t) => x + Math.sqrt(t / total) * w;
  const atEnd = 1 - Math.exp(-burst / Math.max(attack, 0.05));
  const amount = (t) =>
    t < burst
      ? 1 - Math.exp(-t / Math.max(attack, 0.05))
      : t < burst + hold
        ? atEnd
        : atEnd * Math.exp(-(t - burst - hold) / Math.max(release, 1));
  el('rect', {x, y, width: tx(burst) - x, height: h, class: 'burst'}, g);
  let d = '';
  for (let i = 0; i <= 80; i++) {
    const t = total * (i / 80) ** 2;
    const a = amount(t);
    d += `${i ? 'L' : 'M'}${tx(t).toFixed(1)},${(opens ? y + h - a * h : y + a * h).toFixed(1)}`;
  }
  el('path', {d, class: 'envelope'}, g);
};

// The transfer curve on the right of a gate or comp block, and its timing
// under the text on the left (exact times are in the tooltip)
const dynGraphics = (b, w, fn, thr, lo, times, opens) => {
  transferGraph(b, w - GRAPH - 5, 5, fn, thr, lo);
  envelopeGraph(b, 8, 33, w - GRAPH - 20, 15, times, opens);
};

// ---- one strip: its processing blocks, left to right ----

const drawStrip = (s, y, ctx) => {
  const {scene, silent} = ctx;
  const row = el('g', {class: 'row', transform: `translate(0,${y})`}, ctx.rows);
  const cy = BH / 2;

  // the signal wire behind the blocks, dashed after a mute that's engaged
  const muteX = col.fader.x + MUTE_W / 2;
  el('line', {x1: 0, x2: muteX, y1: cy, y2: cy, class: 'wire'}, row);
  el(
    'line',
    {
      x1: muteX,
      x2: STRIP_END + GAP,
      y1: cy,
      y2: cy,
      class: `wire ${silent ? 'muted' : ''}`,
    },
    row,
  );

  // name, color, and where the signal comes from
  const name = block(row, 'name', {
    cls: 'name',
    title: `${s.kind === 'main' ? '' : `${s.n} `}${s.name || '(blank)'}`,
    lines: [
      s.kind === 'bus' || s.kind === 'main' || s.kind === 'mtx'
        ? `mix of ${ctx.feedCount ?? 0} sources`
        : s.sourceLabel,
      [
        s.delay?.on && `delay ${ms(s.delay.ms)} ms`,
        s.automix && s.automix.group !== 'OFF' && `automix ${s.automix.group}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    raw: s.raw.config.filter((l) => !l.includes('/grp')),
  });
  el(
    'rect',
    {width: 5, height: BH, rx: 2, fill: colorOf(s.color), class: 'swatch'},
    name,
  );
  text(name, 8, 40, s.name || `${s.kind} ${s.n}`, 'far-label');

  // preamp: gain and phantom power (stored with the jack), trim, polarity.
  // An FX return's "preamp" is the FX unit itself, drawn once for the pair.
  if (s.kind === 'fxrtn') {
    if (s.n % 2) {
      const f = scene.fx[(s.n + 1) / 2 - 1];
      block(row, 'preamp', {
        cls: 'fxunit',
        title: `FX${f.n} ${FX_NAMES[f.type] ?? f.type}`,
        lines: fxLines(f).slice(1),
        raw: f.raw,
        h: PITCH + BH,
      });
    }
  } else if (s.preamp && col.preamp) {
    const p = s.preamp;
    const ha = s.headamp;
    const lines = [
      ha?.phantom && '+48V phantom',
      ha && p.trim && `trim ${db(p.trim)} dB`,
      p.invert && 'ø polarity inverted',
    ].filter(Boolean);
    if (ha || p.trim || p.invert) {
      block(row, 'preamp', {
        cls: 'preamp',
        title: ha
          ? `Gain ${db(ha.gain)} dB`
          : p.trim
            ? `Trim ${db(p.trim)} dB`
            : 'Preamp',
        lines,
        raw: [...(ha?.raw ?? []), ...s.raw.preamp],
      });
    }
  }

  const g = s.gate;
  if (g && col.gate) {
    const b = block(row, 'gate', {
      cls: 'gate',
      title: g.on
        ? `${g.mode === 'GATE' ? 'Gate' : g.mode}${g.filter.on ? ' · key' : ''}`
        : 'gate off',
      lines: [`${db(g.thr)} dB · −${g.range}`],
      off: !g.on,
      raw: s.raw.gate,
    });
    if (g.on) dynGraphics(b, col.gate.w, gateCurve(g), g.thr, -80, g, true);
  }

  const d = s.dyn;
  if (d) {
    const c = d.on && d.pos === 'PRE' ? 'dynPre' : 'dynPost';
    const b = block(row, c, {
      cls: 'dyn',
      title: d.on
        ? [
            `${d.mode === 'COMP' ? 'Comp' : 'Exp'} ${d.ratio}:1`,
            d.auto && 'auto',
            d.mix !== 100 && `${d.mix}%`,
            d.filter.on && 'key',
          ]
            .filter(Boolean)
            .join(' · ')
        : 'comp off',
      lines: [`${db(d.thr)} dB${d.gain ? ` · ${db(d.gain)}` : ''}`],
      off: !d.on,
      raw: s.raw.dyn,
    });
    if (d.on) dynGraphics(b, col[c].w, compCurve(d), d.thr, -60, d, false);
  }

  const ins = s.insert;
  if (ins?.on) {
    block(row, ins.pos === 'PRE' ? 'insPre' : 'insPost', {
      cls: 'insert',
      title: 'Insert',
      lines: [ins.sel],
      raw: s.raw.insert,
    });
  }

  // low cut + EQ on one graph
  const p = s.preamp;
  const lc = p?.lcOn ? {freq: p.lcFreq, slope: p.lcSlope} : null;
  if (s.eq) {
    const on = s.eq.on;
    const e = block(row, 'eq', {
      cls: 'eq',
      title:
        [lc && `Low cut ${hz(lc.freq)}`, on && 'EQ']
          .filter(Boolean)
          .join(' + ') || 'EQ off',
      off: !on && !lc,
      raw: [...(lc ? s.raw.preamp : []), ...s.raw.eq],
    });
    if (on || lc) eqCurve(e, col.eq.w, on ? s.eq.bands : [], lc);
  }

  // mute and fader in one block: the mute on the left, the pre-fader tap
  // between them, then the fader. Mute groups and DCAs are badges.
  const m = s.mix;
  const ownMute = !m.on;
  const f = block(row, 'fader', {
    cls: `fader ${s.mutedBy.length ? 'muted' : 'open'}`,
    title: '',
    raw: [...s.raw.mix, ...s.raw.config.filter((l) => l.includes('/grp'))],
  });
  el('rect', {width: MUTE_W, height: BH, rx: 5, class: 'mutepart'}, f);
  text(f, MUTE_W / 2, cy + 4, ownMute ? 'M' : 'on', 'mutetext');
  const fx0 = MUTE_W + 8;
  const fw = col.fader.w - fx0 - 8;
  text(f, fx0, 15, `${db(m.fader)} dB`, 'title');
  if (m.pan && m.lr !== false) {
    text(f, col.fader.w - 8, 15, pan(m.pan), 'detail right');
  }
  // the fader's travel, with ticks at -30, -10 and 0 dB and a cap at its level
  el('rect', {x: fx0, y: 22, width: fw, height: 4, class: 'track'}, f);
  el(
    'rect',
    {x: fx0, y: 22, width: fw * faderPos(m.fader), height: 4, class: 'level'},
    f,
  );
  for (const t of [-30, -10, 0]) {
    const tx = fx0 + fw * faderPos(t);
    el('line', {x1: tx, x2: tx, y1: 27, y2: t ? 30 : 32, class: 'tick'}, f);
  }
  el(
    'rect',
    {
      x: fx0 + fw * faderPos(m.fader) - 2,
      y: 18,
      width: 4,
      height: 12,
      rx: 1,
      class: 'cap',
    },
    f,
  );
  let bx = fx0;
  const badge = (label, cls) => {
    const w = label.length * 6 + 8;
    el(
      'rect',
      {x: bx, y: 33, width: w, height: 14, rx: 3, class: `badge ${cls}`},
      f,
    );
    text(f, bx + w / 2, 43.5, label, `badgetext ${cls}`);
    bx += w + 4;
  };
  for (const n of s.muteGroups ?? []) {
    badge(`G${n}`, scene.muteGroupsOn.includes(n) ? 'engaged' : 'idle');
  }
  for (const n of s.dca ?? []) {
    badge(`DCA${n}`, scene.dcas[n - 1]?.on ? 'idle' : 'engaged');
  }

  return row;
};

// ---- the send grid ----

// Columns: main LR, mono, then the buses. Each column is a mix, summed down
// the page into the strip that processes it.
const gridColumns = (scene) => {
  const used = (c) => c.strip && !(params.hideUnused && isUnused(c.strip));
  const anyMono = [
    ...scene.channels,
    ...scene.auxins,
    ...scene.fxrtns,
    ...scene.buses,
  ].some((s) => s.mix.mono);
  return [
    {
      key: 'LR',
      label: 'LR',
      name: 'Main',
      strip: scene.mains[0],
      color: '#e8e8e8',
    },
    ...(anyMono || !params.hideUnused
      ? [
          {
            key: 'M',
            label: 'M',
            name: 'Mono',
            strip: scene.mains[1],
            color: '#e8e8e8',
          },
        ]
      : []),
    ...scene.buses.map((b) => ({
      key: `B${b.n}`,
      label: `${b.n}`,
      name: b.name || `Bus ${b.n}`,
      strip: b,
      color: colorOf(b.color),
    })),
    ...scene.matrices.map((m) => ({
      key: `X${m.n}`,
      label: `Mx${m.n}`,
      name: m.name || `Matrix ${m.n}`,
      strip: m,
      color: colorOf(m.color),
    })),
  ]
    .filter((c) => c.key === 'LR' || c.key === 'M' || used(c))
    .map((c, i) => ({...c, x: GRID_X + i * CW + CW / 2}));
};

// Every send a strip makes into a grid column
const sendsOf = (s) => [
  ...(s.mix.lr
    ? [
        {
          col: 'LR',
          on: true,
          level: s.mix.fader,
          tap: 'POST',
          note: s.mix.pan ? pan(s.mix.pan) : undefined,
          raw: s.raw.mix,
        },
      ]
    : []),
  ...(s.mix.mono
    ? [
        {
          col: 'M',
          on: true,
          level: s.mix.monoLevel,
          tap: 'POST',
          raw: s.raw.mix,
        },
      ]
    : []),
  ...s.sends.map((x) => ({
    ...x,
    // buses and mains send to matrices, inputs to buses
    col: `${s.kind === 'bus' || s.kind === 'main' ? 'X' : 'B'}${x.to}`,
  })),
];

const drawGridHeader = (parent, cols, y) => {
  for (const c of cols) {
    const h = el('g', {class: 'colhead-g', 'data-col': c.key}, parent);
    text(h, c.x, y - 16, c.label, 'gridnum').setAttribute('fill', c.color);
    // long names go on two lines
    const words = c.name.length > 9 ? c.name.split(' ') : [c.name];
    const half = Math.ceil(words.length / 2);
    text(h, c.x, y - 1, words.slice(0, half).join(' '), 'gridname');
    if (words.length > 1)
      text(h, c.x, y + 10, words.slice(half).join(' '), 'gridname');
    rawFor.set(h, {title: c.name, raw: [], col: c.key});
  }
};

// ---- scene drawing ----

let scene;
const params = {scene: 'master.scn', hideUnused: true, mutes: 'All unmuted'};

let sendEls = []; // {row, col, els[]} for hover tracing
let rowEls = {}; // strip key → row element
let colEls = {}; // column key → [elements]
let colDest = {}; // column key → strip key(s) it feeds

const draw = () => {
  world.replaceChildren();
  sendEls = [];
  rowEls = {};
  colEls = {};
  colDest = {};
  const asLoaded = params.mutes === 'As loaded';
  const cols = gridColumns(scene);
  const shown = (s) =>
    s.kind === 'main' || s.kind === 'mtx'
      ? cols.some((c) => c.strip === s)
      : !(params.hideUnused && isUnused(s));
  layout(
    [
      ...scene.channels,
      ...scene.auxins,
      ...scene.fxrtns,
      ...scene.buses,
      ...scene.mains,
      ...scene.matrices,
    ].filter(shown),
  );
  cols.forEach((c, i) => (c.x = GRID_X + i * CW + CW / 2));
  const colByKey = Object.fromEntries(cols.map((c) => [c.key, c]));
  for (const c of cols) {
    colEls[c.key] = [];
    colDest[c.key] = keyOf(c.strip);
  }

  const outX = GRID_X + cols.length * CW + OUT_X0;
  const loopX0 = outX + OUT_W + 16;
  const width = loopX0 + 40;
  const outputsByKey = Object.groupBy(scene.outputs, (o) => keyOf(o.source));
  const rowTop = {};

  const lines = el('g', {class: 'collines'}, world);
  const rows = el('g', {}, world);
  const overlay = el('g', {class: 'paths'}, world);

  let y = 0;
  text(world, 0, y + 24, params.scene, 'heading');
  text(
    world,
    width,
    y + 24,
    scene.header.match(/"([^"]*)"/)?.[1] ?? '',
    'heading right',
  );
  // tap legend
  let lx = 260;
  text(world, lx, 20, 'Send taps:', 'legend');
  lx += 80;
  for (const [tap, t] of Object.entries(TAPS)) {
    el('circle', {cx: lx, cy: 16, r: 5, fill: t.color}, world);
    text(world, lx + 9, 20, `${tap} ${t.label}`, 'legend');
    lx += 150;
  }
  y += 60;
  for (const [c, label] of Object.entries(HEADERS)) {
    if (col[c]) text(world, col[c].x + 2, y, label, 'colhead');
  }
  drawGridHeader(world, cols, y);
  text(world, outX, y, 'Outputs', 'colhead');
  const gridTop = y + 6;
  y += 14;

  // count the live sends into each column, for the bus "sources" label
  const allInputs = [...scene.channels, ...scene.auxins, ...scene.fxrtns];
  const feedCount = {};
  for (const s of [...allInputs, ...scene.buses, ...scene.mains]) {
    if (params.hideUnused && isUnused(s)) continue;
    for (const x of sendsOf(s)) {
      if (x.on && x.level > -Infinity)
        feedCount[x.col] = (feedCount[x.col] ?? 0) + 1;
    }
  }

  const sections = [
    ['Input channels', scene.channels],
    ['Aux inputs', scene.auxins],
    ['FX returns', scene.fxrtns],
    ['Buses', scene.buses],
    ['Main', scene.mains],
    ['Matrices', scene.matrices],
  ];
  const colBottom = {};
  for (const [label, strips] of sections) {
    y += 20;
    // skip sections with nothing to show
    if (
      !strips.some((s) =>
        s.kind === 'main' || s.kind === 'mtx'
          ? cols.some((c) => c.strip === s)
          : !(params.hideUnused && isUnused(s)),
      )
    ) {
      y -= 20;
      continue;
    }
    if (label === 'Buses') {
      y += 24;
      drawGridHeader(rows, cols, y - 4);
      text(rows, outX, y - 4, 'Outputs', 'colhead');
    }
    text(rows, 0, y, label, 'section');
    y += 14;
    const rowY = {};
    for (const s of strips) {
      const key = keyOf(s);
      const ownCol = cols.find((c) => c.strip === s);
      if (
        s.kind === 'main' || s.kind === 'mtx'
          ? !ownCol
          : params.hideUnused && isUnused(s)
      )
        continue;
      rowY[s.n] = y;
      rowTop[key] = y;
      const silent = asLoaded && s.mutedBy.length > 0;
      const row = drawStrip(s, y, {
        scene,
        silent,
        rows,
        feedCount: ownCol && feedCount[ownCol.key],
      });
      row.classList.toggle('silent', silent);
      rowEls[key] = row;
      const cy = y + BH / 2;

      // this strip's own mix arrives: the column ends here and feeds the source
      if (ownCol) {
        colBottom[ownCol.key] = cy;
        const sx = col.name.x + 24;
        const feed = el(
          'path',
          {d: `M${ownCol.x},${cy}V${y - 5}H${sx}V${y}`, class: 'feed'},
          lines,
        );
        const sum = el(
          'path',
          {
            d: `M${ownCol.x - 7},${cy - 8}h14l-7,10z`,
            class: 'sum',
            fill: ownCol.color,
          },
          rows,
        );
        rawFor.set(sum, {
          title: `${ownCol.name} sums here`,
          raw: [],
          col: ownCol.key,
        });
        colEls[ownCol.key].push(feed, sum);
      }

      // sends: tap marks on the wire, a dot in each grid column, and a path
      // between them that shows on hover
      const tapsUsed = new Set();
      for (const x of sendsOf(s)) {
        const c = colByKey[x.col];
        if (!c || x.level === -Infinity) continue;
        const live = x.on && !silent;
        const t = TAPS[x.tap] ?? TAPS.POST;
        if (x.on) tapsUsed.add(x.tap);
        const g = el('g', {class: `cell ${live ? '' : 'dead'}`}, rows);
        el(
          'circle',
          {
            cx: c.x,
            cy,
            r: 3 + 9 * faderPos(x.level),
            fill: x.on ? t.color : 'none',
            stroke: t.color,
          },
          g,
        );
        text(g, c.x, cy + 24, db(x.level), 'cellval');
        if (x.note) text(g, c.x, cy - 15, x.note, 'celltap');
        const lane = y + BH + 1.5 + TAP_ORDER.indexOf(x.tap) * 1.6;
        const path = el(
          'path',
          {
            d: `M${t.x},${cy}V${lane}H${c.x}V${cy}`,
            stroke: t.color,
          },
          overlay,
        );
        rawFor.set(g, {
          title: `${s.name || keyOf(s)} → ${c.name}: ${db(x.level)} dB, ${t.label}${
            x.on ? '' : ' (send switched off)'
          }${silent ? ` (silent: ${s.mutedBy.join(', ')})` : ''}`,
          raw: x.raw,
          col: c.key,
        });
        sendEls.push({row: key, col: c.key, live, els: [g, path]});
      }
      // outputs this strip feeds, as chips in the outputs panel
      let chipX = outX;
      let chipLine = 0;
      for (const grp of groupOutputs(outputsByKey[key] ?? [])) {
        const t = TAPS[grp.tap] ?? TAPS.POST;
        const w = grp.label.length * 6 + 14;
        if (chipX + w > outX + OUT_W && chipX > outX) {
          chipX = outX;
          chipLine++;
        }
        const top = y + 6 + chipLine * 22;
        const live = !silent;
        const g = el('g', {class: `chip ${live ? '' : 'dead'}`}, rows);
        el(
          'rect',
          {x: chipX, y: top, width: w, height: 18, rx: 9, stroke: t.color},
          g,
        );
        text(g, chipX + 7, top + 13, grp.label, 'chiptext');
        const first = grp.items[0];
        rawFor.set(g, {
          title: `${grp.label} ← ${s.name || key}${first.source.side ? ` ${first.source.side}` : ''}, ${t.label}${
            first.via ? ` (USB card, via ${first.via})` : ''
          }${grp.items.some((o) => o.invert) ? ', polarity inverted' : ''}${
            first.delay ? `, delayed ${first.delay} ms` : ''
          }`,
          raw: grp.items.flatMap((o) => o.raw),
          rowKey: key,
        });
        tapsUsed.add(grp.tap);
        const lane = y + BH + 1.5 + TAP_ORDER.indexOf(grp.tap) * 1.6;
        const path = el(
          'path',
          {
            d: `M${t.x},${cy}V${lane}H${chipX - 6}V${top + 9}H${chipX}`,
            stroke: t.color,
          },
          overlay,
        );
        const colKey =
          first.kind === 'fx' ? `fx${first.n}` : `out:${grp.label}`;
        const entry = {row: key, col: colKey, live, els: [g, path]};
        sendEls.push(entry);

        // an FX unit's output comes back in on its pair of FX returns
        const rtn = `fxrtn${first.n * 2 - 1}`;
        if (first.kind === 'fx' && rowTop[rtn] !== undefined) {
          const lx = loopX0 + (first.n - 1) * 8;
          const sx = col.name.x + 24;
          const loop = el(
            'path',
            {
              d: `M${chipX + w},${top + 9}H${lx}V${rowTop[rtn] - 5}H${sx}V${rowTop[rtn]}`,
              class: 'feed loop',
            },
            lines,
          );
          entry.els.push(loop);
          colDest[colKey] = [rtn, `fxrtn${first.n * 2}`];
          colEls[colKey] = [loop];
        }
        chipX += w + 6;
      }

      for (const tap of tapsUsed) {
        const t = TAPS[tap];
        el(
          'path',
          {
            d: `M${t.x - 5},${BH / 2 + 9}h10l-5,-8z`,
            fill: t.color,
            class: 'tapmark',
          },
          row,
        );
      }
      y += PITCH;
    }
    // bracket linked pairs
    for (const s of strips) {
      if (
        s.linked &&
        s.n % 2 &&
        rowY[s.n] !== undefined &&
        rowY[s.n + 1] !== undefined
      ) {
        const x = col.name.x - 6;
        el(
          'path',
          {
            d: `M${x + 4},${rowY[s.n] + 6}H${x}V${rowY[s.n + 1] + BH - 6}H${x + 4}`,
            class: 'link',
          },
          rows,
        );
      }
    }
  }

  // each column runs from the header down to where its mix is processed
  for (const c of cols) {
    const line = el(
      'line',
      {
        x1: c.x,
        x2: c.x,
        y1: gridTop,
        y2: colBottom[c.key] ?? y,
        class: 'colline',
        stroke: c.color,
      },
      lines,
    );
    colEls[c.key].push(line);
  }
  worldSize = {w: width, h: y};
};

// ---- hover tracing ----

let focused = [];
const clearFocus = () => {
  svg.classList.remove('focusing');
  for (const e of focused) e.classList.remove('hl');
  focused = [];
};
const hl = (e) => {
  if (!e) return;
  e.classList.add('hl');
  focused.push(e);
};
const destRows = (c) => [colDest[c] ?? []].flat().map((k) => rowEls[k]);
// a strip: where its signal goes
const focusRow = (key) => {
  clearFocus();
  svg.classList.add('focusing');
  hl(rowEls[key]);
  for (const s of sendEls) {
    if (s.row !== key) continue;
    s.els.forEach(hl);
    if (s.live) destRows(s.col).forEach(hl);
  }
  // a bus or FX return also shows what feeds it
  const own = Object.keys(colDest).find((c) =>
    [colDest[c]].flat().includes(key),
  );
  if (own) focusCol(own, false);
};
// a column: everything that feeds that mix
const focusCol = (c, fresh = true) => {
  if (fresh) clearFocus();
  svg.classList.add('focusing');
  colEls[c]?.forEach(hl);
  destRows(c).forEach(hl);
  for (const s of sendEls) {
    if (s.col !== c) continue;
    s.els.forEach(hl);
    if (s.live) hl(rowEls[s.row]);
  }
};

let hovered;
svg.addEventListener('mouseover', (e) => {
  if (drag) return;
  const t = e.target;
  const info = rawFor.get(t.closest('.block, .cell, .colhead-g, .sum, .chip'));
  const rowKey = info?.rowKey ?? t.closest('.row')?.dataset.key;
  const target = info?.col
    ? `col:${info.col}`
    : rowKey
      ? `row:${rowKey}`
      : null;
  if (target === hovered) return;
  hovered = target;
  if (!target) clearFocus();
  else if (info?.col) focusCol(info.col);
  else focusRow(rowKey);
});

// ---- pan and zoom ----

let worldSize = {w: 2000, h: 1000};
const view = {x: 20, y: 20, k: 1};
const apply = () => {
  world.setAttribute(
    'transform',
    `translate(${view.x},${view.y}) scale(${view.k})`,
  );
  svg.classList.toggle('far', view.k < 0.55);
};
const zoomAt = (px, py, factor) => {
  const k = Math.max(0.05, Math.min(8, view.k * factor));
  view.x = px - ((px - view.x) * k) / view.k;
  view.y = py - ((py - view.y) * k) / view.k;
  view.k = k;
  apply();
};
const fit = (whole = false) => {
  const kw = (innerWidth - 40) / worldSize.w;
  const kh = (innerHeight - 40) / worldSize.h;
  view.k = whole ? Math.min(kw, kh) : Math.min(kw, 1.4);
  view.x = (innerWidth - worldSize.w * view.k) / 2;
  view.y = 20;
  apply();
};

// Pinch (or ctrl/cmd + wheel) zooms; two-finger scroll pans
svg.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01));
    } else {
      view.x -= e.deltaX;
      view.y -= e.deltaY;
      apply();
    }
  },
  {passive: false},
);

let drag;
svg.addEventListener('pointerdown', (e) => {
  drag = {x: e.clientX - view.x, y: e.clientY - view.y};
  svg.setPointerCapture(e.pointerId);
});
svg.addEventListener('pointermove', (e) => {
  if (drag) {
    view.x = e.clientX - drag.x;
    view.y = e.clientY - drag.y;
    apply();
  }
});
svg.addEventListener('pointerup', () => (drag = null));
svg.addEventListener('dblclick', (e) => zoomAt(e.clientX, e.clientY, 2));

// ---- tooltip: the scene lines behind a block ----

svg.addEventListener('mousemove', (e) => {
  const info =
    !drag && rawFor.get(e.target.closest('.block, .cell, .sum, .chip'));
  if (!info) {
    tip.hidden = true;
    return;
  }
  tip.hidden = false;
  tip.innerHTML = '';
  const h = document.createElement('b');
  h.textContent = info.title;
  tip.append(h);
  if (info.raw.length) {
    const pre = document.createElement('pre');
    pre.textContent = info.raw.join('\n');
    tip.append(pre);
  }
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(e.clientX + 14, innerWidth - r.width - 8)}px`;
  tip.style.top = `${Math.min(e.clientY + 14, innerHeight - r.height - 8)}px`;
});
svg.addEventListener('mouseleave', () => {
  tip.hidden = true;
  hovered = null;
  clearFocus();
});

// ---- loading ----

const redraw = () => {
  draw();
  // rows need their key for hover; set after drawing so draw stays simple
  for (const [key, row] of Object.entries(rowEls)) row.dataset.key = key;
};

const show = (name, txt) => {
  params.scene = name;
  scene = parseScene(txt);
  window.scene = scene; // for poking at in the console
  redraw();
};

const load = async (name) => {
  show(name, await (await fetch(name)).text());
};

const gui = new GUI({title: 'Soundboard'});
gui
  .add(params, 'scene', ['master.scn', '81626.scn'])
  .name('Scene')
  .onChange(async (n) => {
    await load(n);
    fit();
  });
gui.add(params, 'hideUnused').name('Hide unused').onChange(redraw);
gui
  .add(params, 'mutes', ['All unmuted', 'As loaded'])
  .name('Mutes')
  .onChange(redraw);
gui.add({fit: () => fit(true)}, 'fit').name('Fit all');
gui.add({fit: () => fit()}, 'fit').name('Fit width');

// Drop a .scn file (say a fresh current.scn) onto the page to view it
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) {
    show(file.name, await file.text());
    fit();
  }
});

await load(params.scene);
fit();
