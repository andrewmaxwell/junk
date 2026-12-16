/* Living room home theater model: geometry, scoring and optimizer.
   Pure functions, no DOM. Units are inches. Coordinates follow room.json:
   x from Wall D (left), y from Wall A (screen), z up. Used by precompute.js and the tests; the page reads results.json. */
const SOUND = 13504,
  D2R = Math.PI / 180,
  R2D = 180 / Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const over = (v, lo, hi) => (v < lo ? lo - v : v > hi ? v - hi : 0);
const rect = (x0, y0, x1, y1, h, kind, label) => ({
  x0: Math.min(x0, x1),
  y0: Math.min(y0, y1),
  x1: Math.max(x0, x1),
  y1: Math.max(y0, y1),
  h,
  kind,
  label,
});
const rectC = (cx, cy, w, d, h, kind, label) =>
  rect(cx - w / 2, cy - d / 2, cx + w / 2, cy + d / 2, h, kind, label);
const distRect = (x, y, r) =>
  Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.y0 - y, 0, y - r.y1));
function distSeg(px, py, s) {
  const [ax, ay, bx, by] = s,
    vx = bx - ax,
    vy = by - ay;
  const t = clamp(
    ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1),
    0,
    1,
  );
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}
const screenSize = (diag) => {
  const k = diag / Math.hypot(16, 9);
  return {w: 16 * k, h: 9 * k};
};
const op = (R, id) => R.openings.find((o) => o.id === id);
const insideObs = (x, y, o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1;

// ---------- Frames: the theater is laid out in a local frame (screen at local y = 0, viewer facing -y, x to the viewer's right),
// placed in the real room by a rotation. orient: wall the screen is on (A, B, C, D) or 'BC' for across the B/C corner.
const WALLN = {A: [0, 1], B: [-1, 0], C: [0, -1], D: [1, 0]};
function frameFor(R, orient, dg) {
  const {w: W, d: D} = R.room,
    s = Math.SQRT1_2;
  let r, b, O;
  dg = dg || 70;
  if (orient === 'B') {
    r = [0, 1];
    b = [-1, 0];
    O = [W, 0];
  } else if (orient === 'C') {
    r = [-1, 0];
    b = [0, -1];
    O = [W, D];
  } else if (orient === 'D') {
    r = [0, -1];
    b = [1, 0];
    O = [0, D];
  } else if (orient === 'BC') {
    r = [-s, s];
    b = [-s, -s];
    O = [W - dg * s, D - dg * s];
  } else {
    r = [1, 0];
    b = [0, 1];
    O = [0, 0];
    orient = 'A';
  }
  const loc = (X, Y) => [
    (X - O[0]) * r[0] + (Y - O[1]) * r[1],
    (X - O[0]) * b[0] + (Y - O[1]) * b[1],
  ];
  const cs = [
      [0, 0],
      [W, 0],
      [W, D],
      [0, D],
    ].map((c) => loc(c[0], c[1])),
    mx = Math.min(...cs.map((c) => c[0]));
  O = [O[0] + mx * r[0], O[1] + mx * r[1]];
  return {
    orient,
    r,
    b,
    O,
    wl: Math.max(...cs.map((c) => c[0])) - mx,
    dl: Math.max(...cs.map((c) => c[1])),
    dg: orient === 'BC' ? dg : 0,
  };
}
const toR = (F, x, y) => [
  F.O[0] + x * F.r[0] + y * F.b[0],
  F.O[1] + x * F.r[1] + y * F.b[1],
];
const toL = (F, X, Y) => {
  const dx = X - F.O[0],
    dy = Y - F.O[1];
  return [dx * F.r[0] + dy * F.r[1], dx * F.b[0] + dy * F.b[1]];
};
const dirR = (F, vx, vy) => [
  vx * F.r[0] + vy * F.b[0],
  vx * F.r[1] + vy * F.b[1],
];
const dirL = (F, vx, vy) => [
  vx * F.r[0] + vy * F.r[1],
  vx * F.b[0] + vy * F.b[1],
];
const pR = (F, P) => {
  const q = toR(F, P.x, P.y);
  return Object.assign({}, P, {x: q[0], y: q[1]});
};
const polyR = (F, r) => rectPoly(r).map((c) => toR(F, c[0], c[1]));
const rectPoly = (r) => [
  [r.x0, r.y0],
  [r.x1, r.y0],
  [r.x1, r.y1],
  [r.x0, r.y1],
];
function raycast(R, X, Y, dx, dy) {
  const {w: W, d: D} = R.room;
  let best = null;
  const hit = (t, wall) => {
    if (t > 1e-6 && (!best || t < best.t)) best = {t, wall};
  };
  if (dy < -1e-9) hit(-Y / dy, 'A');
  if (dy > 1e-9) hit((D - Y) / dy, 'C');
  if (dx < -1e-9) hit(-X / dx, 'D');
  if (dx > 1e-9) hit((W - X) / dx, 'B');
  if (!best) best = {t: 0, wall: 'A'};
  best.x = X + dx * best.t;
  best.y = Y + dy * best.t;
  best.along = best.wall === 'A' || best.wall === 'C' ? best.x : best.y;
  return best;
}
function inRoomOut(R, pts) {
  const {w: W, d: D} = R.room;
  let o = 0;
  for (const [X, Y] of pts)
    o = Math.max(
      o,
      Math.max(0, -X) +
        Math.max(0, X - W) +
        Math.max(0, -Y) +
        Math.max(0, Y - D),
    );
  return o;
}
function clipArea(P, Q) {
  let out = P;
  for (let i = 0; i < Q.length && out.length; i++) {
    const a = Q[i],
      b = Q[(i + 1) % Q.length],
      inp = out;
    out = [];
    const side = (p) =>
      (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j],
        q = inp[(j + 1) % inp.length],
        sp = side(p),
        sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  let A = 0;
  for (let i = 0; i < out.length; i++) {
    const p = out[i],
      q = out[(i + 1) % out.length];
    A += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(A) / 2;
}

function wallSegments(R) {
  const {w: W, d: D} = R.room,
    b = op(R, 'doorB'),
    c = op(R, 'doorC');
  return [
    [0, 0, W, 0],
    [0, 0, 0, D],
    [W, 0, W, b.from],
    [W, b.to, W, D],
    [0, D, c.from, D],
    [c.to, D, W, D],
  ];
}
// Is a wall-mounted point (on wall, at height z) on solid wall?
function solidAt(R, wall, along, z) {
  for (const o of R.openings)
    if (
      o.wall === wall &&
      along > o.from - 6 &&
      along < o.to + 6 &&
      z > o.z0 - 6 &&
      z < o.z1 + 6
    )
      return false;
  return true;
}

function installedListener(R) {
  return {
    x: R.couch.current.x + (R.listener.mlpFromCouchLeft ?? couchWidth(R) / 2),
    y: R.couch.current.backY - R.listener.earFromCouchBack,
    z: R.listener.earZ,
  };
}

function angles(E, P) {
  const dx = P.x - E.x,
    dy = E.y - P.y,
    dz = P.z - E.z,
    hd = Math.hypot(dx, dy);
  return {
    az: Math.atan2(dx, dy) * R2D,
    el: Math.atan2(dz, hd) * R2D,
    dist: Math.hypot(hd, dz),
  };
}

// Your seat: inches from the couch's left end (chaise on the right). The optimizer may move it within listener.mainSeatRange.
const seatAt = (R, p) =>
  p.seatAt ?? R.listener.mlpFromCouchLeft ?? couchWidth(R) / 2;
function couchGeom(R, x, backY, side, mainAt = couchWidth(R) / 2) {
  const c = R.couch,
    mw = c.main.w,
    md = c.main.d,
    cw = c.chaise.w,
    cl = c.chaise.len,
    Ls = R.listener;
  const mainX0 = side === 'right' ? x : x + cw,
    chX0 = side === 'right' ? x + mw : x;
  const rects = [
    rect(mainX0, backY - md, mainX0 + mw, backY, c.backH, 'couch', 'Couch'),
    rect(chX0, backY - cl, chX0 + cw, backY, c.backH, 'couch', 'Chaise'),
  ];
  const earY = backY - Ls.earFromCouchBack,
    n = Ls.samples || 11,
    tot = mw + cw,
    seats = [];
  const spot = (sx, label) => {
    const onCh = sx >= chX0 && sx <= chX0 + cw;
    return {
      label,
      x: sx,
      y: earY,
      z: Ls.earZ,
      front: onCh ? [sx, backY - cl - 7] : [sx, backY - md - 7],
    };
  };
  // listening spots sampled evenly along the whole couch, plus your seat, in order from the left
  for (let i = 0; i < n; i++)
    seats.push(
      spot(
        x + 6 + (tot - 12) * (n === 1 ? 0.5 : i / (n - 1)),
        'Spot ' + (i + 1),
      ),
    );
  const you = spot(x + mainAt, 'Your seat');
  you.main = true;
  seats.push(you);
  seats.sort((a, b) => a.x - b.x);
  const ref = seats.indexOf(you),
    mid = [x + tot / 2, earY];
  return {
    rects,
    seats,
    ref,
    mid,
    mainX0,
    chX0,
    front: backY - md,
    backY,
  };
}

// ---------- Build a layout from parameters ----------
// p: cx, zb, ty, legs(0 std,1 no legs,2 low bench), couchX, backY, side, lrHalf, lrY, ottGap, ottOff, pz, py,
//    mount: 'current' | 'auto'
const couchWidth = (R) => R.couch.main.w + R.couch.chaise.w;
function build(R, disp, p) {
  const H = R.room.h,
    S = R.speakers,
    F = frameFor(R, p.orient || 'A', p.dg),
    W = F.wl,
    D = F.dl;
  const L = {
    disp,
    p,
    F,
    W,
    D,
    H,
    obstacles: [],
    spk: {},
    issues: [],
    notes: [],
  };
  if (F.orient === 'BC' && disp.kind === 'ust')
    L.issues.push({
      cat: 'fit',
      pen: 40,
      hard: true,
      msg: 'A fixed ALR screen needs a flat wall, not a corner.',
    });
  // symmetric front: the screen, center, fronts and front heights center on the wall (or on the corner, for BC)
  if (R.symmetricFront && p.mount !== 'current') {
    p = {...p, cx: F.orient === 'BC' ? toL(F, R.room.w, R.room.d)[0] : W / 2};
    L.p = p;
  }
  // R2 fixed on the console's open shelf (a display can ask for it)
  if (disp.centerOnShelf && p.mount !== 'current') {
    p = {...p, shelfC: 1};
    L.p = p;
  }
  // R5s spaced so they make an equilateral triangle with your seat (±30°), centered on the screen
  if (R.equilateralFronts && p.mount !== 'current') {
    const g = couchGeom(R, p.couchX, p.backY, p.side, seatAt(R, p)),
      depth = g.seats[g.ref].y - p.lrY;
    p = {...p, lrHalf: depth * Math.tan(Math.PI / 6)};
    L.p = p;
  }
  if (p.cxOff != null) {
    const g = couchGeom(R, p.couchX, p.backY, p.side, seatAt(R, p)),
      m = g.seats[g.ref];
    p = Object.assign({}, p, {cx: m.x + p.cxOff});
    L.p = p;
  }
  const scr =
    disp.kind === 'tv' ? {w: disp.w, h: disp.h} : screenSize(disp.diag);
  const conH = [
    R.console.h,
    R.console.h - R.console.legs,
    R.console.lowBenchH || 10,
  ][p.legs || 0];
  if (disp.kind === 'tv' && p.ty == null)
    p = Object.assign({}, p, {ty: (disp.tyRange || [24])[0]});
  const screenY = disp.kind === 'tv' ? p.ty : 1.5;
  let zb = p.zb,
    conD = R.console.d,
    cY;
  if (disp.kind === 'ust') {
    const u = {body: disp.body || R.projector.ust.body},
      gap =
        disp.backGap != null
          ? disp.backGap
          : R.projector.ust.backGapRatio * scr.w;
    const riser = p.shelfC ? 0 : Math.max(0, S.C.h + 1.5 - u.body.h),
      top = conH + riser + u.body.h;
    zb =
      top +
      (disp.offset != null ? disp.offset : R.projector.ust.offsetFrac * scr.h);
    conD = Math.max(
      R.console.d,
      gap + u.body.d + 1 + (p.shelfC === 2 ? S.C.d + 1 : 0),
    );
    L.proj = {
      kind: 'ust',
      x: p.cx,
      y: screenY + gap + u.body.d / 2,
      z: conH + riser + u.body.h / 2,
      riser,
      body: u.body,
      lens: {x: p.cx, y: screenY + gap + 2, z: top},
    };
    if (riser > 0 && !p.shelfC)
      L.notes.push(
        'UST sits on a ' +
          riser.toFixed(1) +
          ' in. riser so the center speaker behind it stays under the light path.',
      );
    cY = screenY + Math.min(gap, S.C.d + 1) / 2 + 0.5;
    if (!p.shelfC && gap < S.C.d + 0.5)
      L.issues.push({
        cat: 'fit',
        pen: 30,
        hard: true,
        msg: 'Center speaker does not fit between the UST and the wall; it needs to go on a shelf.',
      });
    if (conD > 24)
      L.notes.push(
        'Needs a ' +
          (p.legs === 2 ? 'low bench' : 'media console') +
          ' about ' +
          Math.ceil(conD) +
          ' in. deep (the projector sits ' +
          gap.toFixed(1) +
          ' in. off the wall' +
          (p.shelfC === 2 ? ', with the R2 in front of it' : '') +
          ').',
      );
  } else cY = S.C.d / 2 + 0.5;
  const conY0 = disp.kind === 'tv' ? Math.max(0, p.ty - conD) : 0;
  // a TV's console is pulled out so its front (and the center's baffle) lines up with the screen
  cY = disp.kind === 'tv' ? conY0 + conD - 1.6 : cY + conY0;
  L.screen = {cx: p.cx, y: screenY, zb, w: scr.w, h: scr.h, kind: disp.kind};
  L.console = rect(
    p.cx - R.console.w / 2,
    conY0,
    p.cx + R.console.w / 2,
    conY0 + conD,
    conH,
    'console',
    'Console',
  );
  L.obstacles.push(L.console);
  if (p.shelfC === 1 && conH < 15)
    L.issues.push({
      cat: 'fit',
      pen: 30,
      hard: true,
      msg: 'A 10 in. bench has no room for a shelf for the R2.',
    });
  if (p.shelfC === 2 && disp.kind === 'ust')
    L.spk.C = {
      x: p.cx,
      y: L.proj.y + L.proj.body.d / 2 + 0.5 + S.C.d - 1.6,
      z: conH + S.C.tz,
      top: conH + S.C.h,
      mount: 'on the console in front of the projector',
    };
  else
    L.spk.C = p.shelfC
      ? {
          x: p.cx,
          y: L.console.y1 - 2.1,
          z: Math.max(4, conH - 11) + S.C.tz,
          top: conH - 2,
          mount: 'open shelf in the console',
        }
      : {
          x: p.cx,
          y: cY,
          z: conH + S.C.tz,
          top: conH + S.C.h,
          mount: 'on top of the console',
        };
  // projector (standard throw)
  if (disp.kind === 'shelf' || disp.kind === 'ceiling') {
    const s = R.projector.standard;
    const lens =
      disp.kind === 'shelf'
        ? {x: p.cx, y: D - 10, z: p.pz}
        : {x: p.cx, y: p.py, z: H - 9};
    const dc = op(R, 'doorC');
    if (
      disp.kind === 'shelf' &&
      lens.x > dc.from - 9 &&
      lens.x < dc.to + 9 &&
      lens.z < dc.z1 + 6
    ) {
      lens.x = lens.x - dc.from < dc.to - lens.x ? dc.from - 9 : dc.to + 9;
      lens.hshift = (lens.x - p.cx) / scr.w;
      L.notes.push(
        'Shelf sits beside the entry doorway; the projector uses ' +
          Math.round(Math.abs(lens.hshift) * 100) +
          '% horizontal lens shift.',
      );
    }
    L.proj = {
      kind: disp.kind,
      x: lens.x,
      y: lens.y + s.body.d / 2 - 2,
      z: lens.z,
      body: s.body,
      lens,
    };
  }
  // couch, seats
  const cg = couchGeom(R, p.couchX, p.backY, p.side, seatAt(R, p));
  L.couch = cg;
  L.obstacles.push(...cg.rects);
  L.seats = cg.seats;
  L.mlp = cg.ref; // your seat: speakers are placed and aimed for it, and it counts most in the score
  const E = L.seats[L.mlp];
  // ottoman
  const o = R.ottoman,
    mainC = cg.mainX0 + R.couch.main.w / 2 + (p.ottOff || 0);
  L.ottoman = rect(
    mainC - o.w / 2,
    cg.front - p.ottGap - o.d,
    mainC + o.w / 2,
    cg.front - p.ottGap,
    o.h,
    'ottoman',
    'Ottoman',
  );
  L.rug = {x: p.cx, y: (L.console.y1 + L.ottoman.y0) / 2, r: R.rug.dia / 2};
  L.obstacles.push(L.ottoman);
  // fronts
  for (const [k, sg] of [
    ['FL', -1],
    ['FR', 1],
  ]) {
    const sp =
      p.mount === 'current'
        ? {...S[k].current}
        : sg < 0
          ? {x: p.cx - p.lrHalf, y: p.lrY, z: S[k].tz}
          : {x: p.cx + p.lrHalf, y: p.lrY, z: S[k].tz};
    L.spk[k] = sp;
    L.obstacles.push(
      rect(
        sp.x - S[k].w / 2,
        sp.y - S[k].d,
        sp.x + S[k].w / 2,
        sp.y,
        S[k].h,
        'speaker',
        k,
      ),
    );
  }
  // heights and surrounds
  if (p.mount === 'current') {
    for (const k of ['TFL', 'TFR', 'SL', 'SR', 'TRL', 'TRR'])
      L.spk[k] = Object.assign({mount: 'as now'}, S[k].current);
    Object.assign(L.spk.C, S.C.current, {top: S.C.current.z - S.C.tz + S.C.h});
  } else if (R.heightsMount === 'wall') {
    // Front heights sit directly above the front towers (Dolby's layout); rear heights at the rear spacing hW.
    const wallMount = (x, y, dir, inset, z) => {
      let [X, Y] = toR(F, x, y);
      X = clamp(X, 6, R.room.w - 6);
      Y = clamp(Y, 6, R.room.d - 6);
      const [dx, dy] = dirR(F, dir[0], dir[1]);
      const h = raycast(R, X, Y, dx, dy),
        n = WALLN[h.wall];
      const q = toL(F, h.x + n[0] * inset, h.y + n[1] * inset);
      return {
        x: q[0],
        y: q[1],
        z,
        mount: 'Wall ' + h.wall + ', near ceiling',
        wall: h.wall,
        n: dirL(F, n[0], n[1]),
      };
    };
    L.spk.TFL = wallMount(p.cx - p.lrHalf, 30, [0, -1], 5.1, H - 6.6);
    L.spk.TFR = wallMount(p.cx + p.lrHalf, 30, [0, -1], 5.1, H - 6.6);
    const hw = p.hW || p.lrHalf;
    L.spk.TRL = wallMount(E.x - hw, E.y, [0, 1], 6, H - 9.6);
    L.spk.TRR = wallMount(E.x + hw, E.y, [0, 1], 6, H - 9.6);
  }
  const locked = (k) => p.mount !== 'current' && R.locks?.speakers?.includes(k);
  if (p.mount !== 'current') {
    const t45 = H - 4 - E.z; // ceiling heights 45 degrees up from the ear
    if (R.heightsMount !== 'wall')
      for (const [k, f] of [
        ['TFL', 'FL'],
        ['TFR', 'FR'],
      ]) {
        const wallEl = Math.atan2(H - 7 - E.z, E.y - 3) * R2D;
        L.spk[k] =
          wallEl >= 32 && wallEl <= 55
            ? {x: L.spk[f].x, y: 3, z: H - 7, mount: 'Wall A, near ceiling'}
            : {
                x: L.spk[f].x,
                y: Math.max(4, E.y - t45),
                z: H - 4,
                mount: 'ceiling',
              };
      }
    if (R.heightsMount !== 'wall')
      for (const [k, f] of [
        ['TRL', 'FL'],
        ['TRR', 'FR'],
      ]) {
        const cy = E.y + t45,
          wallEl = Math.atan2(H - 7 - E.z, D - 3 - E.y) * R2D;
        L.spk[k] =
          cy <= D - 8
            ? {x: L.spk[f].x, y: cy, z: H - 4, mount: 'ceiling'}
            : {
                x: L.spk[f].x,
                y: D - 3,
                z: H - 7,
                mount: 'Wall C, near ceiling',
                el: wallEl,
              };
      }
    for (const [k, sg] of [
      ['SL', -1],
      ['SR', 1],
    ]) {
      if (locked(k)) continue;
      const z = E.z + 6;
      let best = null;
      const ER = toR(F, E.x, E.y);
      for (const a of [115, 112, 118, 110, 120, 106, 124, 100]) {
        const th = sg * a * D2R,
          dr = dirR(F, Math.sin(th), -Math.cos(th)),
          h = raycast(R, ER[0], ER[1], dr[0], dr[1]);
        if (solidAt(R, h.wall, h.along, z)) {
          const n = WALLN[h.wall],
            q = toL(
              F,
              clamp(h.x + n[0] * 5, 5, R.room.w - 5),
              clamp(h.y + n[1] * 5, 5, R.room.d - 5),
            );
          best = {
            x: q[0],
            y: q[1],
            z,
            mount: 'Wall ' + h.wall + ', ear height + 6 in.',
            wall: h.wall,
          };
          break;
        }
      }
      if (!best) {
        const th = sg * 112 * D2R;
        const r = 30;
        best = {
          x: E.x + Math.sin(th) * r * 2.2,
          y: E.y - Math.cos(th) * r,
          z,
          mount: 'stand',
        };
        L.obstacles.push(
          rectC(best.x, best.y, 11, 11, z, 'stand', k + ' stand'),
        );
      }
      L.spk[k] = best;
    }
  }
  for (const k of ['SL', 'SR', 'TRL', 'TRR']) {
    if (!locked(k)) continue;
    const measured = S[k].current;
    const [x, y] = toL(F, measured.x, measured.y);
    L.spk[k] = {...measured, x, y, mount: 'as now'};
  }
  // speaker aim (unit vectors)
  const unit = (v) => {
    const n = Math.hypot(v[0], v[1], v[2]) || 1;
    return v.map((c) => c / n);
  };
  const installedEar = installedListener(R);
  const atInstalledEar = (k) => {
    const P = S[k].current;
    const [dx, dy] = dirL(F, installedEar.x - P.x, installedEar.y - P.y);
    return unit([dx, dy, installedEar.z - P.z]);
  };
  // aim from your seat (fraction 0) toward the middle of the couch (fraction 1)
  const at = (P, fraction) =>
    unit([
      E.x + (cg.mid[0] - E.x) * fraction - P.x,
      E.y + (cg.mid[1] - E.y) * fraction - P.y,
      E.z - P.z,
    ]);
  const cur = (k) => S[k].current && S[k].current.aim;
  L.aim = {};
  const toe =
    p.mount === 'current' ? (cur('FL') && cur('FL').toeIn) || 0 : p.toe || 0;
  L.aim.FL = [Math.sin(toe * D2R), Math.cos(toe * D2R), 0];
  L.aim.FR = [-Math.sin(toe * D2R), Math.cos(toe * D2R), 0];
  L.toe = toe;
  L.aim.C = [0, 1, 0];
  for (const k of ['TFL', 'TFR']) {
    const t = (S[k].fixedTilt || 16.5) * D2R,
      n = L.spk[k].n || [0, 1];
    L.aim[k] = [n[0] * Math.cos(t), n[1] * Math.cos(t), -Math.sin(t)];
  }
  for (const k of ['SL', 'SR'])
    L.aim[k] =
      p.mount === 'current' || locked(k)
        ? atInstalledEar(k)
        : at(L.spk[k], p.sAim || 0);
  for (const k of ['TRL', 'TRR']) {
    const c = cur(k);
    if ((p.mount === 'current' || locked(k)) && c && c.point) {
      const q = c.point,
        P = S[k].current;
      L.aim[k] = unit([
        ...dirL(F, (q[0] ?? P.x) - P.x, q[1] - P.y),
        q[2] - P.z,
      ]);
    } else L.aim[k] = at(L.spk[k], p.mount === 'current' ? 0 : p.rAim || 0);
  }
  L.seatsR = L.seats.map((e) => pR(F, e));
  return L;
}

// ---------- Walkway analysis (widest path on a grid) ----------
let wallGridCache;
function wallClearance(R, nx, ny, cs, x0, y0) {
  const segments = wallSegments(R);
  const key = JSON.stringify([nx, ny, cs, x0, y0, segments]);
  if (wallGridCache?.key !== key) {
    const values = Float64Array.from({length: nx * ny}, (_, i) => {
      const x = x0 + (i % nx) * cs,
        y = y0 + Math.floor(i / nx) * cs;
      return Math.min(...segments.map((segment) => distSeg(x, y, segment)));
    });
    wallGridCache = {key, values};
  }
  return wallGridCache.values;
}
function walkway(R, L, extra, cs = 1) {
  const {w: W, d: D} = R.room,
    nx = Math.ceil(W / cs),
    ny = Math.ceil(D / cs),
    F = L.F;
  // Final layouts use whole-inch offsets from the rear and right walls.
  const x0 = cs === 1 ? W - (nx - 1) * cs : cs / 2;
  const y0 = cs === 1 ? D - (ny - 1) * cs : cs / 2;
  const obs = L.obstacles,
    ex = extra || [],
    wallGrid = wallClearance(R, nx, ny, cs, x0, y0);
  const clr = new Float32Array(nx * ny),
    [ox, oy] = F.O,
    [rx, ry] = F.r,
    [bx, by] = F.b;
  // squared distance to a box, inlined: this loop runs for every cell of every layout tried
  const near = (x, y, boxes, m2) => {
    for (const r of boxes) {
      const dx = Math.max(r.x0 - x, 0, x - r.x1),
        dy = Math.max(r.y0 - y, 0, y - r.y1),
        d2 = dx * dx + dy * dy;
      if (d2 < m2) m2 = d2;
    }
    return m2;
  };
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cs,
        y = y0 + j * cs,
        w = wallGrid[j * nx + i];
      let m2 = near(
        (x - ox) * rx + (y - oy) * ry,
        (x - ox) * bx + (y - oy) * by,
        obs,
        w * w,
      );
      m2 = near(x, y, ex, m2);
      clr[j * nx + i] = Math.sqrt(m2);
    }
  const cell = (x, y) =>
    clamp(Math.round((y - y0) / cs), 0, ny - 1) * nx +
    clamp(Math.round((x - x0) / cs), 0, nx - 1);
  function queue() {
    const heap = [];
    const push = (c, v) => {
      heap.push([v, c]);
      let i = heap.length - 1;
      while (i > 0) {
        const q = (i - 1) >> 1;
        if (heap[q][0] >= heap[i][0]) break;
        [heap[q], heap[i]] = [heap[i], heap[q]];
        i = q;
      }
    };
    const pop = () => {
      const top = heap[0],
        last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1,
            r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] > heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] > heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    return {heap, push, pop};
  }
  // Widest route from each source cell to every cell. Cells are visited from most clearance to least and
  // joined to the regions of already-visited neighbors (union-find); a cell's widest route from a source is the
  // clearance at which its region first joins the source's region.
  // Widest route from each of two source cells to every cell. Cells are visited from most clearance to least
  // and joined to the regions of already-visited neighbors (union-find); a cell's widest route from a source is the
  // clearance at which its region first joins the source's region.
  function widestFrom(sources) {
    const n = nx * ny,
      // Non-negative float32 bit patterns sort like the numbers, so bits * 2^16 + index sorts exactly without a comparator.
      bits = new Uint32Array(clr.buffer),
      keys = Float64Array.from(bits, (v, k) => v * 65536 + k).sort(),
      root = new Int32Array(n).fill(-1),
      next = new Int32Array(n).fill(-1), // each region is a linked list of its cells
      tail = new Int32Array(n),
      size = new Int32Array(n),
      has = new Uint8Array(n), // bit s: the region holds source s
      best = sources.map(() => new Float32Array(n).fill(-1));
    const find = (k) => {
      while (root[k] !== k) k = root[k] = root[root[k]];
      return k;
    };
    const fill = (from, out, v) => {
      for (let k = from; k >= 0; k = next[k]) out[k] = v;
    };
    for (let o = n - 1; o >= 0; o--) {
      const c = keys[o] % 65536,
        v = clr[c],
        ci = c % nx,
        cj = (c / nx) | 0;
      root[c] = c;
      tail[c] = c;
      size[c] = 1;
      for (let s = 0; s < sources.length; s++)
        if (sources[s] === c) {
          has[c] |= 1 << s;
          best[s][c] = v;
        }
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const i = ci + di,
            j = cj + dj;
          if (
            (!di && !dj) ||
            i < 0 ||
            j < 0 ||
            i >= nx ||
            j >= ny ||
            root[j * nx + i] < 0
          )
            continue;
          let a = find(c),
            b = find(j * nx + i);
          if (a === b) continue;
          for (let s = 0; s < sources.length; s++) {
            const bit = 1 << s;
            if (has[a] & bit && !(has[b] & bit)) fill(b, best[s], v);
            else if (has[b] & bit && !(has[a] & bit)) fill(a, best[s], v);
          }
          if (size[a] < size[b]) [a, b] = [b, a];
          next[tail[a]] = b;
          tail[a] = tail[b];
          size[a] += size[b];
          has[a] |= has[b];
          root[b] = a;
        }
    }
    return best;
  }
  const b = op(R, 'doorB'),
    c = op(R, 'doorC');
  const dB = cell(W - 2, (b.from + b.to) / 2),
    dC = cell((c.from + c.to) / 2, D - 2);
  const [fromB, fromC] = widestFrom([dB, dC]);
  const width = 2 * Math.min(fromB[dC], clr[dC], clr[dB]);
  const chain = (tree, n) => {
    const out = [];
    for (let k = 0; n >= 0 && k < nx * ny; n = tree.par[n], k++)
      out.push([x0 + (n % nx) * cs, y0 + Math.floor(n / nx) * cs]);
    return out;
  };
  // Among equally wide routes, choose the shortest one so the drawn walk and
  // detour score do not depend on the widest-path heap's tie ordering.
  function shortestRoute(source, target, requiredWidth) {
    const par = new Int32Array(nx * ny).fill(-1);
    const cost = new Float64Array(nx * ny).fill(Infinity);
    const {heap, push, pop} = queue();
    const tx = target % nx,
      ty = Math.floor(target / nx);
    const remaining = (x, y) =>
      Math.max(x, y) + (Math.SQRT2 - 1) * Math.min(x, y);
    cost[source] = 0;
    push(source, 0);
    while (heap.length) {
      const [, at] = pop();
      if (at === target) break;
      const x = at % nx,
        y = Math.floor(at / nx);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const i = x + dx,
            j = y + dy;
          if ((!dx && !dy) || i < 0 || i >= nx || j < 0 || j >= ny) continue;
          const n = j * nx + i,
            next = cost[at] + (dx && dy ? Math.SQRT2 : 1);
          if (2 * clr[n] < requiredWidth || next >= cost[n] - 1e-9) continue;
          cost[n] = next;
          par[n] = at;
          push(n, -(next + remaining(Math.abs(tx - i), Math.abs(ty - j))));
        }
    }
    return chain({par}, target);
  }
  const path = shortestRoute(dB, dC, width);
  const narrowest = path.filter(([x, y]) => clr[cell(x, y)] * 2 === width);
  const bottleneck = narrowest[Math.floor(narrowest.length / 2)];
  const fr = L.seats.map((s) => toR(F, s.front[0], s.front[1]));
  const seatAccess = fr.map((f) => {
    const t = cell(f[0], f[1]);
    return 2 * Math.max(fromB[t], fromC[t]);
  });
  const mf = cell(fr[L.mlp][0], fr[L.mlp][1]);
  const seatRoutes = () =>
    path.concat(
      shortestRoute(dB, mf, 2 * fromB[mf]),
      shortestRoute(dC, mf, 2 * fromC[mf]),
    );
  // openness: share of the floor where a person (30 in. wide) can stand, how direct the doorway-to-doorway walk is,
  // and how much of that walk crosses between the main seat and the screen
  let open = 0;
  for (let k = 0; k < clr.length; k++) if (clr[k] >= 15) open++;
  let plen = 0;
  for (let k = 1; k < path.length; k++)
    plen += Math.hypot(
      path[k][0] - path[k - 1][0],
      path[k][1] - path[k - 1][1],
    );
  const pa = path[0],
    pb = path[path.length - 1],
    detour = plen / (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) || 1);
  const E = L.seats[L.mlp],
    s = L.screen;
  let cross = 0;
  for (const [x, y] of path) {
    const q = toL(F, x, y);
    if (q[1] > s.y && q[1] < E.y) {
      const f = (q[1] - s.y) / (E.y - s.y),
        half = (s.w / 2) * (1 - f);
      if (Math.abs(q[0] - (s.cx + (E.x - s.cx) * f)) < half + 6) cross++;
    }
  }
  return {
    width,
    path,
    bottleneck,
    get zone() {
      return seatRoutes();
    },
    seatAccess,
    open: open / clr.length,
    detour,
    cross: cross / path.length,
    grid: {nx, ny, cs, clr},
  };
}

