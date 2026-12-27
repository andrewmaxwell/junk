import {stages, blocked, auxChecks, auxLevel} from './routing.js';
import {parseScene} from './scn.js';
import {eqDb} from './eq.js';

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
  preamp: 140,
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
  preamp: 'Gain · low cut',
  gate: 'Gate',
  insPre: 'Insert',
  dynPre: 'Comp (pre EQ)',
  eq: 'EQ',
  dynPost: 'Comp',
  insPost: 'Insert',
  fader: 'Mute · fader',
};
const GAP = 14;
const BH = 54; // block height
const PITCH = 74; // row spacing
const CW = 105; // send grid column width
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
    dynPost: strips.some((s) => s.dyn?.on && !dynPre(s)),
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

// A processing block. Stages that are switched off aren't drawn at all: the
// bare wire through an empty slot says there's nothing there.
const block = (row, c, {cls = '', title, lines = [], raw = [], h = BH}) => {
  const {x, w} = typeof c === 'string' ? col[c] : c;
  const g = el(
    'g',
    {class: `block ${cls}`, transform: `translate(${x},0)`},
    row,
  );
  el('rect', {width: w, height: h, rx: 5}, g);
  text(g, 8, 15, title, 'title');
  lines.forEach((l, i) => text(g, 8, 28 + i * 11, l, 'detail'));
  rawFor.set(g, {title, raw});
  return g;
};

const eqCurve = (g, w, bands) => {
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
  el('line', {x1: x0, x2: x1, y1: mid, y2: mid, class: 'zero'}, g);
  for (const f of [100, 1000, 10000]) {
    el('line', {x1: fx(f), x2: fx(f), y1: y0, y2: y1, class: 'grid'}, g);
  }
  const freqs = Array.from(
    {length: 81},
    (_, i) => 10 ** (lo + ((hi - lo) * i) / 80),
  );
  let d = '';
  freqs.forEach((f, i) => {
    d += `${i ? 'L' : 'M'}${fx(f).toFixed(1)},${fy(eqDb(bands, f)).toFixed(1)}`;
  });
  el('path', {d, class: 'curve'}, g);
  for (const b of bands) {
    if (b.type === 'LCut' || b.type === 'HCut' || b.gain !== 0) {
      el('circle', {cx: fx(b.freq), cy: fy(eqDb(bands, b.freq)), r: 2}, g);
    }
  }
};

