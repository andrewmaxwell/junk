import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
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
  OFF: '#444',
  RD: '#e5484d',
  GN: '#46a758',
  YE: '#f5d90a',
  BL: '#3e63dd',
  MG: '#d6409f',
  CY: '#05a2c2',
  WH: '#e8e8e8',
};

// ---- layout ----

const COLS = [
  ['source', 84],
  ['name', 150],
  ['preamp', 104],
  ['gate', 112],
  ['insPre', 56],
  ['dynPre', 130],
  ['eq', 150],
  ['dynPost', 130],
  ['insPost', 56],
  ['fader', 100],
  ['out', 100],
];
const GAP = 14;
const BH = 54; // block height
const PITCH = 64; // row spacing
const col = {};
{
  let x = 0;
  for (const [name, w] of COLS) {
    col[name] = {x, w};
    x += w + GAP;
  }
}
const WIDTH = col.out.x + col.out.w;
const HEADERS = {
  source: 'Source',
  name: 'Strip',
  preamp: 'Preamp',
  gate: 'Gate',
  insPre: 'Insert',
  dynPre: 'Comp (pre EQ)',
  eq: 'EQ',
  dynPost: 'Comp (post EQ)',
  insPost: 'Insert',
  fader: 'Mute · fader',
  out: 'Main',
};

const rawFor = new WeakMap(); // block element → scene lines it came from

const block = (row, c, {cls = '', title, lines = [], raw = [], off}) => {
  const {x, w} = col[c];
  const g = el(
    'g',
    {class: `block ${cls} ${off ? 'off' : ''}`, transform: `translate(${x},0)`},
    row,
  );
  el('rect', {width: w, height: BH, rx: 5}, g);
  text(g, 8, 15, title, 'title');
  lines.forEach((l, i) => text(g, 8, 28 + i * 11, l, 'detail'));
  rawFor.set(g, {title, raw});
  return g;
};

const eqCurve = (g, w, bands, on) => {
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
  let d = '';
  for (let i = 0; i <= 80; i++) {
    const f = 10 ** (lo + ((hi - lo) * i) / 80);
    d += `${i ? 'L' : 'M'}${fx(f).toFixed(1)},${fy(eqDb(bands, f)).toFixed(1)}`;
  }
  el('path', {d, class: on ? 'curve' : 'curve off'}, g);
  for (const b of bands) {
    if (b.type === 'LCut' || b.type === 'HCut' || b.gain !== 0) {
      el('circle', {cx: fx(b.freq), cy: fy(eqDb(bands, b.freq)), r: 2}, g);
    }
  }
};

const isUnused = (s) => !s.name.trim() || /do not use/i.test(s.name);