// Identify the closest face and an opposing face at the saved clearance circle.
function bottleneckMarker(R, L, walk) {
  const [x, y] = walk.bottleneck;
  const edges = [];
  function add(label, ax, ay, bx, by) {
    const dx = bx - ax,
      dy = by - ay;
    const t = clamp(
      ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1),
      0,
      1,
    );
    const px = ax + t * dx,
      py = ay + t * dy;
    edges.push({label, x: px, y: py, distance: Math.hypot(px - x, py - y)});
  }
  for (const [ax, ay, bx, by] of wallSegments(R)) {
    const wall = ax === bx ? (ax === 0 ? 'D' : 'B') : ay === 0 ? 'A' : 'C';
    add('Wall ' + wall, ax, ay, bx, by);
  }
  function addPolygon(label, polygon) {
    polygon.forEach(([ax, ay], i) =>
      add(label, ax, ay, ...polygon[(i + 1) % polygon.length]),
    );
  }
  for (const obstacle of L.obstacles)
    addPolygon(obstacle.label, polyR(L.F, obstacle));
  for (const sub of L.subRects || []) addPolygon(sub.label, rectPoly(sub));
  edges.sort((a, b) => a.distance - b.distance);
  const first = edges[0];
  const opposite = edges.find(
    (e) =>
      e.label !== first.label &&
      e.distance <= walk.width / 2 + walk.grid.cs &&
      (first.x - x) * (e.x - x) + (first.y - y) * (e.y - y) <
        -0.7 * first.distance * e.distance,
  );
  const surfaces = (opposite ? [first, opposite] : [first]).map(
    ({label, x, y}) => ({label, x, y}),
  );
  return {x, y, surfaces};
}