const isUnused = (s) =>
  !scene.outputs.some((o) => keyOf(o.source) === keyOf(s)) &&
  !s.sends.some((x) => x.on && isFinite(x.level)) &&
  !(s.mix.lr && isFinite(s.mix.fader)) &&
  (s.kind === 'bus' || s.kind === 'mtx'
    ? !s.name.trim()
    : !s.name.trim() || /do not use/i.test(s.name));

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
      last.followsMute === o.followsMute &&
      last.items[0].delay === o.delay &&
      last.items[0].invert === o.invert &&
      (typeof id === 'string' || id === last.ids.at(-1) + 1)
    ) {
      last.ids.push(id);
      last.items.push(o);
    } else {
      groups.push({
        prefix,
        followsMute: o.followsMute,
        tap: o.tap,
        ids: [id],
        items: [o],
      });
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
    if (g.followsMute && g.tap !== 'POST') g.label += ' +M';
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
// under the text on the left (exact times are in the tooltip). top is where
// the graph starts: tall blocks in the mix strips put it under the title.
const dynGraphics = (b, w, fn, thr, lo, times, opens, top = 5) => {
  transferGraph(b, w - GRAPH - 5, top, fn, thr, lo);
  envelopeGraph(b, 8, top + 28, w - GRAPH - 20, 15, times, opens);
};

// ---- blocks shared by input rows and mix strips ----
// place is a column name or {x, w}. tall: in a narrow mix strip, where the
// graph goes under the title instead of beside it. Each returns its height.

const placeW = (place) => (typeof place === 'string' ? col[place].w : place.w);

const timing = (d) =>
  [
    d.auto
      ? 'Automatic timing'
      : `Attack ${d.attack} ms · Hold ${d.hold} ms · Release ${d.release} ms`,
    d.filter.on && `Key filter ${d.filter.type} at ${hz(d.filter.freq)} Hz`,
    d.key && `Key source ${d.key}`,
  ]
    .filter(Boolean)
    .join('\n');
const gateBlock = (parent, place, s) => {
  const g = s.gate;
  if (!g.on) return;
  const b = block(parent, place, {
    cls: 'gate',
    title: `${g.mode === 'GATE' ? 'Gate' : g.mode}${g.filter.on ? ' · key' : ''}`,
    lines: [`${db(g.thr)} dB · −${g.range}`],
    raw: s.raw.gate,
  });
  rawFor.get(b).description = timing(g);
  dynGraphics(b, placeW(place), gateCurve(g), g.thr, -80, g, true);
};

const compBlock = (parent, place, s, tall) => {
  const d = s.dyn;
  if (!d.on) return 0;
  const h = tall ? 84 : BH;
  const b = block(parent, place, {
    cls: 'dyn',
    title: [
      `${d.mode === 'COMP' ? 'Comp' : 'Exp'} ${d.ratio}:1`,
      d.auto && 'auto',
      d.mix !== 100 && `${d.mix}%`,
      d.filter.on && 'key',
    ]
      .filter(Boolean)
      .join(' · '),
    lines: [`${db(d.thr)} dB${d.gain ? ` · ${db(d.gain)}` : ''}`],
    raw: s.raw.dyn,
    h,
  });
  rawFor.get(b).description =
    timing(d) +
    '\n' +
    d.det +
    ' · Knee ' +
    d.knee +
    ' · Makeup ' +
    db(d.gain) +
    ' dB · Mix ' +
    d.mix +
    '%';
  // a narrow mix strip has room for the transfer curve only, under the text
  if (tall) transferGraph(b, 8, 34, compCurve(d), d.thr, -60);
  else dynGraphics(b, placeW(place), compCurve(d), d.thr, -60, d, false);
  return h;
};

const insertBlock = (parent, place, s) =>
  block(parent, place, {
    cls: 'insert',
    title: 'Insert',
    lines: [s.insert.sel],
    raw: s.raw.insert,
  });

const eqBlock = (parent, place, s) => {
  if (!s.eq.on) return 0;
  const e = block(parent, place, {cls: 'eq', title: 'EQ', raw: s.raw.eq});
  rawFor.get(e).description = s.eq.bands
    .map((b) =>
      [
        b.type,
        hz(b.freq) + ' Hz',
        !b.type.endsWith('Cut') && db(b.gain) + ' dB',
        b.type.endsWith('EQ') && 'Q ' + b.q,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    .join('\n');
  eqCurve(e, placeW(place), s.eq.bands);
  return BH;
};

// mute and fader in one block: the mute on the left, the pre-fader tap
// between them, then the fader. Mute groups and DCAs are badges.
const faderBlock = (parent, place, s, tall, panLabel) => {
  const w = placeW(place);
  const mw = tall ? 22 : MUTE_W;
  const m = s.mix;
  const muted = params.mutes === 'As loaded' && s.mutedBy.length;
  const f = block(parent, place, {
    cls: `fader ${muted ? 'muted' : 'open'}`,
    title: '',
    raw: [...s.raw.mix, ...s.raw.config.filter((l) => l.includes('/grp'))],
  });
  el('rect', {width: mw, height: BH, rx: 5, class: 'mutepart'}, f);
  text(f, mw / 2, BH / 2 + 4, muted ? 'M' : 'on', 'mutetext');
  rawFor.get(f).title =
    'Fader ' +
    db(m.fader) +
    ' dB · ' +
    (s.mutedBy.length
      ? 'Saved mute: ' + s.mutedBy.join(', ')
      : 'Saved unmuted');
  const fx0 = mw + 8;
  const fw = w - fx0 - 8;
  text(f, fx0, 15, `${db(m.fader)} dB`, 'title');
  const pn = panLabel ?? (m.pan ? pan(m.pan) : undefined);
  if (pn && m.lr !== false) text(f, w - 8, 15, pn, 'detail right');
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
    const bw = label.length * 6 + 8;
    el(
      'rect',
      {x: bx, y: 33, width: bw, height: 14, rx: 3, class: `badge ${cls}`},
      f,
    );
    text(f, bx + bw / 2, 43.5, label, `badgetext ${cls}`);
    bx += bw + 4;
  };
  for (const n of s.muteGroups ?? []) {
    badge(
      `G${n}`,
      muted && scene.muteGroupsOn.includes(n) ? 'engaged' : 'idle',
    );
  }
  for (const n of s.dca ?? []) {
    badge(`DCA${n}`, !muted || scene.dcas[n - 1]?.on ? 'idle' : 'engaged');
  }
  return BH;
};

// An output chip: where a strip's signal leaves the board
const drawChip = (parent, x, y, w, grp, s, key, live) => {
  const t = TAPS[grp.tap] ?? TAPS.POST;
  const g = el('g', {class: `chip ${live ? '' : 'dead'}`}, parent);
  el('rect', {x, y, width: w, height: 18, rx: 9, stroke: t.color}, g);
  text(g, x + 7, y + 13, grp.label, 'chiptext');
  const first = grp.items[0];
  rawFor.set(g, {
    title: `${grp.label} ← ${s.name || key}${first.source.side ? ` ${first.source.side}` : ''}, ${t.label}${
      first.via ? ` (USB card, via ${first.via})` : ''
    }${grp.items.some((o) => o.invert) ? ', polarity inverted' : ''}${
      first.delay ? `, delayed ${first.delay} ms` : ''
    }`,
    description:
      grp.tap === 'POST'
        ? 'Follows mute and fader'
        : grp.followsMute
          ? 'Follows mute, bypasses fader'
          : 'Bypasses mute and fader',
    raw: grp.items.flatMap((o) => o.raw),
    rowKey: key,
  });
  return g;
};
const chipW = (grp) => grp.label.length * 7 + 17;

// ---- input rows: processing blocks, left to right ----

// A linked stereo pair is drawn as one row when its processing matches,
// which the board keeps in step anyway. Only the name, jack and pan differ.
const sameProcessing = (a, b) => {
  const sig = (x) =>
    JSON.stringify([
      x.gate,
      x.dyn,
      x.eq,
      x.insert,
      x.preamp,
      x.delay,
      x.mix.on,
      x.mix.fader,
      x.mix.lr,
      x.mix.mono,
      x.mix.monoLevel,
      x.headamp?.phantom,
      x.automix,
      x.sends.map((y) => [y.on, y.level, y.tap]),
      x.muteGroups,
      x.dca,
    ]);
  return sig(a) === sig(b);
};
// "Choir Left" + "Choir Right" → "Choir Left/Right", "In 19" + "In 20" → "In 19/20"
const pairLabel = (a, b) => {
  if (a === b) return `${a} L/R`;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  // back up to a word or number boundary
  while (i > 0 && /[\w]/.test(a[i - 1]) && /[\w]/.test(a[i] ?? '')) i--;
  return `${a}/${b.slice(i)}`.replace(/Left\/Right$/, 'L/R');
};
const panNote = (a, b) =>
  b && a.mix.pan === -b.mix.pan && a.mix.pan
    ? a.mix.pan === -100
      ? 'L/R'
      : `±${Math.abs(a.mix.pan)}`
    : a.mix.pan
      ? pan(a.mix.pan)
      : undefined;

const drawStrip = (s, y, ctx) => {
  const {silent, pair} = ctx;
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
  const nameRow = el(
    'g',
    {class: 'row', transform: `translate(0,${y})`},
    ctx.names,
  );
  row.nameRow = nameRow;
  const name = block(nameRow, 'name', {
    cls: 'name',
    title: pair
      ? `${s.n}–${pair.n} ${pairLabel(s.name, pair.name)}`
      : `${s.n} ${s.name || '(blank)'}`,
    lines: [
      pair ? pairLabel(s.sourceLabel, pair.sourceLabel) : s.sourceLabel,
      [
        s.delay?.on && `delay ${ms(s.delay.ms)} ms`,
        s.automix && s.automix.group !== 'OFF' && `automix ${s.automix.group}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    raw: [s, pair]
      .filter(Boolean)
      .flatMap((x) => x.raw.config.filter((l) => !l.includes('/grp'))),
  });
  el(
    'rect',
    {width: 5, height: BH, rx: 2, fill: colorOf(s.color), class: 'swatch'},
    name,
  );
  text(
    name,
    8,
    40,
    pair ? pairLabel(s.name, pair.name) : s.name || `${s.kind} ${s.n}`,
    'far-label',
  );

  // preamp: gain and phantom power (stored with the jack), trim, polarity
  const p = s.preamp;
  const ha = s.headamp;
  const hb = pair?.headamp;
  if (p && col.preamp && (ha || p.trim || p.invert || p.lcOn)) {
    const pre = block(row, 'preamp', {
      cls: 'preamp',
      title: ha
        ? `Gain ${db(ha.gain)}${hb && hb.gain !== ha.gain ? ` / ${db(hb.gain)}` : ''} dB`
        : p.trim
          ? `Trim ${db(p.trim)} dB`
          : 'Preamp',
      lines: [
        p.lcOn && 'Low cut ' + hz(p.lcFreq) + ' Hz',
        ha?.phantom && '+48V phantom',
        ha && p.trim && `trim ${db(p.trim)} dB`,
        p.invert && 'ø polarity inverted',
      ].filter(Boolean),
      raw: [...(ha?.raw ?? []), ...(hb?.raw ?? []), ...s.raw.preamp],
    });
    rawFor.get(pre).description = [
      p.lcOn && `Low cut ${hz(p.lcFreq)} Hz · ${p.lcSlope} dB/oct`,
      ha?.phantom && '+48V phantom',
      p.invert && 'Polarity inverted',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (s.gate && col.gate) gateBlock(row, 'gate', s);
  if (s.dyn) {
    compBlock(row, s.dyn.on && s.dyn.pos === 'PRE' ? 'dynPre' : 'dynPost', s);
  }
  if (s.insert?.on) {
    insertBlock(row, s.insert.pos === 'PRE' ? 'insPre' : 'insPost', s);
  }
  if (s.eq) eqBlock(row, 'eq', s);
  faderBlock(row, 'fader', s, false, panNote(s, pair));
  return row;
};

// ---- the send grid ----

// Columns: main LR, mono, the buses, then the matrices. Each column is a mix,
// running down the page into the strip that processes it.
const gridColumns = (scene) => {
  const used = (c) =>
    !params.hideUnused ||
    !isUnused(c.strip) ||
    [
      ...scene.channels,
      ...scene.auxins,
      ...scene.fxrtns,
      ...scene.buses,
      ...scene.mains,
    ].some((s) =>
      sendsOf(s).some((x) => x.col === c.key && x.on && isFinite(x.level)),
    );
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
  ].filter((c) => c.key === 'LR' || c.key === 'M' || used(c));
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

// Number, name, and where the mix ends up, so it reads without scrolling down
const drawGridHeader = (parent, cols, y, dests) => {
  for (const c of cols) {
    const h = el('g', {class: 'colhead-g', 'data-col': c.key}, parent);
    text(h, c.x, y, c.label, 'gridnum').setAttribute('fill', c.color);
    text(h, c.x, y + 14, c.name, 'gridname');
    dests[c.key].forEach((l, i) =>
      text(h, c.x, y + 28 + i * 11, l, 'griddest'),
    );
    rawFor.set(h, {title: c.name, raw: [], col: c.key});
    colEls[c.key].push(h);
  }
};

// Wrap a list of labels into lines of about n characters
const wrap = (labels, n, sep = ', ') => {
  const lines = [];
  for (const l of labels) {
    const last = lines.at(-1);
    if (last && last.length + l.length + sep.length <= n)
      lines[lines.length - 1] += `${sep}${l}`;
    else lines.push(l);
  }
  return lines;
};

// ---- scene drawing ----

let scene;
const params = {scene: 'master.scn', hideUnused: true, mutes: 'All unmuted'};

let sendEls = []; // {row, col, live, els[]} for hover tracing
let rowEls = {}; // strip key → row element
let colEls = {}; // column key → [elements]
let colDest = {}; // column key → strip key(s) it feeds

const DIRECT_W = 145; // direct outs column
const BUS_W = CW - 8; // a mix strip under its column
const LOOP_M = 70; // margin on the left for the FX loops

const draw = () => {
  clearFocus();
  world.replaceChildren();
  sendEls = [];
  rowEls = {};
  colEls = {};
  colDest = {};
  const asLoaded = params.mutes === 'As loaded';
  const root = el('g', {transform: `translate(${LOOP_M},0)`}, world);

  const cols = gridColumns(scene);
  const colByKey = Object.fromEntries(cols.map((c) => [c.key, c]));
  const inputs = [...scene.channels, ...scene.auxins, ...scene.fxrtns].filter(
    (s) => !(params.hideUnused && isUnused(s)),
  );
  layout(inputs);
  const directX = STRIP_END + 24;
  GRID_X = directX + DIRECT_W + 8;
  cols.forEach((c, i) => (c.x = GRID_X + i * CW + CW / 2));
  const width = GRID_X + cols.length * CW;
  for (const c of cols) {
    colEls[c.key] = [];
    colDest[c.key] = keyOf(c.strip);
  }
  const outputsByKey = Object.groupBy(scene.outputs, (o) => keyOf(o.source));
  const outGroups = (s) => groupOutputs(outputsByKey[keyOf(s)] ?? []);

  const lines = el('g', {class: 'collines'}, root);
  const rows = el('g', {}, root);
  const overlay = el('g', {class: 'paths'}, root);
  // Sticky layers on top: the name column stays at the left edge and the
  // column headers at the top while you pan (see apply())
  const names = el('g', {}, root);
  const head = el('g', {class: 'sticky'}, root);
  const headBg = el('rect', {class: 'stickybg'}, head);
  sticky = {head, names, headTop: 0};

  // column headers, with each mix's destinations
  const dests = {};
  for (const c of cols) {
    const labels = outGroups(c.strip)
      .filter((g) => g.items[0].kind !== 'fx')
      .map((g) => g.label);
    const fx = outGroups(c.strip).find((g) => g.items[0].kind === 'fx');
    if (fx) labels.push(fx.label);
    dests[c.key] = labels.length
      ? wrap(labels, 17).map((l, i) => (i ? l : `→ ${l}`))
      : [];
  }
  const destLines = Math.max(0, ...Object.values(dests).map((d) => d.length));
  let y = 20;
  sticky.headTop = y - 16;
  drawGridHeader(head, cols, y, dests);
  y += 28 + destLines * 11;
  for (const [c, label] of Object.entries(HEADERS)) {
    if (col[c]) text(head, col[c].x + 2, y, label, 'colhead');
  }
  text(head, directX, y, 'Direct outs', 'colhead');
  const gridTop = y + 6;
  Object.entries({
    x: -LOOP_M,
    y: sticky.headTop,
    width: width + LOOP_M,
    height: gridTop - sticky.headTop,
  }).forEach(([k, v]) => headBg.setAttribute(k, v));
  y += 14;

  // ---- input rows ----
  const rowTop = {};
  const sections = [
    ['Input channels', scene.channels],
    ['Aux inputs', scene.auxins],
    ['FX returns', scene.fxrtns],
  ];
  for (const [label, strips] of sections) {
    const shown = strips.filter((s) => inputs.includes(s));
    if (!shown.length) continue;
    y += 20;
    text(names, 0, y, label, 'section');
    y += 14;
    const partnerOf = (s) =>
      s.linked && s.n % 2
        ? shown.find((b) => b.n === s.n + 1 && sameProcessing(s, b))
        : undefined;
    const paired = new Set(shown.map(partnerOf).filter(Boolean));
    for (const s of shown) {
      if (paired.has(s)) continue;
      const pair = partnerOf(s);
      const key = keyOf(s);
      rowTop[key] = y;
      const silent = asLoaded && s.mutedBy.length > 0;
      const row = drawStrip(s, y, {silent, rows, names, pair});
      row.classList.toggle('silent', silent);
      row.nameRow.classList.toggle('silent', silent);
      rowEls[key] = [row, row.nameRow];
      if (pair) {
        rowTop[keyOf(pair)] = y;
        rowEls[keyOf(pair)] = rowEls[key];
      }
      const cy = y + BH / 2;

      // Everything that leaves this strip: sends into the grid and direct
      // outs. Each tap it uses gets a line in the gap under the row, from the
      // tap point to everything fed from it.
      const sends = sendsOf(s)
        .filter(
          (x) => colByKey[x.col] && (x.level > -Infinity || x.col === 'LR'),
        )
        .map((x) => (x.col === 'LR' ? {...x, note: panNote(s, pair)} : x));
      const direct = groupOutputs(
        [s, pair].filter(Boolean).flatMap((x) => outputsByKey[keyOf(x)] ?? []),
      );
      const taps = TAP_ORDER.filter(
        (t) =>
          sends.some((x) => x.on && x.tap === t) ||
          direct.some((g) => g.tap === t),
      );
      const lane = (t) => y + BH + 4 + Math.max(0, taps.indexOf(t)) * 3;
      const band = el(
        'rect',
        {
          x: 0,
          y: y - 3,
          width,
          height: BH + 6,
          fill: '#c6dcff',
          opacity: Object.keys(rowTop).length % 2 ? 0.038 : 0,
          class: 'band',
          'pointer-events': 'none',
        },
        lines,
      );
      rowEls[key].push(band);

      for (const x of sends) {
        const c = colByKey[x.col];
        const reason = blocked(s, x.tap, asLoaded);
        const live = x.on && !reason;
        const t = TAPS[x.tap] ?? TAPS.POST;
        const r = 3 + 9 * faderPos(x.level);
        const path = el(
          'path',
          {
            d: `M${t.x},${cy}V${lane(x.tap)}H${c.x}V${cy}`,
            stroke: t.color,
            class: live ? '' : 'dead',
          },
          overlay,
        );
        const g = el('g', {class: `cell ${live ? '' : 'dead'}`}, rows);
        el(
          'circle',
          {cx: c.x, cy, r, fill: x.on ? t.color : 'none', stroke: t.color},
          g,
        );
        text(g, c.x + r + 3, cy + 3.5, db(x.level), 'cellval');
        if (x.note) text(g, c.x, cy - r - 3, x.note, 'celltap');
        rawFor.set(g, {
          title: `${s.name || key} → ${c.name}: ${db(x.level)} dB, ${t.label}${
            x.on ? '' : ' (send switched off)'
          }${reason ? ` (${reason})` : ''}`,
          raw: x.raw,
          rowKey: key,
        });
        sendEls.push({row: key, col: c.key, live, els: [g, path]});
      }

      // direct outs, two to a line
      let chipX = directX;
      let chipLine = 0;
      for (const grp of direct) {
        const w = chipW(grp);
        if (chipX + w > directX + DIRECT_W && chipX > directX) {
          chipX = directX;
          chipLine++;
        }
        const top = y + 6 + chipLine * 24;
        const t = TAPS[grp.tap] ?? TAPS.POST;
        const live = !blocked(s, grp.tap, asLoaded, grp.followsMute);
        const g = drawChip(rows, chipX, top, w, grp, s, key, live);
        const path = el(
          'path',
          {
            class: live ? '' : 'dead',
            d: `M${grp.tap === 'PRE' ? col.fader.x - GAP / 2 : t.x},${cy}V${lane(grp.tap)}H${chipX - 6}V${top + 9}H${chipX}`,
            stroke: t.color,
          },
          overlay,
        );
        sendEls.push({
          row: key,
          col: `out:${grp.label}`,
          live,
          els: [g, path],
        });
        chipX += w + 6;
      }

      for (const tap of taps) {
        const t = TAPS[tap];
        const markX =
          tap === 'PRE' && !sends.some((x) => x.on && x.tap === 'PRE')
            ? col.fader.x - GAP / 2
            : t.x;
        el(
          'path',
          {
            d: `M${markX - 5},${BH / 2 + 9}h10l-5,-8z`,
            fill: t.color,
            class: 'tapmark',
          },
          row,
        );
      }
      y += PITCH;
    }
    // bracket linked pairs
    for (const s of shown) {
      const a = rowTop[keyOf(s)];
      const b = rowTop[`${s.kind}${s.n + 1}`];
      if (
        s.linked &&
        s.n % 2 &&
        a !== undefined &&
        b !== undefined &&
        a !== b
      ) {
        const x = col.name.x - 6;
        el(
          'path',
          {d: `M${x + 4},${a + 6}H${x}V${b + BH - 6}H${x + 4}`, class: 'link'},
          rows,
        );
      }
    }
  }

  // ---- mix strips: each column ends in the strip that processes its mix,
  // then the outputs it feeds ----
  const busTop = y + 40;
  const fxUnits = [];
  let bottom = busTop;
  for (const c of cols) {
    const s = c.strip;
    const key = keyOf(s);
    const silent = asLoaded && s.mutedBy.length > 0;
    const strip = el(
      'g',
      {
        class: 'row mixstrip',
        transform: `translate(${c.x - BUS_W / 2},${busTop})`,
      },
      rows,
    );
    strip.classList.toggle('silent', silent);
    rowEls[key] = strip;
    const place = {x: 0, w: BUS_W};
    let sy = 0;
    const next = (draw) => {
      const g = el('g', {transform: `translate(0,${sy})`}, strip);
      const h = draw(g);
      if (h) sy += h + 8;
      else g.remove();
    };
    // the mix arrives from the column above
    const sum = el(
      'path',
      {d: `M${c.x - 8},${busTop - 14}h16l-8,11z`, class: 'sum', fill: c.color},
      rows,
    );
    rawFor.set(sum, {title: `${c.name} sums here`, raw: [], col: c.key});
    colEls[c.key].push(sum);

    const nameG = el('g', {}, strip);
    const nameLines = wrap(`${c.label} ${c.name}`.split(' '), 12, ' ');
    nameLines.forEach((l, i) =>
      text(nameG, BUS_W / 2, 12 + i * 14, l, 'mixname'),
    );
    rawFor.set(nameG, {title: c.name, raw: s.raw.config});
    sy = 8 + nameLines.length * 14;
    const wireTop = sy;

    const groups = outGroups(s);
    for (const stage of stages(s)) {
      if (stage === 'dynPre' || stage === 'dynPost')
        next((g) => compBlock(g, place, s, true));
      if (stage === 'insPre' || stage === 'insPost')
        next((g) => {
          insertBlock(g, place, s);
          return BH;
        });
      if (stage === 'eq') next((g) => eqBlock(g, place, s));
      if (stage === 'fader') next((g) => faderBlock(g, place, s, true));
      for (const grp of groups.filter((g) => g.tap === stage)) {
        const live = !blocked(s, stage, asLoaded, grp.followsMute);
        const first = grp.items[0];
        if (first.kind === 'fx') {
          // the FX unit this bus feeds, with a loop back up to its returns
          const f = scene.fx[first.n - 1];
          const lines = fxLines(f).slice(1);
          const h = 22 + lines.length * 11;
          let fxBlock;
          next((g) => {
            fxBlock = block(g, place, {
              cls: 'fxunit',
              title: `FX${f.n} ${FX_NAMES[f.type] ?? f.type}`,
              lines,
              raw: f.raw,
              h,
            });
            return h;
          });
          fxUnits.push({
            n: f.n,
            key,
            silent: !live,
            x: c.x,
            y: busTop + sy - 8,
            block: fxBlock,
          });
          continue;
        }
        const g = drawChip(strip, 0, sy, BUS_W, grp, s, key, live);
        sendEls.push({
          row: key,
          col: `out:${grp.label}`,
          live,
          els: [g],
        });
        sy += 22;
      }
    }
    strip.prepend(
      el(
        'line',
        {x1: BUS_W / 2, x2: BUS_W / 2, y1: wireTop, y2: sy - 8, class: 'wire'},
        strip,
      ),
    );
    // sends into a matrix or the main LR from this mix
    for (const x of sendsOf(s)) {
      if (!x.on || x.level === -Infinity || !colByKey[x.col]) continue;
      const to = colByKey[x.col];
      const g = el('g', {class: 'chip'}, strip);
      el(
        'rect',
        {
          x: 0,
          y: sy,
          width: BUS_W,
          height: 18,
          rx: 9,
          stroke: (TAPS[x.tap] ?? TAPS.POST).color,
        },
        g,
      );
      text(g, 7, sy + 13, `→ ${to.name} ${db(x.level)}`, 'chiptext');
      rawFor.set(g, {title: `${c.name} → ${to.name}`, raw: x.raw, rowKey: key});
      sendEls.push({
        row: key,
        col: x.col,
        live: !blocked(s, x.tap, asLoaded),
        els: [g],
      });
      sy += 22;
    }
    bottom = Math.max(bottom, busTop + sy);
  }

  // each column runs from the header down to its mix strip
  for (const c of cols) {
    const line = el(
      'line',
      {
        x1: c.x,
        x2: c.x,
        y1: gridTop,
        y2: busTop - 4,
        class: 'colline',
        stroke: c.color,
      },
      lines,
    );
    colEls[c.key].push(line);
  }

  // FX loops: from each FX unit down, along the bottom, up the left margin
  // and into its pair of return rows
  fxUnits.forEach((u, i) => {
    const rtnL = `fxrtn${u.n * 2 - 1}`;
    const rtnR = `fxrtn${u.n * 2}`;
    if (rowTop[rtnL] === undefined) return;
    const lx = -20 - i * 12;
    const ly = bottom + 16 + i * 10;
    let d = `M${u.x},${u.y}V${ly}H${lx}V${rowTop[rtnL] + BH / 2}H0`;
    if (rowTop[rtnR] !== undefined) d += `M${lx},${rowTop[rtnR] + BH / 2}H0`;
    const loop = el(
      'path',
      {d, class: `feed loop ${u.silent ? 'dead' : ''}`},
      lines,
    );
    const colKey = `fx${u.n}`;
    colDest[colKey] = [rtnL, rtnR];
    colEls[colKey] = [loop, u.block];
    sendEls.push({
      row: u.key,
      col: colKey,
      live: !u.silent,
      els: [loop, u.block],
    });
  });

  worldSize = {w: width + LOOP_M, h: bottom + 20 + fxUnits.length * 10};
};

// ---- hover tracing ----

let focused = [];
const clearFocus = () => {
  svg.classList.remove('focusing');
  for (const e of focused) e.classList.remove('hl');
  focused = [];
};
const hl = (e) => {
  for (const x of [e ?? []].flat()) {
    x.classList.add('hl');
    focused.push(x);
  }
};
const destKeys = (c) => [colDest[c] ?? []].flat();
// Everything downstream of a strip: its sends and outputs, the mixes they
// feed, and on through those mixes (a bus's FX unit, the returns, the main)
const downstream = (key, seen = new Set()) => {
  if (seen.has(key)) return;
  seen.add(key);
  hl(rowEls[key]);
  for (const s of sendEls) {
    if (s.row !== key) continue;
    s.els.forEach(hl);
    if (!s.live) continue;
    colEls[s.col]?.forEach(hl);
    for (const k of destKeys(s.col)) downstream(k, seen);
  }
};
// a strip: where its signal goes
const focusRow = (key) => {
  clearFocus();
  svg.classList.add('focusing');
  downstream(key);
  // a bus or FX return also shows what feeds it
  const own = Object.keys(colDest).find((c) => destKeys(c).includes(key));
  if (own) focusCol(own, false);
};
// a column: everything that feeds that mix, then where the mix goes
const focusCol = (c, fresh = true) => {
  if (fresh) clearFocus();
  svg.classList.add('focusing');
  colEls[c]?.forEach(hl);
  const visited = new Set();
  function upstream(colKey) {
    if (visited.has(colKey)) return;
    visited.add(colKey);
    colEls[colKey]?.forEach(hl);
    for (const s of sendEls) {
      if (s.col !== colKey) continue;
      s.els.forEach(hl);
      if (!s.live) continue;
      hl(rowEls[s.row]);
      for (const parent of Object.keys(colDest))
        if (destKeys(parent).includes(s.row)) upstream(parent);
    }
  }
  upstream(c);
  const seen = new Set();
  for (const k of destKeys(c)) downstream(k, seen);
};

// What an element traces: 'col:B5' for a mix column, 'row:ch9' for a strip
const targetOf = (t) => {
  const info = rawFor.get(t.closest('.block, .cell, .colhead-g, .sum, .chip'));
  if (info?.col) return `col:${info.col}`;
  const rowKey = info?.rowKey ?? t.closest('.row')?.dataset.key;
  return rowKey ? `row:${rowKey}` : null;
};
const focusOn = (target) => {
  if (!target) clearFocus();
  else if (target.startsWith('col:')) focusCol(target.slice(4));
  else focusRow(target.slice(4));
};

// Hovering traces; clicking pins the trace so you can pan around it. Click
// it again, click empty space or press Escape to let go.
let hovered;
let pinned = null;
const pin = (target) => {
  hovered = null;
  tip.hidden = true;
  pinned = target;
  syncSelection();
  svg.classList.toggle('pinned', !!target);
  focusOn(target);
};
svg.addEventListener('mouseover', (e) => {
  if (drag?.moved || pinned) return;
  const target = targetOf(e.target);
  if (target === hovered) return;
  hovered = target;
  focusOn(target);
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog').open) pin(null);
});

// ---- pan and zoom ----

let worldSize = {w: 2000, h: 1000};
let sticky = {};
const view = {x: 20, y: 20, k: 1};
const apply = () => {
  world.setAttribute(
    'transform',
    `translate(${view.x},${view.y}) scale(${view.k})`,
  );
  svg.classList.toggle('far', view.k < 0.55);
  // keep the headers and names on screen
  const {head, names, headTop} = sticky;
  const dy = Math.max(0, -view.y / view.k - headTop);
  head?.setAttribute('transform', `translate(0,${dy})`);
  head?.classList.toggle('stuck', dy > 0);
  const dx = Math.max(0, -view.x / view.k - LOOP_M);
  names?.setAttribute('transform', `translate(${dx},0)`);
};
// Start at reading size, top left
const home = () => {
  Object.assign(view, {x: 10, y: 10, k: 1});
  apply();
};
const zoomAt = (px, py, factor) => {
  const k = Math.max(0.05, Math.min(8, view.k * factor));
  view.x = px - ((px - view.x) * k) / view.k;
  view.y = py - ((py - view.y) * k) / view.k;
  view.k = k;
  apply();
};
const fit = (whole = false) => {
  const kw = (svg.clientWidth - 40) / worldSize.w;
  const kh = (svg.clientHeight - 40) / worldSize.h;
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
    tip.hidden = true;
    if (e.ctrlKey || e.metaKey) {
      zoomAt(
        e.clientX,
        e.clientY - svg.getBoundingClientRect().top,
        Math.exp(-e.deltaY * 0.01),
      );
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
  drag = {
    x: e.clientX - view.x,
    y: e.clientY - view.y,
    x0: e.clientX,
    y0: e.clientY,
    target: e.target,
  };
});
svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  // capture only once it's really a drag, so a click still lands on its target
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 4) {
    drag.moved = true;
    svg.setPointerCapture(e.pointerId);
  }
  if (drag.moved) {
    view.x = e.clientX - drag.x;
    view.y = e.clientY - drag.y;
    apply();
  }
});
svg.addEventListener('pointercancel', () => {
  drag = null;
});
svg.addEventListener('pointerup', () => {
  if (drag && !drag.moved) {
    const target = targetOf(drag.target);
    pin(target === pinned ? null : target);
  }
  drag = null;
});
svg.addEventListener('dblclick', (e) =>
  zoomAt(e.clientX, e.clientY - svg.getBoundingClientRect().top, 2),
);

// ---- tooltip: the scene lines behind a block ----

svg.addEventListener('mousemove', (e) => {
  const info =
    !drag && rawFor.get(e.target.closest('.block, .cell, .sum, .chip'));
  if (!info) {
    tip.hidden = true;
    return;
  }
  tip.hidden = false;
  tip.replaceChildren();
  const h = document.createElement('b');
  h.textContent = info.title;
  tip.append(h);
  if (info.description) add(tip, 'div', info.description);
  if (info.raw.length && ($('raw').checked || e.shiftKey)) {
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
  if (!pinned) clearFocus();
});

// ---- loading ----

const redraw = () => {
  draw();
  // rows need their key for hover; set after drawing so draw stays simple
  for (const [key, row] of Object.entries(rowEls)) {
    for (const r of [row].flat()) r.dataset.key ??= key;
  }
  apply();
  hovered = null;
  if (pinned) focusOn(pinned);
};

const show = (name, txt) => {
  const parsed = parseScene(txt);
  if (parsed.outputs.some((o) => !TAP_STYLE[o.tap]))
    throw Error('Unsupported output tap');
  pin(null);
  params.scene = name;
  scene = parsed;
  populate();
  redraw();
};

const $ = (id) => document.getElementById(id);
const sheet = document.querySelector('main');
const add = (parent, tag, label, cls = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = label;
  parent.append(node);
  return node;
};
for (const t of Object.values(TAP_STYLE))
  add(document.querySelector('footer'), 'span', t.label).style.setProperty(
    '--color',
    t.color,
  );

const label = (s) =>
  s.kind === 'main'
    ? s.name
    : {ch: 'Ch', auxin: 'Aux', fxrtn: 'Return', bus: 'Bus', mtx: 'Matrix'}[
        s.kind
      ] +
      ' ' +
      s.n +
      ' · ' +
      (s.name || 'Unnamed');
let strips, checks;
function populate() {
  strips = [
    ...scene.channels,
    ...scene.auxins,
    ...scene.fxrtns,
    ...scene.mains,
    ...scene.buses,
    ...scene.matrices,
  ];
  $('pick').replaceChildren(new Option('Trace a strip…', ''));
  for (const s of strips)
    if (!params.hideUnused || !isUnused(s) || s.kind === 'main')
      $('pick').add(new Option(label(s), keyOf(s)));
  checks = auxChecks(scene);
  $('checks').title =
    'Cycle through channels that differ from the church Aux Mix baseline';
  $('checks').hidden = !checks.length;
  $('checks').textContent = checks.length + ' Aux deviations';
}
function chain(s, tap = 'POST') {
  const p = s.preamp;
  const d = s.dyn;
  const comp = d?.on
    ? 'Comp ' +
      d.ratio +
      ':1 at ' +
      db(d.thr) +
      ' dB' +
      (d.gain ? ' · makeup ' + db(d.gain) + ' dB' : '')
    : '';
  const names = {
    input: [
      s.headamp && 'Gain ' + db(s.headamp.gain) + ' dB',
      p?.trim && 'Trim ' + db(p.trim) + ' dB',
      p?.invert && 'Invert',
      p?.lcOn && 'Low cut ' + hz(p.lcFreq) + ' Hz',
      s.delay?.on && 'Delay ' + s.delay.ms + ' ms',
    ]
      .filter(Boolean)
      .join(' · '),
    gate: s.gate?.on ? s.gate.mode + ' ' + db(s.gate.thr) + ' dB' : '',
    insPre: s.insert?.sel,
    insPost: s.insert?.sel,
    dynPre: comp,
    dynPost: comp,
    eq: 'EQ',
    fader: 'Fader ' + db(s.mix.fader) + ' dB',
  };
  const seq = stages(s);
  return seq
    .slice(0, seq.indexOf(tap))
    .map((k) => names[k])
    .filter(Boolean);
}
function renderSheet(start) {
  sheet.replaceChildren();
  sheet.scrollTop = 0;
  const loaded = params.mutes === 'As loaded';
  const mixes = Object.fromEntries(
    gridColumns(scene).map((c) => [c.key, c.strip]),
  );
  const bySource = Object.groupBy(scene.outputs, (o) => keyOf(o.source));
  const outputs = (s) => groupOutputs(bySource[keyOf(s)] ?? []);
  add(sheet, 'h1', label(start));
  add(
    sheet,
    'p',
    [
      params.scene,
      start.sourceLabel,
      loaded ? 'Saved mutes' : 'Ignoring mutes',
      start.mutedBy.length
        ? 'Saved mute sources · ' + start.mutedBy.join(', ')
        : 'Saved unmuted',
    ].join('   /   '),
  );
  if (checks.includes(start)) {
    const send = start.sends[4];
    const expected =
      db(auxLevel(start.name)) +
      (start.name.toLowerCase() === 'crowd mic'
        ? ' dB pre fader'
        : ' dB post fader');
    add(
      sheet,
      'p',
      'Aux Mix differs from the church baseline. Expected ' +
        expected +
        ', found ' +
        (send?.on ? db(send.level) + ' dB ' + send.tap : 'send off') +
        '.',
      'warning',
    );
  }
  const strip = add(sheet, 'div', '', 'chain');
  for (const step of chain(start)) add(strip, 'b', step);
  const follows = new Set(),
    independent = new Set();
  function impact(tap, name) {
    (tap === 'POST' || tap === 'GRP' ? follows : independent).add(name);
  }
  for (const x of sendsOf(start))
    if (x.on && mixes[x.col] && (isFinite(x.level) || x.col === 'LR'))
      impact(x.tap, mixes[x.col].name || x.col);
  for (const g of outputs(start)) impact(g.tap, g.label);
  for (const [items, caption] of [
    [follows, 'Fader controls'],
    [independent, 'Independent of fader'],
  ]) {
    if (!items.size) continue;
    const p = add(sheet, 'div', '', 'impact');
    add(p, 'b', caption);
    p.append([...items].join('  ·  '));
  }
  const partners = new Map();
  const pending = new Set([start]);
  for (const s of pending) {
    if (s !== start) {
      const pair = partners.get(s);
      add(
        sheet,
        'h2',
        pair
          ? `Returns ${s.n} + ${pair.n} · ${pairLabel(s.name, pair.name)}`
          : label(s),
      );
      add(sheet, 'p', chain(s).join(' → '));
    }
    const head = add(sheet, 'div', '', 'route head');
    for (const x of [
      'Branch point',
      'Destination',
      'Processing to output',
      'Output / next step',
    ])
      add(head, 'span', x);
    let count = 0;
    function branch(tap, amount, dest, processing, end, stop, outputTap) {
      count++;
      const row = add(sheet, 'div', '', 'route');
      const style = TAP_STYLE[tap];
      row.style.setProperty('--color', style?.color || '#fff');
      const first = add(row, 'strong', style?.label || tap);
      add(first, 'small', amount);
      add(row, 'b', dest);
      const via = add(row, 'div', processing || 'No further processing');
      if (stop) add(via, 'em', ' · ' + stop);
      const last = add(row, 'div', end);
      if (outputTap)
        add(last, 'small', TAP_STYLE[outputTap]?.label || outputTap);
    }
    function emit(m, x, groups) {
      const direct = !x;
      const tap = x?.tap ?? groups[0].tap;
      const endTap = groups[0].tap;
      const stop =
        (!direct && (!x.on ? 'Send off' : blocked(s, tap, loaded))) ||
        blocked(m, endTap, loaded, groups[0].followsMute);
      const amount = direct
        ? tap === 'POST'
          ? 'Follows fader'
          : groups[0].followsMute
            ? 'Follows mute only'
            : 'Bypasses mute & fader'
        : x.col === 'LR'
          ? 'Main pan · ' +
            (partners.has(s)
              ? pan(s.mix.pan) + ' / ' + pan(partners.get(s).mix.pan)
              : pan(s.mix.pan))
          : db(x.level) + ' dB send';
      const unit = groups[0].items[0];
      const steps = direct ? chain(s, tap) : chain(m, endTap);
      let end = groups
        .map(
          (g) =>
            g.label +
            (g.items[0].via ? ' via ' + g.items[0].via : '') +
            (g.items[0].invert ? ' · inverted' : '') +
            (g.items[0].delay ? ' · ' + g.items[0].delay + ' ms' : ''),
        )
        .join(', ');
      if (unit.kind === 'fx') {
        steps.push(
          end +
            ' · ' +
            fxLines(scene.fx[unit.n - 1])
              .slice(1, 3)
              .join(' · '),
        );
        end = 'Returns ' + (2 * unit.n - 1) + ' + ' + 2 * unit.n;
        if (!stop) {
          const [left, right] = scene.fxrtns.slice(2 * unit.n - 2, 2 * unit.n);
          if (left && right) {
            pending.add(left);
            if (
              left.linked &&
              sameProcessing(left, right) &&
              !outputs(left).length &&
              !outputs(right).length
            )
              partners.set(left, right);
            else pending.add(right);
          }
        }
      }
      branch(
        tap,
        amount,
        direct ? 'Direct out' : label(m),
        steps.join(' → '),
        end,
        stop,
        direct ? null : endTap,
      );
    }
    for (const tap of TAP_ORDER) {
      const direct = outputs(s).filter((g) => g.tap === tap);
      for (const group of Object.values(
        Object.groupBy(direct, (g) =>
          g.items[0].kind === 'fx' ? g.label : String(g.followsMute),
        ),
      ))
        emit(s, null, group);
      for (const x of sendsOf(s).filter(
        (x) =>
          x.tap === tap &&
          mixes[x.col] &&
          (isFinite(x.level) || x.col === 'LR'),
      )) {
        const m = mixes[x.col];
        const out = outputs(m);
        for (const group of Object.values(
          Object.groupBy(out, (g) =>
            g.items[0].kind === 'fx' ? g.label : g.tap + g.followsMute,
          ),
        ))
          emit(m, x, group);
        const onward = sendsOf(m).some((y) => y.on && isFinite(y.level));
        if (!out.length || onward) {
          const stop = !x.on ? 'Send off' : blocked(s, tap, loaded);
          branch(
            tap,
            db(x.level) + ' dB',
            label(m),
            '',
            onward ? 'See mix below' : 'No mapped output',
            stop,
          );
          if (onward && !stop) pending.add(m);
        }
      }
    }
    if (!count) add(sheet, 'p', 'No mapped outputs or finite sends.');
  }
  add(
    sheet,
    'p',
    'Each row starts at the indicated tap on the strip above. Later stages on that strip are skipped. Dimming and mute checks describe saved settings, not live audio.',
  );
}
function syncSelection() {
  const key = pinned?.startsWith('col:')
    ? destKeys(pinned.slice(4))[0]
    : pinned?.slice(4);
  $('pick').value = key || '';
  $('trace').disabled = !key;
  $('clear').hidden = !key;
  if (!key) sheet.hidden = true;

  svg.toggleAttribute('hidden', !sheet.hidden);
  $('trace').textContent = sheet.hidden ? 'Signal path' : 'Board';
  if (!sheet.hidden) renderSheet(strips.find((s) => keyOf(s) === key));
}
$('trace').onclick = () => {
  sheet.hidden = !sheet.hidden;
  syncSelection();
};
$('clear').onclick = () => pin(null);
$('pick').onchange = (e) => {
  const key = e.target.value;
  if (!key) return pin(null);
  sheet.hidden = false;
  pin('row:' + key);
};
$('mode').onchange = (e) => {
  params.mutes = e.target.value;
  redraw();
  syncSelection();
};
$('guide').onclick = () => document.querySelector('dialog').showModal();
$('unused').onchange = (e) => {
  pin(null);
  params.hideUnused = !e.target.checked;
  populate();
  redraw();
  fit();
};
$('checks').onclick = () => {
  sheet.hidden = false;
  const current = checks.findIndex((s) => keyOf(s) === $('pick').value);
  pin('row:' + keyOf(checks[(current + 1) % checks.length]));
};
for (const [id, fn] of Object.entries({
  width: () => fit(),
  all: () => fit(true),
  home,
  minus: () => zoomAt(svg.clientWidth / 2, svg.clientHeight / 2, 0.8),
  plus: () => zoomAt(svg.clientWidth / 2, svg.clientHeight / 2, 1.25),
})) {
  $(id).onclick = () => {
    sheet.hidden = true;
    syncSelection();
    fn();
  };
}
let request = 0;
let shown = $('file').options[0];
async function load(name, file) {
  const id = ++request;
  try {
    const response = file || (await fetch(name));
    if (!file && !response.ok) throw Error(response.status);
    const txt = await response.text();
    if (id !== request) return;
    show(name, txt);
    $('file').querySelector('[data-drop]')?.remove();
    if (file) {
      shown = new Option(name, '');
      shown.dataset.drop = '';
      $('file').add(shown);
    } else {
      shown = [...$('file').options].find((o) => o.value === name);
    }
    shown.selected = true;
    $('status').textContent = '';
    fit();
  } catch (err) {
    if (id !== request) return;
    console.error(err);
    $('status').textContent = 'Could not open scene';
    shown.selected = true;
  }
}
$('file').onchange = (e) => load(e.target.value);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) load(file.name, file);
});
await load(params.scene);
