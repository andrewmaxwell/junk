import {createRoomScene, toRoom} from './scene.js';

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[
        c
      ],
  );
const ft = (v) => {
  if (v < 0) return '−' + ft(-v);
  const n = Math.round(v),
    f = Math.floor(n / 12),
    i = n % 12;
  return f ? f + '′ ' + i + '″' : i + '″';
};
const n0 = (v) => Math.round(v);
let R = null,
  RES = null,
  cur = 'current',
  drawRoom = null;
const ORI = {
  A: 'Wall A (now)',
  B: 'Wall B',
  C: 'Wall C',
  D: 'Wall D',
  BC: 'B/C corner',
};
const res = (id) => {
  if (id === 'current') return RES.current;
  const [d, o] = id.split('@');
  return o ? RES.layouts[d][o] : RES.scenarios[d];
};
const dId = (id) => id.split('@')[0];
const disp = (id) =>
  id === 'current'
    ? R.displays.find((d) => d.current)
    : R.displays.find((d) => d.id === dId(id));
// ---------- text ----------
const avg = (r) =>
  r.seatScores.reduce((a, s) => a + s.total, 0) / r.seatScores.length;
const mine = (r) => r.seatScores[r.best];
function options() {
  const ids = ['current'].concat(R.displays.map((d) => d.id));
  $('opts').innerHTML = ids
    .map((id) => {
      const r = res(id),
        m = mine(r),
        v = r.view[r.best];
      return `<button class="opt ${r.hard ? 'bad' : ''}" data-id="${id}" aria-pressed="${id === dId(cur)}"><span class="nm">${esc(id === 'current' ? 'Today' : disp(id).short)}</span><small>${id === 'current' ? '65″ C1 as set up now' : id === 'c1_65' ? 'same TV, room rearranged' : 'room arranged for it'}</small><span class="sc">${n0(r.total)}</span><small>Best spot: picture ${n0(m.view)}, sound ${n0(m.sound)}<br>Screen fills ${n0(v.fov)}° of the view there<br>Whole-couch average ${n0(avg(r))}<br>Room openness ${n0(r.cat.space)}${id !== 'current' ? ', screen on ' + ORI[r.orient || 'A'].replace(' (now)', '') : ''}${r.hard ? '<br><span style="color:var(--acc)">Doesn’t fit as specified</span>' : ''}</small></button>`;
    })
    .join('');
  for (const b of $('opts').querySelectorAll('button'))
    b.onclick = () => select(b.dataset.id);
  const d = dId(cur);
  if (d === 'current' || Object.keys(RES.layouts[d]).length < 2) {
    $('ori').innerHTML = '';
    return;
  }
  const best = RES.scenarios[d].orient,
    sel = cur.includes('@') ? cur.split('@')[1] : best;
  $('ori').innerHTML =
    '<span class="lab">Where the screen goes:</span>' +
    Object.keys(ORI)
      .filter((o) => RES.layouts[d][o])
      .map((o) => {
        const q = RES.layouts[d][o];
        return `<button data-o="${o}" class="${q.hard ? 'no' : ''}" aria-pressed="${o === sel}" title="${esc(q.hard ? q.issues.join(' ') : '')}">${ORI[o]} · ${q.hard ? 'doesn’t fit' : n0(q.total)}${o === best ? ' ★' : ''}</button>`;
      })
      .join('');
  for (const b of $('ori').querySelectorAll('button'))
    b.onclick = () => select(b.dataset.o === best ? d : d + '@' + b.dataset.o);
}
function headline() {
  const ids = R.displays
      .map((d) => d.id)
      .filter((id) => !res(id).hard)
      .sort((a, b) => res(b).total - res(a).total),
    b = ids[0],
    rb = b && res(b),
    now = RES.current;
  $('title').textContent = rb
    ? 'Best option: ' +
      disp(b).label.replace(/\s*\(now\)/, '') +
      ', ' +
      n0(rb.total) +
      ' of 100'
    : 'No tested option meets every fit requirement';
  $('lede').innerHTML =
    `Today scores <b>${n0(now.total)}</b>. Select a display to see its tested layout, seat scores and setup measurements. Each layout needs a ${R.walkwayMinimum ?? 30}″ path between the doorways.`;
}
function seatsPanel(r) {
  const L = r.layout,
    b = r.best,
    iss = r.issues.concat(r.notes || []);
  const col = (v) =>
    v >= 70 ? 'var(--ok)' : v >= 45 ? 'var(--warn)' : 'var(--acc)';
  $('seats').innerHTML =
    `<h3>Along the couch, left to right</h3><p class="small muted" style="margin:4px 0 8px">Picture and sound combined, out of 100. Every sampled spot counts equally. The white ring marks the highest score.</p>` +
    r.seatScores
      .map(
        (s, i) =>
          `<div class="seat ${i === b ? 'me' : ''}"><span>${i === b ? 'Best' : ft(Math.hypot(L.seats[i].x - L.seats[0].x, L.seats[i].y - L.seats[0].y) + 6)}</span><span class="t"><span style="width:${Math.max(3, s.total)}%;background:${col(s.total)}"></span></span><b>${n0(s.total)}</b></div>${i === b ? `<div class="sub">${ft(Math.hypot(L.seats[i].x - L.seats[0].x, L.seats[i].y - L.seats[0].y) + 6)} from the left end; picture ${n0(s.view)}, sound ${n0(s.sound)}</div>` : ''}`,
      )
      .join('') +
    (iss.length
      ? `<h3 style="margin-top:14px">Watch-outs</h3><ul class="iss">${iss.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`
      : '');
}
function where(L, x, y) {
  const [X, Y] = toRoom(L, x, y),
    W = R.room.w,
    D = R.room.d;
  return `${X < W / 2 ? ft(X) + ' from Wall D' : ft(W - X) + ' from Wall B'}, ${Y < D / 2 ? ft(Y) + ' from Wall A' : ft(D - Y) + ' from Wall C'}`;
}
function aimText(L, k) {
  const a = L.aim[k],
    P = L.spk[k],
    E = L.seats[L.mlp];
  if (P.mount === 'as now') return 'aimed as installed';
  if (Math.abs(a[1]) < 0.15) return 'aimed across the room';
  const t = (E.y - P.y) / a[1],
    X = P.x + a[0] * t;
  if (Math.abs(X - E.x) < 4) return 'aimed toward the middle couch sample';
  return `aimed ${ft(Math.abs(X - E.x))} to the ${X < E.x ? 'left' : 'right'} of the middle couch sample`;
}
function steps(r) {
  const L = r.layout,
    s = L.screen,
    F = L.F,
    cr = L.couch.rects,
    p = r.p || {},
    sp = L.spk,
    it = [],
    dsp = disp(cur);
  const wallTxt =
    F.orient === 'BC' ? 'across the B/C corner' : 'on Wall ' + F.orient;
  const backCorners = L.couch.back?.poly.slice(2).reverse() ?? [
    [Math.min(cr[0].x0, cr[1].x0), L.couch.backY],
    [Math.max(cr[0].x1, cr[1].x1), L.couch.backY],
  ];
  it.push(
    `<b>Couch:</b> facing ${F.orient === 'BC' ? 'the B/C corner (angled 45°)' : 'Wall ' + F.orient}${L.couch.yaw ? `, turned ${Math.abs(n0(L.couch.yaw))}° ${L.couch.yaw > 0 ? 'clockwise' : 'counterclockwise'} (seen from above)` : ''}, chaise on the ${p.side} as you sit. Back corners at ${where(L, ...backCorners[0])} and ${where(L, ...backCorners[1])}. The best spot is ${ft(Math.hypot(L.seats[r.best].x - L.seats[0].x, L.seats[r.best].y - L.seats[0].y) + 6)} from the couch’s left end, ${ft(r.view[r.best].dist)} from the screen.`,
  );
  if (s.kind === 'tv')
    it.push(
      `<b>${esc(dsp.short)}:</b> ${wallTxt}, screen center at ${where(L, s.cx, s.y)}, bottom edge ${ft(s.zb)} off the floor${F.orient === 'BC' ? ' (corner arm or stand)' : `, face ${ft(s.y)} out from the wall`}.`,
    );
  else if (s.kind === 'ust')
    it.push(
      `<b>${dsp.diag}″ ALR screen:</b> ${wallTxt}, center at ${where(L, s.cx, s.y)}, bottom edge ${ft(s.zb)} off the floor (top ${ft(s.zb + s.h)}). <b>Projector:</b> on the console, centered, back of the unit ${ft(L.proj.y - L.proj.body.d / 2 - s.y)} from the screen${L.proj.riser > 0.2 ? `, on a ${L.proj.riser.toFixed(1)}″ riser` : ''}.`,
    );
  else
    it.push(
      `<b>${esc(dsp.short)}:</b> ${wallTxt}, bottom edge ${ft(s.zb)} off the floor. Projector lens at ${where(L, L.proj.lens.x, L.proj.lens.y)}, ${ft(L.proj.lens.z)} high.`,
    );
  it.push(
    `<b>Console:</b> ${p.legs === 2 ? 'swap for a low bench (to buy)' : p.legs ? 'legs off' : 'legs on'}, ${n0(L.console.h)}″ tall and ${n0(L.console.y1 - L.console.y0)}″ deep${L.console.y1 - L.console.y0 > R.console.d + 1 ? ` (yours is ${R.console.d}″, so this means a deeper one or a shelf extension)` : ''}${L.console.y0 > 0.5 ? `, pulled ${ft(L.console.y0)} out so its front lines up with the TV` : F.orient === 'BC' ? ', pushed back into the corner' : ', against the wall'}. <b>R2 Meta:</b> ${sp.C.mount || 'on top'}${p.shelfC ? ' (tweeter about ' + ft(sp.C.z) + ' high)' : ''}.`,
  );
  it.push(
    `<b>R5 Metas:</b> tweeters at ${where(L, sp.FL.x, sp.FL.y)} and ${where(L, sp.FR.x, sp.FR.y)}, toed in <b>${n0(L.toe)}°</b>.`,
  );
  it.push(
    `<b>UB5 surrounds:</b> ${esc((sp.SL.mount || '').replace(', ear height + 6 in.', ''))} at ${where(L, sp.SL.x, sp.SL.y)}, and ${esc((sp.SR.mount || '').replace(', ear height + 6 in.', ''))} at ${where(L, sp.SR.x, sp.SR.y)}, tweeters ${ft(sp.SL.z)} (left) and ${ft(sp.SR.z)} (right) high. Left ${aimText(L, 'SL')}, right ${aimText(L, 'SR')}.`,
  );
  it.push(
    `<b>R8 Metas (front heights):</b> ${F.orient === 'BC' ? 'on the corner walls, as close behind the R5s as the walls allow' : 'directly above the R5s'}, ${ft(R.room.h - sp.TFL.z)} below the ceiling: ${esc(sp.TFL.mount || '').replace(', near ceiling', '')} at ${where(L, sp.TFL.x, sp.TFL.y)} and ${esc(sp.TFR.mount || '').replace(', near ceiling', '')} at ${where(L, sp.TFR.x, sp.TFR.y)}.`,
  );
  it.push(
    `<b>Prime Elevations (rear heights):</b> ${esc(sp.TRL.mount || '').replace(', near ceiling', '')} at ${where(L, sp.TRL.x, sp.TRL.y)} and ${esc(sp.TRR.mount || '').replace(', near ceiling', '')} at ${where(L, sp.TRR.x, sp.TRR.y)}, ${ft(R.room.h - sp.TRL.z)} below the ceiling, ${aimText(L, 'TRL')}.`,
  );
  if ((L.subs || []).length)
    it.push(
      `<b>Subs</b> (against the wall, out of every walking path): ` +
        L.subs
          .map((b) => {
            const W = R.room.w,
              D = R.room.d;
            return `${b.x < W / 2 ? ft(b.x) + ' from Wall D' : ft(W - b.x) + ' from Wall B'}, ${b.y < D / 2 ? ft(b.y) + ' from Wall A' : ft(D - b.y) + ' from Wall C'}${b.where ? ' (' + esc(b.where) + ')' : ''}`;
          })
          .join('; ') +
        '. Measurements are to the cabinet center.',
    );
  it.push(
    `<b>Ottoman and rug:</b> ottoman ${ft(p.ottGap != null ? p.ottGap : 14)} in front of the couch; rug centered at ${where(L, L.rug.x, L.rug.y)}, where the model counts ${r.panels.find((q) => q.floor)?.rug ?? 0} floor reflections on it.${L.tables.length ? ` Add ${L.tables.length === 1 ? 'an end table' : 'two end tables'} at the couch ends.` : ''}`,
  );
  const pw = (q) => (q.wall === 'A' || q.wall === 'C' ? 'D' : 'A'),
    names = {
      A1: 'SlatFusor 2S',
      A2: 'SlatFusor 2S',
      C1: '47″ square (4× SlatFusor 1S)',
    };
  if ((L.panels || []).length)
    it.push(
      `<b>Your GIK panels:</b> ` +
        L.panels
          .map(
            (q) =>
              `${esc(names[q.id] || q.model)} on Wall ${q.wall}, centered ${ft(q.c)} from Wall ${pw(q)} and ${ft(q.zc)} up${q.sbir ? ' (behind a front tower)' : ''}`,
          )
          .join('; ') +
        '.',
    );
  const pl = r.panels
    .filter((q) => !q.none && !q.front && !q.floor)
    .map((q) =>
      q.wall === 'Ceiling'
        ? `a ceiling cloud ${ft(q.b0)} to ${ft(q.b1)} from Wall A`
        : `Wall ${q.wall} from ${ft(q.a0)} to ${ft(q.a1)} from Wall ${pw(q)}`,
    );
  if (pl.length)
    it.push(
      `<b>If you add panels:</b> the remaining coral marks are on ${pl.join('; ')}.`,
    );
  $('steps').innerHTML = it.map((x) => `<li>${x}</li>`).join('');
}
function select(id) {
  cur = id;
  history.replaceState(null, '', '#' + id);
  const r = res(id);
  const {width, bottleneck} = r.walk;
  const limits = bottleneck?.surfaces?.map((s) => s.label) ?? [];
  const between =
    limits.length === 2
      ? ' between ' + limits.join(' and ')
      : limits.length
        ? ' beside ' + limits[0]
        : '';
  $('walkway').textContent =
    'Walkway bottleneck: ' +
    width.toFixed(1) +
    '″' +
    between +
    ' (' +
    (R.walkwayMinimum ?? 30) +
    '″ minimum).';
  options();
  seatsPanel(r);
  steps(r);
  drawRoom?.(r);
}
(async () => {
  try {
    [R, RES] = await Promise.all([
      ...['room.json', 'results.json'].map(async (file) => {
        const response = await fetch(file);
        if (!response.ok)
          throw new Error(file + ' (HTTP ' + response.status + ')');
        return response.json();
      }),
    ]);
    try {
      drawRoom = createRoomScene(R, () => res(cur));
    } catch (error) {
      $('stage').textContent =
        '3D view unavailable. Seat scores and setup measurements are below.';
      console.warn('3D view unavailable', error);
    }
    $('how').innerHTML = [
      `Overall = 27% picture, 27% speaker placement and aim, 18% bass evenness, 13% fit (${R.walkwayMinimum ?? 30}″ path between doorways, a surface you can reach, nothing blocking), 15% openness (how much floor you can walk on, how direct the doorway-to-doorway path is, and how much of it crosses in front of the screen).`,
      `Screen size: the picture scores full marks when it fills ${R.fovTarget - 3}° to ${R.fovTarget + 5}° of the view across (target ${R.fovTarget}°). ${R.fovNote}`,
      'Subs may only go against a wall, at least 20″ from every walking path and 2′ from each doorway, and may not narrow the walkway. Front heights sit directly above the front towers. Coral marks are first reflections from the front three speakers to your seat that land on a bare wall, ceiling, floor or glass.',
      'Eleven spots spread along the couch all count the same, and the colored layer scores every point in the room the same way, so you can see where extra chairs work. Each seat gets a picture score (how much of your view the screen fills, height, off-angle) and a sound score (Dolby 5.x.4 speaker angles, how far off each speaker’s axis you sit, and bass evenness).',
      'Speaker behavior: ' +
        Object.values(R.speakers)
          .map((s) => s.model + ': ' + (s.directivity || ''))
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(' '),
      ...R.displays.map((d) => d.label + ': ' + (d.source || '')),
      ...R.assumptions,
      R.locks?.note,
    ]
      .filter(Boolean)
      .map((a) => `<li>${esc(a)}</li>`)
      .join('');
    function selectHash() {
      const [id, orient, extra] = location.hash.slice(1).split('@');
      const valid =
        R.displays.some((d) => d.id === id) &&
        (!orient || Object.hasOwn(RES.layouts[id], orient));
      select(
        valid && extra === undefined
          ? orient
            ? id + '@' + orient
            : id
          : 'current',
      );
    }
    $('ear').textContent = ft(R.listener.earZ);
    headline();
    selectHash();
    window.addEventListener('hashchange', selectHash);
  } catch (e) {
    $('lede').textContent = 'Could not load the room data: ' + e.message;
  }
})();