// ---------- Viewing ----------
function viewing(R, L, seats) {
  const s = L.screen,
    sc = {x: s.cx, y: s.y, z: s.zb + s.h / 2};
  return (seats || L.seats).map((E) => {
    const dy = E.y - s.y,
      a1 = Math.atan2(s.cx - s.w / 2 - E.x, dy),
      a2 = Math.atan2(s.cx + s.w / 2 - E.x, dy);
    const distance = Math.hypot(dy, E.x - s.cx);
    const fov = (a2 - a1) * R2D,
      vert = Math.atan2(sc.z - E.z, distance) * R2D,
      top = Math.atan2(s.zb + s.h - E.z, distance) * R2D;
    const off = Math.atan2(Math.abs(E.x - s.cx), dy) * R2D;
    let glare = 0;
    if (L.disp.glossy) {
      const w = op(R, 'windowD'),
        F = L.F;
      let hit = 0,
        n = 0;
      const My = 2 * s.y - E.y;
      for (const wy of [w.from, (w.from + w.to) / 2, w.to]) {
        const q = toL(F, 0, wy);
        for (const wz of [w.z0, (w.z0 + w.z1) / 2, w.z1]) {
          n++;
          if (q[1] <= s.y) continue;
          const t = (s.y - My) / (q[1] - My);
          const px = E.x + (q[0] - E.x) * t,
            pz = E.z + (wz - E.z) * t;
          if (
            t > 0 &&
            t < 1 &&
            Math.abs(px - s.cx) < s.w / 2 &&
            pz > s.zb &&
            pz < s.zb + s.h
          )
            hit++;
        }
      }
      glare = hit / n;
    }
    return {seat: E.label, dist: distance, fov, vert, top, off, glare};
  });
}