const drawStrip = (parent, s, y, scene) => {
  const row = el('g', {class: 'row', transform: `translate(0,${y})`}, parent);
  const cy = BH / 2;

  // the signal wire behind the blocks, dashed after a muted fader
  const faderMid = col.fader.x + col.fader.w / 2;
  el(
    'line',
    {x1: col.source.x, x2: faderMid, y1: cy, y2: cy, class: 'wire'},
    row,
  );
  el(
    'line',
    {
      x1: faderMid,
      x2: WIDTH,
      y1: cy,
      y2: cy,
      class: `wire ${s.mix.on ? '' : 'muted'}`,
    },
    row,
  );

  // source: the input jack and its head amp
  const ha = s.headamp;
  block(row, 'source', {
    cls: 'source',
    title: s.sourceLabel,
    lines: ha
      ? [`${db(ha.gain)} dB`, ha.phantom ? '+48V' : '']
      : s.kind === 'fxrtn'
        ? [scene.fx[Math.ceil(s.n / 2) - 1].type ?? '']
        : [],
    raw: ha?.raw ?? [],
  });

  // name, color, groups
  const name = block(row, 'name', {
    cls: 'name',
    title: `${s.n} ${s.name || '(blank)'}`,
    lines: [
      [
        s.dca?.length && `DCA ${s.dca.join(',')}`,
        s.muteGroups?.length && `mute grp ${s.muteGroups.join(',')}`,
      ]
        .filter(Boolean)
        .join(' · '),
      [
        s.delay?.on && `delay ${ms(s.delay.ms)} ms`,
        s.automix && s.automix.group !== 'OFF' && `automix ${s.automix.group}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    raw: s.raw.config,
  });
  el(
    'rect',
    {
      width: 5,
      height: BH,
      rx: 2,
      fill: COLORS[s.color.replace(/i$/, '')] ?? '#444',
      class: 'swatch',
    },
    name,
  );
  text(name, 8, 40, s.name || `${s.kind} ${s.n}`, 'far-label');

  // preamp: trim, polarity and the low cut
  const p = s.preamp;
  if (p) {
    block(row, 'preamp', {
      cls: 'preamp',
      title: p.lcOn
        ? `Low cut ${hz(p.lcFreq)} Hz`
        : p.trim
          ? `Trim ${db(p.trim)} dB`
          : 'Preamp',
      lines: [
        p.lcOn ? `${p.lcSlope} dB/oct` : p.lcOn === false ? 'low cut off' : '',
        p.lcOn && p.trim ? `trim ${db(p.trim)} dB` : '',
        p.invert ? 'ø inverted' : '',
      ].filter(Boolean),
      off: !p.lcOn && !p.trim && !p.invert,
      raw: s.raw.preamp,
    });
  }

  const g = s.gate;
  if (g) {
    block(row, 'gate', {
      cls: 'gate',
      title: g.on ? g.mode : `${g.mode} off`,
      lines: [
        `${db(g.thr)} dB · range ${g.range}`,
        `A ${ms(g.attack)} H ${ms(g.hold)} R ${ms(g.release)}`,
        g.filter.on ? `key filter ${g.filter.type} ${hz(g.filter.freq)}` : '',
      ],
      off: !g.on,
      raw: s.raw.gate,
    });
  }

  const d = s.dyn;
  if (d) {
    block(row, d.pos === 'PRE' ? 'dynPre' : 'dynPost', {
      cls: 'dyn',
      title: `${d.mode === 'COMP' ? 'Comp' : 'Expander'}${d.on ? '' : ' off'}`,
      lines: [
        `${db(d.thr)} dB · ${d.ratio}:1 · knee ${d.knee}`,
        `A ${ms(d.attack)} H ${ms(d.hold)} R ${ms(d.release)} ${d.det}`,
        [
          d.gain && `gain ${db(d.gain)}`,
          d.mix !== 100 && `mix ${d.mix}%`,
          d.auto && 'auto',
          d.filter.on && `key ${d.filter.type} ${hz(d.filter.freq)}`,
        ]
          .filter(Boolean)
          .join(' · '),
      ],
      off: !d.on,
      raw: s.raw.dyn,
    });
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

  if (s.eq) {
    const e = block(row, 'eq', {
      cls: 'eq',
      title: s.eq.on ? 'EQ' : 'EQ off',
      off: !s.eq.on,
      raw: s.raw.eq,
    });
    eqCurve(e, col.eq.w, s.eq.bands, s.eq.on);
  }

  const m = s.mix;
  const f = block(row, 'fader', {
    cls: `fader ${m.on ? 'live' : 'mute'}`,
    title: m.on ? 'On' : 'Muted',
    lines: [`fader ${db(m.fader)} dB`],
    raw: s.raw.mix,
  });
  el(
    'rect',
    {x: 8, y: 36, width: col.fader.w - 16, height: 6, class: 'track'},
    f,
  );
  el(
    'rect',
    {
      x: 8,
      y: 36,
      width: (col.fader.w - 16) * faderPos(m.fader),
      height: 6,
      class: 'level',
    },
    f,
  );

  block(row, 'out', {
    cls: 'out',
    title: m.lr ? `LR · ${pan(m.pan)}` : 'LR off',
    lines: [m.mono ? `mono ${db(m.monoLevel)}` : 'mono off'],
    off: !m.lr && !m.mono,
    raw: s.raw.mix,
  });

  return row;
};

// ---- scene drawing ----

let scene;
const params = {scene: 'master.scn', hideUnused: true};

const draw = () => {
  world.replaceChildren();
  let y = 0;
  text(world, 0, y + 24, params.scene, 'heading');
  text(
    world,
    WIDTH,
    y + 24,
    scene.header.match(/"([^"]*)"/)?.[1] ?? '',
    'heading right',
  );
  y += 50;
  for (const [c, label] of Object.entries(HEADERS)) {
    text(world, col[c].x + 2, y, label, 'colhead');
  }
  y += 14;

  const sections = [
    ['Input channels', scene.channels],
    ['Aux inputs', scene.auxins],
    ['FX returns', scene.fxrtns],
  ];
  for (const [label, strips] of sections) {
    y += 20;
    text(world, 0, y, label, 'section');
    y += 14;
    const rows = {};
    for (const s of strips) {
      if (params.hideUnused && isUnused(s)) continue;
      rows[s.n] = y;
      drawStrip(world, s, y, scene);
      y += PITCH;
    }
    // bracket linked pairs
    for (const s of strips) {
      if (
        s.linked &&
        s.n % 2 &&
        rows[s.n] !== undefined &&
        rows[s.n + 1] !== undefined
      ) {
        const x = col.name.x - 6;
        el(
          'path',
          {
            d: `M${x + 4},${rows[s.n] + 6}H${x}V${rows[s.n + 1] + BH - 6}H${x + 4}`,
            class: 'link',
          },
          world,
        );
      }
    }
  }
  worldSize = {w: WIDTH, h: y};
};

// ---- pan and zoom ----

let worldSize = {w: WIDTH, h: 1000};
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
  const b = !drag && e.target.closest('.block');
  const info = b && rawFor.get(b);
  if (!info?.raw.length) {
    tip.hidden = true;
    return;
  }
  tip.hidden = false;
  tip.innerHTML = '';
  const h = document.createElement('b');
  h.textContent = info.title;
  const pre = document.createElement('pre');
  pre.textContent = info.raw.join('\n');
  tip.append(h, pre);
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(e.clientX + 14, innerWidth - r.width - 8)}px`;
  tip.style.top = `${Math.min(e.clientY + 14, innerHeight - r.height - 8)}px`;
});
svg.addEventListener('mouseleave', () => (tip.hidden = true));

// ---- loading ----

const show = (name, txt) => {
  params.scene = name;
  scene = parseScene(txt);
  window.scene = scene; // for poking at in the console
  draw();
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
gui.add(params, 'hideUnused').name('Hide unused').onChange(draw);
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