// ---------- Speaker angles vs Dolby 5.x.4 ----------
const TARGETS = {
  FL: {az: [-30, -22], label: 'Front left'},
  FR: {az: [22, 30], label: 'Front right'},
  C: {az: [-5, 5], el: [-15, 15], label: 'Center'},
  SL: {az: [-120, -110], label: 'Surround left'},
  SR: {az: [110, 120], label: 'Surround right'},
  TFL: {el: [30, 55], front: true, label: 'Top front left'},
  TFR: {el: [30, 55], front: true, label: 'Top front right'},
  TRL: {el: [30, 55], front: false, label: 'Top rear left'},
  TRR: {el: [30, 55], front: false, label: 'Top rear right'},
};
function speakerAngles(L, E, slack) {
  slack = slack || 0;
  // listeners turn to face the screen center; seatPens charges for how far they have to turn
  const heading = Math.atan2(L.screen.cx - E.x, E.y - L.screen.y) * R2D;
  const out = {};
  for (const k in TARGETS) {
    const a = angles(E, L.spk[k]),
      t = TARGETS[k];
    let pen = 0,
      dev = 0;
    a.az = ((a.az - heading + 540) % 360) - 180;
    if (t.az) {
      dev = over(a.az, t.az[0] - slack, t.az[1] + slack);
      pen += (k === 'SL' || k === 'SR' ? 0.12 : 0.5) * dev * dev;
    }
    if (k === 'C') {
      const de = over(a.el, -15, 15);
      pen += 0.3 * de * de;
      dev = Math.max(dev, de);
    }
    if (t.el && k !== 'C') {
      dev = over(a.el, t.el[0] - slack, t.el[1] + slack);
      const wrong =
        t.front === undefined
          ? false
          : t.front
            ? Math.abs(a.az) > 90
            : Math.abs(a.az) < 90;
      if (wrong) dev += 30;
      pen += 0.08 * dev * dev;
    }
    if (k === 'FL' || k === 'FR') {
      const de = over(a.el, -10, 10);
      pen += 0.2 * de * de;
    }
    out[k] = {
      az: a.az,
      el: a.el,
      dist: a.dist,
      dev,
      pen: Math.min(pen, 30),
      target: t,
    };
  }
  return out;
}

// ---------- Bass: rectangular-room modal model ----------
const FREQS = Array.from({length: 32}, (_, i) => 20 * Math.pow(2, i / 12));
let modeCache = null;
// The bass box: the real width and height, and the depth the room acts like (open doorways make it act deeper than its
// walls). bass.q is the damping of each mode and bass.leakHz the doorway leakage of the room's pressure (zeroth) mode,
// all fitted to the May 2026 A1 Evo sub measurements.
const bassBox = (R) => ({
  w: R.room.w,
  d: R.bass?.depth ?? R.room.d,
  h: R.room.h,
});
const bassQ = (R) => R.bass?.q ?? 5;
function roomModes(R) {
  const {w, d, h} = bassBox(R),
    leak = R.bass?.leakHz,
    key = [w, d, h, leak].join('x');
  if (modeCache && modeCache.key === key) return modeCache.modes;
  const out = leak ? [{a: 0, b: 0, c: 0, f: 0, eps: 1, leak}] : [];
  for (let a = 0; a < 12; a++)
    for (let b = 0; b < 12; b++)
      for (let c = 0; c < 6; c++) {
        if (!a && !b && !c) continue;
        const f = (SOUND / 2) * Math.hypot(a / w, b / d, c / h);
        if (f < 260)
          out.push({a, b, c, f, eps: (a ? 2 : 1) * (b ? 2 : 1) * (c ? 2 : 1)});
      }
  out.sort((m, n) => m.f - n.f);
  modeCache = {key, modes: out};
  return out;
}
function transfer(R, s, r, Q) {
  const {w, d, h} = bassBox(R),
    M = roomModes(R),
    re = new Float64Array(FREQS.length),
    im = new Float64Array(FREQS.length);
  for (const m of M) {
    const g =
      m.eps *
      Math.cos((m.a * Math.PI * s.x) / w) *
      Math.cos((m.b * Math.PI * s.y) / d) *
      Math.cos((m.c * Math.PI * s.z) / h) *
      Math.cos((m.a * Math.PI * r.x) / w) *
      Math.cos((m.b * Math.PI * r.y) / d) *
      Math.cos((m.c * Math.PI * r.z) / h);
    if (Math.abs(g) < 1e-9) continue;
    for (let i = 0; i < FREQS.length; i++) {
      const f = FREQS[i],
        A = m.f * m.f - f * f,
        B = m.leak ? f * m.leak : (f * m.f) / Q,
        den = A * A + B * B;
      re[i] += (g * A) / den;
      im[i] -= (g * B) / den;
    }
  }
  return {re, im};
}
function bassMetrics(R, seats, mlp, subs, Q, cache) {
  const n = FREQS.length,
    db = seats.map(() => new Float64Array(n));
  seats.forEach((E, si) => {
    const re = new Float64Array(n),
      im = new Float64Array(n);
    for (const sb of subs) {
      const ay = sb.ay != null ? sb.ay : sb.y,
        key = sb.x.toFixed(1) + ',' + ay.toFixed(1) + ':' + si;
      let T = cache && cache[key];
      if (!T) {
        T = transfer(R, {x: sb.x, y: ay, z: R.subs.driverZ}, E, Q);
        if (cache) cache[key] = T;
      }
      for (let i = 0; i < n; i++) {
        re[i] += T.re[i];
        im[i] += T.im[i];
      }
    }
    for (let i = 0; i < n; i++)
      db[si][i] = 10 * Math.log10(re[i] * re[i] + im[i] * im[i] + 1e-30);
  });
  let seatStd = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (const r of db) m += r[i];
    m /= db.length;
    let v = 0;
    for (const r of db) v += (r[i] - m) ** 2;
    seatStd += Math.sqrt(v / db.length);
  }
  seatStd /= n;
  const M = db[mlp];
  let mean = 0;
  for (const v of M) mean += v;
  mean /= n;
  let fl = 0;
  for (const v of M) fl += (v - mean) ** 2;
  const flat = Math.sqrt(fl / n);
  let gm = 0;
  for (const r of db) for (const v of r) gm += v;
  gm /= db.length * n;
  return {
    seatStd,
    flat,
    db: db.map((r) => Array.from(r, (v) => v - gm)),
    pen: Math.min(
      100,
      12 * Math.max(0, seatStd - 1) + 4 * Math.max(0, flat - 2.5),
    ),
  };
}
function subCandidates(R, L, wk0) {
  const {w: W, d: D} = R.room,
    sb = R.subs,
    insX = sb.w / 2 + 1.5,
    insY = sb.d / 2 + 1,
    out = [],
    F = L.F,
    obsP = L.obstacles.map((r) => polyR(F, r));
  const fronts = L.seats.map((s) => toR(F, s.front[0], s.front[1]));
  const zone = weightsOf(R).space > 0 ? wk0?.zone : null;
  const add = (x, y, where) => {
    const r = rectC(x, y, sb.w, sb.d, sb.h, 'sub', 'Sub'),
      P = rectPoly(r);
    if (inRoomOut(R, P) > 0) return;
    // 6 in. clear of furniture and speakers, so the front driver and ports aren't blocked
    const near = rectPoly(
      rectC(x, y, sb.w + 12, sb.d + 12, sb.h, 'sub', 'Sub'),
    );
    if (obsP.some((Q) => clipArea(near, Q) > 0.5)) return;
    for (const o of R.openings)
      if (o.z0 === 0) {
        const near =
          o.wall === 'B'
            ? r.x1 > W - 30
            : o.wall === 'C'
              ? r.y1 > D - 30
              : o.wall === 'D'
                ? r.x0 < 30
                : r.y0 < 30;
        const a0 = o.wall === 'A' || o.wall === 'C' ? r.x0 : r.y0,
          a1 = o.wall === 'A' || o.wall === 'C' ? r.x1 : r.y1;
        if (near && a1 > o.from - 20 && a0 < o.to + 20) return;
      } else if (sb.h > o.z0) {
        // a window: the sub can't sit under it against that wall
        const against =
          o.wall === 'B'
            ? r.x1 > W - 3
            : o.wall === 'C'
              ? r.y1 > D - 3
              : o.wall === 'D'
                ? r.x0 < 3
                : r.y0 < 3;
        const a0 = o.wall === 'A' || o.wall === 'C' ? r.x0 : r.y0,
          a1 = o.wall === 'A' || o.wall === 'C' ? r.x1 : r.y1;
        if (against && a1 > o.from && a0 < o.to) return;
      }
    if (zone && zone.some(([px, py]) => distRect(px, py, r) < 20)) return;
    if (fronts.some(([fx, fy]) => distRect(fx, fy, r) < 16)) return;
    out.push({x, y, where});
  };
  for (let x = insX; x <= W - insX; x += 12) {
    add(x, insY, 'Wall A');
    add(x, D - insY, 'Wall C');
  }
  for (let y = insY + 12; y <= D - insY - 12; y += 12) {
    add(insX, y, 'Wall D');
    add(W - insX, y, 'Wall B');
  }
  for (const [x, y, w] of [
    [insX, insY, 'A/D corner'],
    [W - insX, insY, 'A/B corner'],
    [insX, D - insY, 'C/D corner'],
    [W - insX, D - insY, 'B/C corner'],
  ])
    add(x, y, w);
  return out.filter(
    (p, i) => out.findIndex((q) => q.x === p.x && q.y === p.y) === i,
  );
}

// ---------- Reflections and panels ----------
function reflections(R, L, seatList) {
  const {w: W, d: D, h: H} = R.room,
    out = [],
    F = L.F;
  const planes = [
    {wall: 'A', ax: 'y', v: 0},
    {wall: 'D', ax: 'x', v: 0},
    {wall: 'B', ax: 'x', v: W},
    {wall: 'Ceiling', ax: 'z', v: H},
    {wall: 'C', ax: 'y', v: D},
    {wall: 'Floor', ax: 'z', v: 0},
  ];
  const panels = L.panelsR || [];
  for (const k of ['FL', 'C', 'FR']) {
    const S = pR(F, L.spk[k]);
    (seatList || L.seats).forEach((El, si) => {
      const E = pR(F, El);
      for (const pl of planes) {
        const Sm = Object.assign({}, S);
        Sm[pl.ax] = 2 * pl.v - S[pl.ax];
        const t = (pl.v - Sm[pl.ax]) / (E[pl.ax] - Sm[pl.ax]);
        if (!(t > 0 && t < 1)) continue;
        const P = {
            x: Sm.x + (E.x - Sm.x) * t,
            y: Sm.y + (E.y - Sm.y) * t,
            z: Sm.z + (E.z - Sm.z) * t,
          },
          q = toL(F, P.x, P.y);
        if (pl.ax !== 'z' && q[1] < L.spk[k].y - 2) continue; // behind the speaker: boundary effect, handled as front-wall spacing
        const along = pl.wall === 'A' || pl.wall === 'C' ? P.x : P.y;
        let surface = 'wall';
        if (pl.wall === 'Floor') {
          surface =
            L.rug && Math.hypot(q[0] - L.rug.x, q[1] - L.rug.y) < L.rug.r
              ? 'rug'
              : L.obstacles.some((o) => insideObs(q[0], q[1], o))
                ? 'furniture'
                : 'bare floor';
        } else if (pl.wall !== 'Ceiling') {
          for (const o of R.openings)
            if (
              o.wall === pl.wall &&
              along > o.from &&
              along < o.to &&
              P.z > o.z0 &&
              P.z < o.z1
            )
              surface =
                o.id === 'windowD'
                  ? R.window && R.window.curtains
                    ? 'curtain'
                    : 'window'
                  : 'doorway';
          for (const pn of panels)
            if (
              pn.wall === pl.wall &&
              Math.abs(along - pn.c) < pn.w / 2 &&
              Math.abs(P.z - pn.zc) < pn.h / 2
            )
              surface = 'panel';
        }
        out.push({
          spk: k,
          seat: El.label,
          si,
          wall: pl.wall,
          x: P.x,
          y: P.y,
          z: P.z,
          surface,
          bad:
            surface === 'wall' ||
            surface === 'bare floor' ||
            surface === 'window',
        });
      }
    });
  }
  return out;
}
// ---------- Treatment: place the rug and the panels you own where they catch the most bare-surface first reflections ----------
// A panel marked behind: 'FL' or 'FR' hangs on the screen wall behind that front tower, 2 in. clear of the screen and
// 1 in. clear of the corner. Returns its center along the wall in room coordinates, or null when it can't cover the tower.
function behindSpot(R, L, pn) {
  const F = L.F,
    s = L.screen,
    P = L.spk[pn.behind],
    left = P.x < s.cx,
    lo = left ? 1 + pn.w / 2 : s.cx + s.w / 2 + 2 + pn.w / 2,
    hi = left ? s.cx - s.w / 2 - 2 - pn.w / 2 : F.wl - 1 - pn.w / 2,
    c = clamp(P.x, lo, hi);
  if (lo > hi || Math.abs(c - P.x) >= pn.w / 2) return null;
  return toR(F, c, 0)[F.orient === 'A' || F.orient === 'C' ? 0 : 1];
}
function treat(R, L) {
  const F = L.F,
    {w: W, d: D, h: H} = R.room;
  L.panelsR = [];
  L.rug = null;
  const r0 = reflections(R, L),
    rr = R.rug.dia / 2;
  const fl = r0
    .filter((q) => q.wall === 'Floor' && q.surface === 'bare floor')
    .map((q) => toL(F, q.x, q.y));
  let best = null;
  for (let x = rr; x <= F.wl - rr; x += 4)
    for (let y = rr; y <= F.dl - rr; y += 4) {
      const [X, Y] = toR(F, x, y);
      if (X < rr || X > W - rr || Y < rr || Y > D - rr) continue;
      let v = -0.002 * Math.abs(x - L.screen.cx);
      for (const f of fl) if (Math.hypot(f[0] - x, f[1] - y) < rr - 2) v++;
      if (!best || v > best.v) best = {x, y, v};
    }
  L.rug = best
    ? {x: best.x, y: best.y, r: rr}
    : {x: L.screen.cx, y: (L.console.y1 + L.ottoman.y0) / 2, r: rr};
  const bad = r0
    .filter((q) => q.bad && q.wall !== 'Floor' && q.wall !== 'Ceiling')
    .map((q) => ({
      wall: q.wall,
      a: q.wall === 'A' || q.wall === 'C' ? q.x : q.y,
      z: q.z,
      w: 1,
    }));
  for (const k of ['FL', 'FR']) {
    const P = L.spk[k],
      X = toR(F, P.x, P.y),
      dv = dirR(F, 0, -1),
      h = raycast(R, X[0], X[1], dv[0], dv[1]);
    if (h.t < 48)
      for (const dz of [-10, 0, 10])
        bad.push({wall: h.wall, a: h.along, z: P.z + dz, w: 2, sbir: true});
  }
  const block = [];
  if (F.orient !== 'BC') {
    const s = L.screen,
      e0 = toR(F, s.cx - s.w / 2, 0),
      e1 = toR(F, s.cx + s.w / 2, 0),
      ax = F.orient === 'A' || F.orient === 'C' ? 0 : 1;
    block.push({
      wall: F.orient,
      a0: Math.min(e0[ax], e1[ax]) - 2,
      a1: Math.max(e0[ax], e1[ax]) + 2,
      z0: s.zb - 2,
      z1: s.zb + s.h + 2,
    });
  }
  for (const k in L.spk) {
    const P = L.spk[k],
      S0 = R.speakers[k];
    if (!S0 || S0.floor || k === 'C' || k === 'FL' || k === 'FR') continue;
    const [X, Y] = toR(F, P.x, P.y),
      dw = {A: Y, B: W - X, C: D - Y, D: X},
      wall = P.wall || Object.keys(dw).sort((a, b) => dw[a] - dw[b])[0],
      al = wall === 'A' || wall === 'C' ? X : Y;
    block.push({
      wall,
      a0: al - S0.w / 2 - 2,
      a1: al + S0.w / 2 + 2,
      z0: P.z - S0.h / 2 - 3,
      z1: P.z + S0.h / 2 + 3,
    });
  }
  const placed = [];
  const fits = (pn, wall, c, zc) =>
    !R.openings.some(
      (o) =>
        o.wall === wall &&
        c + pn.w / 2 > o.from - 1 &&
        c - pn.w / 2 < o.to + 1 &&
        zc + pn.h / 2 > o.z0 &&
        zc - pn.h / 2 < o.z1 + 1,
    ) &&
    !block.some(
      (b) =>
        b.wall === wall &&
        c + pn.w / 2 > b.a0 &&
        c - pn.w / 2 < b.a1 &&
        zc + pn.h / 2 > b.z0 &&
        zc - pn.h / 2 < b.z1,
    ) &&
    !placed.some(
      (q) =>
        q.wall === wall &&
        Math.abs(q.c - c) < (q.w + pn.w) / 2 + 1 &&
        Math.abs(q.zc - zc) < (q.h + pn.h) / 2 + 1,
    );
  const covers = (pn, wall, c, zc) => {
    let v = 0;
    for (const b of bad)
      if (
        !b.done &&
        b.wall === wall &&
        Math.abs(b.a - c) < pn.w / 2 &&
        Math.abs(b.z - zc) < pn.h / 2
      )
        v += b.w;
    return v;
  };
  const heights = (pn) => {
    const out = [];
    for (let zc = Math.max(pn.h / 2 + 10, 24); zc <= H - pn.h / 2 - 3; zc += 4)
      out.push(zc);
    return out;
  };
  const place = (pn, wall, c, zc, v) => {
    const q = Object.assign({}, pn, {wall, c, zc, covers: Math.max(0, v)});
    placed.push(q);
    for (const b of bad)
      if (
        b.wall === q.wall &&
        Math.abs(b.a - q.c) < q.w / 2 &&
        Math.abs(b.z - q.zc) < q.h / 2
      )
        b.done = true;
    q.sbir = bad.some(
      (b) =>
        b.sbir && b.done && b.wall === q.wall && Math.abs(b.a - q.c) < q.w / 2,
    );
  };
  let inv = R.panels.current.slice().sort((a, b) => b.w * b.h - a.w * a.h);
  // symmetric front: two panels of the same size go on the screen wall, mirrored about the screen
  if (R.symmetricFront && F.orient !== 'BC') {
    const pair = inv.find((a) =>
      inv.some((b) => b !== a && b.w === a.w && b.h === a.h),
    );
    if (pair) {
      const twin = inv.find(
          (b) => b !== pair && b.w === pair.w && b.h === pair.h,
        ),
        wall = F.orient,
        mid = toR(F, L.screen.cx, 0)[wall === 'A' || wall === 'C' ? 0 : 1];
      let bp = null;
      for (let off = pair.w / 2 + 1; off < mid; off += 1.5)
        for (const zc of heights(pair)) {
          const c0 = mid - off,
            c1 = mid + off;
          if (!fits(pair, wall, c0, zc) || !fits(pair, wall, c1, zc)) continue;
          const v =
            covers(pair, wall, c0, zc) +
            covers(pair, wall, c1, zc) -
            0.0005 * Math.abs(zc - 45);
          if (!bp || v > bp.v) bp = {v, c0, c1, zc};
        }
      if (bp) {
        place(pair, wall, bp.c0, bp.zc, covers(pair, wall, bp.c0, bp.zc));
        place(twin, wall, bp.c1, bp.zc, covers(twin, wall, bp.c1, bp.zc));
        inv = inv.filter((p) => p !== pair && p !== twin);
      }
    }
  }
  // panels kept behind the front towers go there first
  if (F.orient !== 'BC')
    for (const pn of inv.filter((q) => q.behind)) {
      const c = behindSpot(R, L, pn);
      if (c == null) continue;
      place(pn, F.orient, c, pn.zc, covers(pn, F.orient, c, pn.zc));
      inv = inv.filter((q) => q !== pn);
    }
  for (const pn of inv) {
    let bp = null;
    for (const wall of ['A', 'B', 'C', 'D']) {
      const len = wall === 'A' || wall === 'C' ? W : D;
      for (let c = pn.w / 2 + 1; c <= len - pn.w / 2 - 1; c += 3)
        for (const zc of heights(pn)) {
          if (!fits(pn, wall, c, zc)) continue;
          const v = covers(pn, wall, c, zc) - 0.0005 * Math.abs(zc - 45);
          if (!bp || v > bp.v) bp = {v, wall, c, zc};
        }
    }
    if (bp) place(pn, bp.wall, bp.c, bp.zc, bp.v);
  }
  L.panelsR = placed;
  L.treated = true;
  return L;
}
function panelPlan(R, L, refl) {
  const plan = [];
  const fl = refl.filter((r) => r.wall === 'Floor');
  if (fl.length)
    plan.push({
      wall: 'Floor',
      floor: true,
      n: fl.length,
      rug: fl.filter((r) => r.surface === 'rug').length,
      furn: fl.filter((r) => r.surface === 'furniture').length,
    });
  for (const wall of ['A', 'D', 'B', 'C', 'Ceiling']) {
    const pts = refl.filter((r) => r.wall === wall && r.surface === 'wall');
    const glass = refl.filter(
        (r) => r.wall === wall && r.surface === 'window',
      ).length,
      curt = refl.filter(
        (r) => r.wall === wall && r.surface === 'curtain',
      ).length,
      open = refl.filter(
        (r) => r.wall === wall && r.surface === 'doorway',
      ).length;
    if (!pts.length) {
      if (glass || open || curt)
        plan.push({wall, none: true, glass, open, curt});
      continue;
    }
    const A =
      wall === 'Ceiling'
        ? pts.map((p) => [p.x, p.y])
        : pts.map((p) => [wall === 'C' || wall === 'A' ? p.x : p.y, p.z]);
    const a0 = Math.min(...A.map((a) => a[0])) - 6,
      a1 = Math.max(...A.map((a) => a[0])) + 6,
      b0 = Math.min(...A.map((a) => a[1])) - 6,
      b1 = Math.max(...A.map((a) => a[1])) + 6;
    plan.push({wall, a0, a1, b0, b1, n: pts.length, glass, open, curt});
  }
  const s = L.spk;
  plan.push({
    wall: 'A',
    front: true,
    note:
      'Behind each front tower (speaker boundary interference): centers at ' +
      s.FL.x.toFixed(0) +
      ' and ' +
      s.FR.x.toFixed(0) +
      ' in. from Wall D.',
  });
  return plan;
}

// ---------- Scoring ----------
// Per-spot penalties for picture and sound (bass is separate). Used for couch spots and the heatmap.
const TURN_PEN = 0.05;
function seatPens(R, L, seats, fovT) {
  const V = viewing(R, L, seats),
    seatV = V.map((v) => {
      let p = 0;
      p += Math.min(40, 0.3 * over(v.fov, fovT - 3, fovT + 5) ** 2);
      p += Math.min(30, 0.4 * over(v.vert, -5, 12) ** 2);
      p += Math.min(30, 0.5 * Math.max(0, v.top - 30) ** 2);
      p += Math.min(30, 0.3 * Math.max(0, v.off - L.disp.offAxis) ** 2);
      p += 12 * v.glare * (R.window && R.window.curtains ? 0.15 : 1);
      return p;
    });
  // speaker angles assume you turn to face the screen; turning is fine but less is better (10° costs 5, 30° costs 45)
  const A = seats.map((s) => speakerAngles(L, s, 5)),
    seatA = A.map((a, i) => {
      let p = TURN_PEN * V[i].off ** 2;
      for (const k in a) p += a[k].pen;
      return p;
    });
  const offAx = seats.map((E, i) => {
    const o = {};
    let p = 0;
    for (const k in L.aim) {
      const P = L.spk[k],
        v = [E.x - P.x, E.y - P.y, E.z - P.z],
        nn = Math.hypot(...v),
        ax = L.aim[k];
      const th =
        Math.acos(
          clamp((v[0] * ax[0] + v[1] * ax[1] + v[2] * ax[2]) / nn, -1, 1),
        ) * R2D;
      o[k] = th;
      const good = (R.speakers[k] && R.speakers[k].goodAngle) || 30;
      p +=
        k === 'FL' || k === 'FR'
          ? 0.12 * over(th, 8, 22) ** 2
          : 0.02 * Math.max(0, th - good) ** 2;
    }
    seatA[i] += Math.min(p, 60);
    return o;
  });
  let reflBad = null;
  if (L.treated) {
    reflBad = seats.map(() => 0);
    for (const q of reflections(R, L, seats)) if (q.bad) reflBad[q.si]++;
    reflBad.forEach((c, i) => {
      seatA[i] += 1.5 * c;
    });
  }
  return {V, A, offAx, seatV, seatA, reflBad};
}
const bassSeatPen = (r) => {
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return (
    4 *
    Math.max(
      0,
      Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) - 2.5,
    )
  );
};
const ss = (pen) => 100 * Math.exp(-Math.max(0, pen) / 70);
// Score heatmap at ear height over the room (real coordinates, cs-inch cells); null where you can't sit (at or behind the screen)
function heatmap(R, L, Q, fovT, cs) {
  cs = cs || 6;
  const {w: W, d: D} = R.room,
    F = L.F,
    nx = Math.ceil(W / cs),
    ny = Math.ceil(D / cs),
    s = L.screen,
    pts = [],
    idx = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const X = (i + 0.5) * cs,
        Y = (j + 0.5) * cs,
        q = toL(F, X, Y);
      if (q[1] < s.y + 18) continue;
      pts.push({x: q[0], y: q[1], z: R.listener.earZ, X, Y});
      idx.push(j * nx + i);
    }
  const P = seatPens(R, L, pts, fovT || R.fovTarget || 36),
    v = new Array(nx * ny).fill(null);
  pts.forEach((E, k) => {
    let b = 0;
    if (L.subs && L.subs.length) {
      const n = FREQS.length,
        re = new Float64Array(n),
        im = new Float64Array(n);
      for (const sb of L.subs) {
        const T = transfer(
          R,
          {x: sb.x, y: sb.ay != null ? sb.ay : sb.y, z: R.subs.driverZ},
          {x: E.X, y: E.Y, z: E.z},
          Q || 5,
        );
        for (let i = 0; i < n; i++) {
          re[i] += T.re[i];
          im[i] += T.im[i];
        }
      }
      b = bassSeatPen(
        Array.from(
          re,
          (r, i) => 10 * Math.log10(r * r + im[i] * im[i] + 1e-30),
        ),
      );
    }
    v[idx[k]] = Math.round(ss(0.5 * P.seatV[k] + 0.5 * (P.seatA[k] + b)));
  });
  return {cs, nx, ny, v};
}
function evaluate(R, L, opts) {
  opts = opts || {};
  const {w: W, d: D, h: H} = R.room,
    F = L.F,
    issues = L.issues.slice(),
    E = L.seats[L.mlp],
    n = L.seats.length;
  // your seat carries listener.mainSeatWeight of the picture and sound score; the sampled spots share the rest
  const mainW = R.listener.mainSeatWeight ?? 1 / n,
    wt = L.seats.map((e, i) => (i === L.mlp ? mainW : (1 - mainW) / (n - 1))),
    fovT = opts.fov || R.fovTarget || 36;
  const {V, A, offAx, seatV, seatA, reflBad} = seatPens(R, L, L.seats, fovT);
  let vPen = 0,
    aPen = 0;
  seatV.forEach((p, i) => {
    vPen += wt[i] * p;
  });
  seatA.forEach((p, i) => {
    aPen += wt[i] * p;
  });
  const sp = L.spk,
    sw = L.screen.w;
  for (const k of ['FL', 'FR']) {
    const sd = R.speakers[k].d,
      [X, Y] = toR(F, sp[k].x, sp[k].y - sd / 2);
    for (const wall of ['A', 'B', 'C', 'D']) {
      const nn = WALLN[wall],
        dist =
          wall === 'A' ? Y : wall === 'B' ? W - X : wall === 'C' ? D - Y : X,
        nl = dirL(F, nn[0], nn[1]);
      if (nl[1] > 0.75) aPen += 0.3 * Math.max(0, 8 + sd / 2 - dist) ** 2;
      else if (nl[1] > -0.2) aPen += 0.2 * Math.max(0, 14 - dist) ** 2;
    }
  }
  aPen += 0.01 * Math.max(0, (sp.FR.x - sp.FL.x) / 2 - sw / 2 - 26) ** 2;
  const ER = toR(F, E.x, E.y),
    bk = dirR(F, 0, 1),
    behind = raycast(R, ER[0], ER[1], bk[0], bk[1]).t;
  aPen += 0.6 * Math.max(0, 30 - behind);
  // fit and flow
  let fPen = L.issues.reduce((a, i) => a + (i.pen || 0), 0),
    hard = L.issues.filter((i) => i.hard).length;
  const lrShort = sw / 2 + 5 - (sp.FR.x - sp.FL.x) / 2;
  if (lrShort > 0) {
    fPen += 20 + lrShort * 2;
    hard++;
    issues.push({cat: 'fit', msg: 'Front towers sit inside the screen width.'});
  }
  if (L.p.mount !== 'current' && !R.symmetricFront && F.orient !== 'BC')
    for (const pn of R.panels.current)
      if (pn.behind && behindSpot(R, L, pn) == null) {
        fPen += 20;
        hard++;
        issues.push({
          cat: 'fit',
          msg:
            pn.model +
            ' (' +
            pn.id +
            ') has no room on the screen wall behind the ' +
            (pn.behind === 'FL' ? 'left' : 'right') +
            ' front.',
        });
      }
  const obs = L.obstacles
    .map((r) => ({P: polyR(F, r), h: r.h, label: r.label}))
    .concat(
      (L.subRects || []).map((r) => ({P: rectPoly(r), h: r.h, label: r.label})),
    );
  for (const o of obs) {
    const out = inRoomOut(R, o.P);
    if (out > 0.5) {
      fPen += 20 + 2 * out;
      hard++;
      issues.push({cat: 'fit', msg: o.label + ' sticks out of the room.'});
    }
  }
  for (let i = 0; i < obs.length; i++)
    for (let j = i + 1; j < obs.length; j++) {
      const a = clipArea(obs[i].P, obs[j].P);
      if (a > 0.5) {
        fPen += 20 + a * 0.2;
        hard++;
        issues.push({
          cat: 'fit',
          msg: obs[i].label + ' overlaps ' + obs[j].label + '.',
        });
      }
    }
  const s = L.screen;
  if (s.zb + s.h > H - 1) {
    fPen += 30 + 3 * (s.zb + s.h - H + 1);
    hard++;
    issues.push({
      cat: 'fit',
      msg: 'Screen top hits the ceiling (' + (s.zb + s.h).toFixed(1) + ' in.).',
    });
  }
  if (
    inRoomOut(R, [
      toR(F, s.cx - s.w / 2 - 2, s.y),
      toR(F, s.cx + s.w / 2 + 2, s.y),
    ]) > 0
  ) {
    fPen += 30;
    hard++;
    issues.push({cat: 'fit', msg: 'Screen runs past the side walls.'});
  }
  if (F.orient !== 'BC') {
    const e0 = toR(F, s.cx - s.w / 2, 0),
      e1 = toR(F, s.cx + s.w / 2, 0),
      ax = F.orient === 'A' || F.orient === 'C' ? 0 : 1,
      a0 = Math.min(e0[ax], e1[ax]),
      a1 = Math.max(e0[ax], e1[ax]);
    for (const o of R.openings)
      if (
        o.wall === F.orient &&
        Math.min(a1, o.to) - Math.max(a0, o.from) > 1 &&
        Math.min(s.zb + s.h, o.z1) - Math.max(s.zb, o.z0) > 1
      ) {
        fPen += 40;
        hard++;
        issues.push({
          cat: 'fit',
          msg:
            'The screen would cover the ' +
            (o.id === 'windowD' ? 'window' : 'doorway') +
            ' on Wall ' +
            o.wall +
            '.',
        });
      }
  }
  if (L.spk.C.top > s.zb - 0.5 && s.kind !== 'ust') {
    fPen += 10 + 2 * (L.spk.C.top - s.zb);
    issues.push({
      cat: 'fit',
      msg: 'Center speaker pokes into the bottom of the picture.',
    });
  }
  if (s.kind === 'ust') {
    const pr = L.proj,
      top = s.zb,
      cz = L.spk.C.top;
    const cy = Math.min(L.spk.C.y, pr.lens.y),
      beamAt =
        pr.lens.z + ((top - pr.lens.z) * (pr.lens.y - cy)) / (pr.lens.y - s.y);
    if (L.spk.C.y - R.speakers.C.d < pr.lens.y && cz > beamAt - 0.5) {
      fPen += 10;
      issues.push({
        cat: 'fit',
        msg: 'Center speaker clips the UST light path.',
      });
    }
  }
  if (L.proj && (s.kind === 'shelf' || s.kind === 'ceiling')) {
    const st = R.projector.standard,
      ln = L.proj.lens,
      thr = ln.y - s.y,
      tr = thr / s.w,
      shift = (ln.z - (s.zb + s.h / 2)) / s.h;
    L.throw = {dist: thr, ratio: tr, shift};
    const trOut = over(tr, st.trMin, st.trMax);
    if (trOut > 0) {
      fPen += 20 + 60 * trOut;
      hard++;
      issues.push({
        cat: 'fit',
        msg:
          'Throw ratio ' +
          tr.toFixed(2) +
          ' is outside the ' +
          st.trMin +
          ' to ' +
          st.trMax +
          ' zoom range.',
      });
    }
    const shOut = Math.max(0, Math.abs(shift) - st.shiftV);
    if (shOut > 0) {
      fPen += 15 + 60 * shOut;
      hard++;
      issues.push({
        cat: 'fit',
        msg:
          'Needs ' +
          Math.round(Math.abs(shift) * 100) +
          '% vertical lens shift (limit ' +
          st.shiftV * 100 +
          '%).',
      });
    }
    for (const e of L.seats) {
      if (e.y >= ln.y) continue;
      const zBeam = ln.z + ((s.zb - ln.z) * (ln.y - e.y)) / (ln.y - s.y);
      if (zBeam < e.z + R.listener.headTopAboveEar + 2) {
        fPen += 15;
        hard++;
        issues.push({
          cat: 'fit',
          msg: 'Heads at ' + e.label + ' cast a shadow on the screen.',
        });
      }
    }
    const near = Math.min(
      ...L.seats.map((e) => Math.hypot(e.x - ln.x, e.y - ln.y)),
    );
    if (near < 30) {
      fPen += 4;
      issues.push({
        cat: 'fit',
        msg: 'Projector fan is within ' + Math.round(near) + ' in. of a seat.',
      });
    }
    if (ln.hshift && Math.abs(ln.hshift) > 0.3) {
      fPen += 15 + 60 * (Math.abs(ln.hshift) - 0.3);
      hard++;
      issues.push({
        cat: 'fit',
        msg:
          'Needs ' +
          Math.round(Math.abs(ln.hshift) * 100) +
          '% horizontal lens shift to clear the entry doorway (limit about 30%).',
      });
    }
  }
  // walkways: the doorway-to-doorway path and getting to your seat. With a walkways weight of 0 none of this counts.
  const careWalk = weightsOf(R).space > 0,
    wk = walkway(R, L, L.subRects, opts.walkStep),
    minimum = R.walkwayMinimum ?? 30;
  let sPen =
    250 * Math.max(0, 0.3 - wk.open) +
    50 * Math.max(0, wk.detour - 1.1) +
    25 * wk.cross +
    1.5 * Math.max(0, 40 - wk.width);
  if (wk.width < minimum) {
    sPen += 4 * (minimum - wk.width);
    if (careWalk) {
      hard++;
      issues.push({
        cat: 'space',
        msg:
          'Doorway path measures ' +
          wk.width.toFixed(1) +
          ' in. against the ' +
          minimum +
          ' in. minimum.',
      });
    }
  }
  wk.seatAccess.forEach((w, i) => {
    if (w >= 12) return;
    sPen += Math.min(20, (12 - w) * 2) * (i === L.mlp ? 1 : 0.3);
    if (i === L.mlp && careWalk)
      issues.push({
        cat: 'space',
        msg:
          L.seats[i].label +
          ' is hard to get to (' +
          Math.round(w) +
          ' in. gap).',
      });
  });
  // window
  const win = op(R, 'windowD');
  let blocked = 0;
  for (const o of obs) {
    if (o.h <= win.z0 + 2 || Math.min(...o.P.map((q) => q[0])) >= 14) continue;
    const ys = o.P.map((q) => q[1]);
    blocked += Math.max(
      0,
      Math.min(Math.max(...ys), win.to) - Math.max(Math.min(...ys), win.from),
    );
  }
  const wf = blocked / (win.to - win.from);
  fPen += 6 * Math.min(1, wf);
  if (wf > 0.3)
    issues.push({
      cat: 'fit',
      msg:
        'Furniture covers ' +
        Math.round(Math.min(1, wf) * 100) +
        '% of the window wall.',
    });
  const sc = (pen) => 100 * Math.exp(-Math.max(0, pen) / 45);
  const cat = {
    view: sc(vPen),
    speakers: sc(aPen),
    fit: sc(fPen),
    space: sc(sPen),
  };
  const seatB = opts.bass
    ? opts.bass.db.map(bassSeatPen)
    : L.seats.map(() => 0);
  const seatScores = L.seats.map((e, i) => ({
    seat: e.label,
    view: ss(seatV[i]),
    sound: ss(seatA[i] + seatB[i]),
    total: ss(0.5 * seatV[i] + 0.5 * (seatA[i] + seatB[i])),
  }));
  let best = 0;
  seatScores.forEach((q, i) => {
    if (q.total > seatScores[best].total) best = i;
  });
  const res = {
    L,
    V,
    A,
    offAx,
    seatScores,
    best,
    wk,
    issues,
    hard,
    cat,
    vPen,
    aPen,
    fPen,
    sPen,
    reflBad,
  };
  if (opts.bass) {
    res.bass = opts.bass;
    cat.bass = sc(opts.bass.pen);
  }
  res.total = total(R, res);
  return res;
}
function compareLayouts(a, b) {
  return a.hard - b.hard || b.total - a.total;
}
export const DEFAULT_WEIGHTS = {
  view: 27,
  speakers: 27,
  bass: 18,
  fit: 13,
  space: 15,
};
const weightsOf = (R) => ({...DEFAULT_WEIGHTS, ...R.weights});
// Category weights come from room.json (any scale; they're normalized). Each hard violation costs 15 points.
function total(R, res) {
  const w = weightsOf(R),
    c = {...res.cat, bass: res.cat.bass ?? 75};
  const sum = Object.keys(DEFAULT_WEIGHTS).reduce((a, k) => a + w[k], 0) || 1;
  return (
    Object.keys(DEFAULT_WEIGHTS).reduce((a, k) => a + (w[k] * c[k]) / sum, 0) -
    15 * res.hard
  );
}

// ---------- Parameter spaces ----------
function space(R, disp, opt) {
  const H = R.room.h,
    F = frameFor(R, (opt && opt.orient) || 'A', 100),
    W = F.wl,
    D = F.dl,
    sp = [
      ['couchX', 0, W - couchWidth(R)],
      ['backY', 80, D],
      ['lrHalf', 24, 85],
      ['lrY', 16, 48],
      ['ottGap', 10, 22],
      ['ottOff', -45, 60],
      ['hW', 20, 75],
      ['legs', 0, disp.kind === 'ust' ? 2 : 1, 1],
      ['toe', 0, 35],
      ['sAim', 0, 1],
      ['rAim', 0, 1],
      ['shelfC', 0, disp.kind === 'ust' ? 2 : 1, 1],
    ].filter(
      ([k]) =>
        !(k === 'shelfC' && disp.centerOnShelf) &&
        !(k === 'lrHalf' && R.equilateralFronts),
    );
  const seatRange = R.listener.mainSeatRange;
  if (seatRange) sp.push(['seatAt', seatRange[0], seatRange[1]]);
  const sw = disp.kind === 'tv' ? disp.w : screenSize(disp.diag).w;
  // screen anywhere along the front; build() centers it when the front is kept symmetric
  if (!R.symmetricFront) sp.push(['cx', sw / 2 + 3, F.wl - sw / 2 - 3]);
  const lk = R.locks && R.locks.couch;
  if (lk && F.orient === 'A') {
    sp[0] = ['couchX', lk.x - lk.tol, lk.x + lk.tol];
    sp[1] = ['backY', lk.backY - lk.tol, lk.backY + lk.tol];
  }
  if (F.orient === 'BC') sp.push(['dg', 45, 100]);
  if (disp.kind === 'tv') {
    const tr = F.orient === 'BC' ? [3, 24] : disp.tyRange || [3, 24];
    sp.push(['zb', 16, 46]);
    if (tr[1] > tr[0]) sp.push(['ty', tr[0], tr[1]]);
  }
  if (disp.kind === 'shelf' || disp.kind === 'ceiling') sp.push(['zb', 12, 36]);
  if (disp.kind === 'shelf') sp.push(['pz', 54, H - 6]);
  if (disp.kind === 'ceiling') sp.push(['py', 40, D - 10]);
  return sp;
}
function rnd(sp, rng) {
  const p = {};
  for (const [k, lo, hi, int] of sp)
    p[k] = int
      ? Math.floor(rng() * (hi - lo + 1)) + lo
      : lo + rng() * (hi - lo);
  return p;
}
function mulberry(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function withSubs(R, L, subs) {
  L.subs = subs.map((s) => Object.assign({}, s));
  L.subRects = subs.map((s, i) =>
    rectC(s.x, s.y, R.subs.w, R.subs.d, R.subs.h, 'sub', 'Sub ' + (i + 1)),
  );
  return L;
}

function bestSubs(R, L, Q, fov) {
  treat(R, L);
  const wk0 = walkway(R, L),
    cands = subCandidates(R, L, wk0),
    cache = {},
    scored = [];
  for (let i = 0; i < cands.length; i++)
    for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i],
        b = cands[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 24) continue;
      const m = bassMetrics(R, L.seatsR, L.mlp, [a, b], Q, cache);
      scored.push({subs: [a, b], m});
    }
  scored.sort((x, y) => x.m.pen - y.m.pen);
  let best = null;
  for (const c of scored.slice(0, 40)) {
    withSubs(R, L, c.subs);
    const r = evaluate(R, L, {bass: c.m, fov});
    if (weightsOf(R).space > 0 && r.wk.width < wk0.width - 1) continue;
    if (!best || compareLayouts(r, best) < 0)
      best = Object.assign(r, {subs: c.subs});
  }
  if (best) {
    withSubs(R, L, best.subs);
  } else {
    withSubs(R, L, []);
    best = evaluate(R, L, {fov});
    best.subs = [];
    best.hard++;
    best.cat.bass = 0;
    best.total = total(R, best);
    best.issues.push({cat: 'fit', msg: 'No qualifying subwoofer pair found.'});
  }
  return best;
}

// Full optimization for one display scenario. onProgress(frac) optional; returns a Promise.
function optimize(R, disp, opt) {
  opt = Object.assign(
    {
      n: 1800,
      refine: 1400,
      keep: 6,
      seed: 7,
      side: 'right',
      Q: bassQ(R),
      fov: R.fovTarget || 36,
    },
    opt || {},
  );
  const sp = space(R, disp, opt),
    rng = mulberry(
      opt.seed + disp.id.length * 131 + (opt.orient || 'A').charCodeAt(0),
    );
  const base = {side: opt.side, mount: 'auto', orient: opt.orient || 'A'};
  const evalP = (p) => {
    const L = build(R, disp, Object.assign({}, base, p));
    return evaluate(R, L, {fov: opt.fov, walkStep: 4});
  };
  const pool = [];
  const consider = (p, r) => {
    pool.push({p, r});
    if (pool.length > 60) {
      pool.sort((a, b) => compareLayouts(a.r, b.r));
      pool.length = 30;
    }
  };
  return new Promise((resolve) => {
    let i = 0;
    const total0 = opt.n + opt.refine;
    function step() {
      const t0 = Date.now();
      while (Date.now() - t0 < 30 && i < total0) {
        if (i < opt.n) {
          const p = rnd(sp, rng);
          consider(p, evalP(p));
        } else {
          pool.sort((a, b) => compareLayouts(a.r, b.r));
          const src = pool[Math.floor(rng() * Math.min(pool.length, opt.keep))];
          const frac = 1 - (i - opt.n) / opt.refine,
            p = Object.assign({}, src.p);
          for (const [k, lo, hi, int] of sp)
            if (rng() < 0.35)
              p[k] = int
                ? Math.floor(rng() * (hi - lo + 1)) + lo
                : clamp(
                    p[k] + (rng() * 2 - 1) * (hi - lo) * 0.12 * frac,
                    lo,
                    hi,
                  );
          consider(p, evalP(p));
        }
        i++;
      }
      if (opt.onProgress) opt.onProgress((i / total0) * 0.8);
      if (i < total0) return setTimeout(step, 0);
      pool.sort((a, b) => compareLayouts(a.r, b.r));
      const top = [];
      for (const c of pool) {
        if (
          top.every(
            (t) =>
              Math.abs(t.p.backY - c.p.backY) +
                Math.abs(t.p.couchX - c.p.couchX) >
              6,
          )
        )
          top.push(c);
        if (top.length >= 5) break;
      }
      let best = null;
      for (const c of top) {
        const L = build(R, disp, Object.assign({}, base, c.p));
        const r = bestSubs(R, L, opt.Q, opt.fov);
        if (!best || compareLayouts(r, best) < 0)
          best = Object.assign(r, {p: {...base, ...c.p, cx: L.screen.cx}});
      }
      best.refl = reflections(R, best.L);
      best.panels = panelPlan(R, best.L, best.refl);
      if (opt.onProgress) opt.onProgress(1);
      resolve(best);
    }
    step();
  });
}

function current(R, opt) {
  opt = Object.assign({Q: bassQ(R), fov: R.fovTarget || 36}, opt || {});
  const d = R.displays.find((x) => x.current),
    c = R.couch.current,
    o = R.ottoman.current;
  const p = {
    cx: d.current.cx,
    zb: d.current.zb,
    ty: d.current.y,
    legs: 0,
    couchX: c.x,
    backY: c.backY,
    side: c.chaise,
    lrHalf: (R.speakers.FR.current.x - R.speakers.FL.current.x) / 2,
    lrY: R.speakers.FL.current.y,
    ottGap: o.gap,
    ottOff: o.offset,
    seatAt: R.listener.mlpFromCouchLeft,
    mount: 'current',
  };
  const L = withSubs(R, build(R, d, p), R.subs.current);
  L.panelsR = R.panels.current.map((q) => Object.assign({}, q));
  L.treated = true;
  const m = bassMetrics(R, L.seatsR, L.mlp, L.subs, opt.Q, {});
  const r = evaluate(R, L, {bass: m, fov: opt.fov});
  r.p = p;
  r.refl = reflections(R, L);
  r.panels = panelPlan(R, L, r.refl);
  return r;
}

// ---------- Saved results: what results.json keeps for the page ----------
function summarize(R, r) {
  const L = r.L,
    refl = reflections(R, L);
  return {
    p: r.p,
    total: r.total,
    cat: r.cat,
    hard: r.hard,
    issues: r.issues.map((i) => i.msg),
    notes: L.notes,
    layout: {
      F: L.F,
      panels: L.panelsR || [],
      screen: L.screen,
      console: L.console,
      rug: L.rug || null,
      spk: L.spk,
      aim: L.aim,
      toe: L.toe,
      seats: L.seats,
      mlp: L.mlp,
      couch: {
        rects: L.couch.rects,
        backY: L.couch.backY,
        front: L.couch.front,
      },
      ottoman: L.ottoman,
      subs: L.subs,
      proj: L.proj || null,
      stands: L.obstacles.filter((o) => o.kind === 'stand'),
    },
    view: r.V,
    angles: r.A,
    offAx: r.offAx,
    seatScores: r.seatScores,
    best: r.best,
    heat: heatmap(R, L, bassQ(R), R.fovTarget, 6),
    walk: {
      width: r.wk.width,
      path: r.wk.path,
      bottleneck: bottleneckMarker(R, L, r.wk),
      open: r.wk.open,
      detour: r.wk.detour,
      cross: r.wk.cross,
    },
    refl: refl
      .filter((q) => q.si === L.mlp)
      .map((q) => ({
        spk: q.spk,
        wall: q.wall,
        x: q.x,
        y: q.y,
        z: q.z,
        surface: q.surface,
        bad: q.bad,
      })),
    reflBad: refl.filter((q) => q.bad).length,
    reflN: refl.length,
    panels: r.panels,
    bass: r.bass && {seatStd: r.bass.seatStd, flat: r.bass.flat},
  };
}

// Score a saved layout again under the current settings (weights, screen-size target and so on) without searching.
function rescore(R, disp, saved, Q = bassQ(R)) {
  const p = saved.p,
    L = build(R, disp, p);
  treat(R, L);
  withSubs(R, L, saved.layout.subs || []);
  const m = L.subs.length
    ? bassMetrics(R, L.seatsR, L.mlp, L.subs, Q, {})
    : null;
  const r = evaluate(R, L, m ? {bass: m} : {});
  if (!m) {
    r.cat.bass = 0;
    r.hard++;
    r.total = total(R, r);
  }
  r.p = p;
  r.refl = reflections(R, L);
  r.panels = panelPlan(R, L, r.refl);
  return summarize(R, r);
}

// ---------- Full search: every display, every screen wall (just Wall A while the couch is locked), several seeds ----------
// Each job is independent, so callers may run them in parallel; run(jobs) resolves to their summaries in order.
function searchJobs(R) {
  const orients = R.locks?.couch ? ['A'] : ['A', 'B', 'C', 'D', 'BC'],
    seeds = orients.length === 1 ? [7, 11, 31, 47, 59] : [7, 11];
  return R.displays.flatMap((d) =>
    orients.flatMap((orient) =>
      seeds.map((seed) => ({display: d.id, orient, seed})),
    ),
  );
}
async function runSearchJob(R, job) {
  const d = R.displays.find((x) => x.id === job.display);
  return summarize(
    R,
    await optimize(R, d, {seed: job.seed, orient: job.orient}),
  );
}
const runInOrder = (R) => async (jobs) => {
  const out = [];
  for (const job of jobs) out.push(await runSearchJob(R, job));
  return out;
};
async function searchAll(R, run = runInOrder(R)) {
  const jobs = searchJobs(R),
    first = await run(jobs),
    layouts = {};
  jobs.forEach((job, i) => {
    const per = (layouts[job.display] ??= {});
    if (!per[job.orient] || compareLayouts(first[i], per[job.orient]) < 0)
      per[job.orient] = first[i];
  });
  // one more seed on each display's best wall
  const extra = R.displays.map((d) => ({
      display: d.id,
      orient: Object.keys(layouts[d.id]).sort((a, b) =>
        compareLayouts(layouts[d.id][a], layouts[d.id][b]),
      )[0],
      seed: 23,
    })),
    second = await run(extra);
  const scenarios = {};
  extra.forEach((job, i) => {
    const per = layouts[job.display];
    if (compareLayouts(second[i], per[job.orient]) < 0)
      per[job.orient] = second[i];
    scenarios[job.display] = {orient: job.orient, ...per[job.orient]};
  });
  return {scenarios, layouts};
}

export {
  summarize,
  rescore,
  searchJobs,
  runSearchJob,
  searchAll,
  bottleneckMarker,
  compareLayouts,
  heatmap,
  toR,
  build,
  evaluate,
  optimize,
  current,
  speakerAngles,
  reflections,
  bassMetrics,
  walkway,
};
