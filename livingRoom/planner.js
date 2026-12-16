import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';
import {searchAll, searchJobs} from './model.js';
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
const DEFAULT_WEIGHTS = {view: 27, speakers: 27, bass: 18, fit: 13, space: 15};
const CATS = {
  view: 'Picture',
  speakers: 'Speakers',
  bass: 'Bass',
  fit: 'Fit',
  space: 'Walkways',
};
let SAVED = null, // room.json as saved; R is the copy the settings panel edits
  R = null,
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
const nowDisplay = () => R.displays.find((d) => d.current);
const disp = (id) =>
  id === 'current' ? nowDisplay() : R.displays.find((d) => d.id === dId(id));
const weights = () => ({...DEFAULT_WEIGHTS, ...R.weights});
const percent = (k) => {
  const w = weights(),
    sum = Object.keys(DEFAULT_WEIGHTS).reduce((a, q) => a + w[q], 0) || 1;
  return n0((100 * w[k]) / sum);
};
const col = (v) =>
  v >= 70 ? 'var(--ok)' : v >= 45 ? 'var(--warn)' : 'var(--acc)';
const bar = (v) =>
  `<span class="t"><span style="width:${Math.max(3, v)}%;background:${col(v)}"></span></span>`;
const gear = (k) => R.speakers[k].model;
const fromLeft = (L, i) =>
  ft(Math.hypot(L.seats[i].x - L.seats[0].x, L.seats[i].y - L.seats[0].y) + 6);

// How far from the TV you own today to sit so it fills the same share of your view as this option does from your seat.
function previewDistance(r) {
  const fov = r.view[r.layout.mlp].fov;
  return nowDisplay().w / 2 / Math.tan((fov * Math.PI) / 360);
}

// ---------- options ----------
function options() {
  const ids = ['current'].concat(R.displays.map((d) => d.id));
  $('opts').innerHTML = ids
    .map((id) => {
      const r = res(id),
        d = disp(id),
        you = r.view[r.layout.mlp],
        sub =
          id === 'current'
            ? d.short + ' as set up now'
            : d.current
              ? 'same TV, room rearranged'
              : 'room arranged for it',
        cats = Object.keys(CATS)
          .filter((k) => r.cat[k] != null)
          .map(
            (k) =>
              `<span>${CATS[k]}</span>${bar(r.cat[k])}<b>${n0(r.cat[k])}</b>`,
          )
          .join(''),
        size =
          id === 'current'
            ? `You sit ${ft(you.dist)} from the screen`
            : `Looks as big as your ${esc(nowDisplay().short)} from ${ft(previewDistance(r))}`;
      return `<button class="opt ${r.hard ? 'bad' : ''}" data-id="${id}" aria-pressed="${id === dId(cur)}"><span class="nm">${esc(id === 'current' ? 'Today' : d.short)}</span><small>${esc(sub)}</small><span class="sc">${n0(r.total)}</span><span class="cats">${cats}</span><small>Fills ${n0(you.fov)}° of your view. ${size}.${id !== 'current' && Object.keys(RES.layouts[id]).length > 1 ? ' Screen on ' + ORI[r.orient || 'A'].replace(' (now)', '') + '.' : ''}${r.hard ? '<br><span style="color:var(--acc)">Doesn’t fit as specified</span>' : ''}</small></button>`;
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
    rb = b && res(b);
  $('title').textContent = rb
    ? 'Best option: ' +
      disp(b).label.replace(/\s*\(now\)/, '') +
      ', ' +
      n0(rb.total) +
      ' of 100'
    : 'No tested option meets every fit requirement';
  $('lede').innerHTML =
    `Today scores <b>${n0(RES.current.total)}</b>. Select a display to see its tested layout, seat scores and setup measurements. ${weights().space > 0 ? `Each layout needs a ${R.walkwayMinimum ?? 30}″ path between the doorways. ` : ''}To judge a bigger picture before buying, sit at the distance on its card from your ${esc(nowDisplay().short)}: that's how big it would look from your seat.`;
}

// ---------- seats ----------
function seatsPanel(r) {
  const L = r.layout,
    me = L.mlp,
    top = r.best,
    iss = r.issues.concat(r.notes || []);
  $('seats').innerHTML =
    `<h3>Along the couch, left to right</h3><p class="small muted" style="margin:4px 0 8px">Picture and sound combined, out of 100. Your seat (white ring) counts ${n0(100 * (R.listener.mainSeatWeight ?? 0))}% of the score; the other spots share the rest.</p>` +
    r.seatScores
      .map(
        (s, i) =>
          `<div class="seat ${i === me ? 'me' : ''}"><span>${i === me ? 'You' : fromLeft(L, i)}${i === top && i !== me ? ' ★' : ''}</span>${bar(s.total)}<b>${n0(s.total)}</b></div>${i === me ? `<div class="sub">${fromLeft(L, i)} from the left end; picture ${n0(s.view)}, sound ${n0(s.sound)}</div>` : ''}`,
      )
      .join('') +
    (top !== me ? `<p class="small muted">★ highest-scoring spot</p>` : '') +
    (iss.length
      ? `<h3 style="margin-top:14px">Watch-outs</h3><ul class="iss">${iss.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`
      : '');
}

// ---------- setup steps ----------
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
  if (Math.abs(X - E.x) < 4) return 'aimed at your seat';
  return `aimed ${ft(Math.abs(X - E.x))} to the ${X < E.x ? 'left' : 'right'} of your seat`;
}
function steps(r) {
  const L = r.layout,
    s = L.screen,
    F = L.F,
    cr = L.couch.rects,
    p = r.p || {},
    sp = L.spk,
    me = L.mlp,
    it = [],
    dsp = disp(cur);
  const wallTxt =
    F.orient === 'BC' ? 'across the B/C corner' : 'on Wall ' + F.orient;
  const backCorners = [
    [Math.min(cr[0].x0, cr[1].x0), L.couch.backY],
    [Math.max(cr[0].x1, cr[1].x1), L.couch.backY],
  ];
  it.push(
    `<b>Couch:</b> facing ${F.orient === 'BC' ? 'the B/C corner (angled 45°)' : 'Wall ' + F.orient}, chaise on the ${p.side} as you sit. Back corners at ${where(L, ...backCorners[0])} and ${where(L, ...backCorners[1])}.`,
  );
  it.push(
    `<b>Your seat:</b> ${fromLeft(L, me)} from the couch’s left end, ${ft(r.view[me].dist)} from the screen. Sit here, and put the calibration mic here (at ear height, ${ft(R.listener.earZ)}).`,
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
    `<b>Console:</b> ${p.legs === 2 ? 'swap for a low bench (to buy)' : p.legs ? 'legs off' : 'legs on'}, ${n0(L.console.h)}″ tall and ${n0(L.console.y1 - L.console.y0)}″ deep${L.console.y1 - L.console.y0 > R.console.d + 1 ? ` (yours is ${R.console.d}″, so this means a deeper one or a shelf extension)` : ''}${L.console.y0 > 0.5 ? `, pulled ${ft(L.console.y0)} out so its front lines up with the TV` : F.orient === 'BC' ? ', pushed back into the corner' : ', against the wall'}. <b>Center (${esc(gear('C'))}):</b> ${sp.C.mount || 'on top'}${p.shelfC ? ' (tweeter about ' + ft(sp.C.z) + ' high)' : ''}.`,
  );
  it.push(
    `<b>Fronts (${esc(gear('FL'))}):</b> tweeters at ${where(L, sp.FL.x, sp.FL.y)} and ${where(L, sp.FR.x, sp.FR.y)}, toed in <b>${n0(L.toe)}°</b>.`,
  );
  const wallOnly = (m) =>
    esc(
      (m || '')
        .replace(', ear height + 6 in.', '')
        .replace(', near ceiling', ''),
    );
  it.push(
    `<b>Surrounds (${esc(gear('SL'))}):</b> ${wallOnly(sp.SL.mount)} at ${where(L, sp.SL.x, sp.SL.y)}, and ${wallOnly(sp.SR.mount)} at ${where(L, sp.SR.x, sp.SR.y)}, tweeters ${ft(sp.SL.z)} (left) and ${ft(sp.SR.z)} (right) high. Left ${aimText(L, 'SL')}, right ${aimText(L, 'SR')}.`,
  );
  it.push(
    `<b>Front heights (${esc(gear('TFL'))}):</b> ${F.orient === 'BC' ? 'on the corner walls, as close behind the fronts as the walls allow' : 'directly above the fronts'}, ${ft(R.room.h - sp.TFL.z)} below the ceiling: ${wallOnly(sp.TFL.mount)} at ${where(L, sp.TFL.x, sp.TFL.y)} and ${wallOnly(sp.TFR.mount)} at ${where(L, sp.TFR.x, sp.TFR.y)}.`,
  );
  it.push(
    `<b>Rear heights (${esc(gear('TRL'))}):</b> ${wallOnly(sp.TRL.mount)} at ${where(L, sp.TRL.x, sp.TRL.y)} and ${wallOnly(sp.TRR.mount)} at ${where(L, sp.TRR.x, sp.TRR.y)}, ${ft(R.room.h - sp.TRL.z)} below the ceiling, ${aimText(L, 'TRL')}.`,
  );
  if ((L.subs || []).length)
    it.push(
      `<b>Subs (${esc(R.subs.model)})</b>, against the wall and out of every walking path: ` +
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
    `<b>Ottoman and rug:</b> ottoman ${ft(p.ottGap != null ? p.ottGap : 14)} in front of the couch; rug centered at ${where(L, L.rug.x, L.rug.y)}, where the model counts ${r.panels.find((q) => q.floor)?.rug ?? 0} floor reflections on it.`,
  );
  const pw = (q) => (q.wall === 'A' || q.wall === 'C' ? 'D' : 'A');
  if ((L.panels || []).length)
    it.push(
      `<b>Your acoustic panels:</b> ` +
        L.panels
          .map(
            (q) =>
              `${esc(q.model)} on Wall ${q.wall}, centered ${ft(q.c)} from Wall ${pw(q)} and ${ft(q.zc)} up${q.sbir ? ' (behind a front tower)' : ''}`,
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
function howScored() {
  $('how').innerHTML = [
    `Overall = ${percent('view')}% picture, ${percent('speakers')}% speaker placement and aim, ${percent('bass')}% bass evenness, ${percent('fit')}% fit (nothing overlapping, sticking out of the room, covering a doorway or blocking the window), ${percent('space')}% walkways (a ${R.walkwayMinimum ?? 30}″ path between the doorways, room to get to your seat, how much floor you can walk on, how direct the doorway-to-doorway path is, and how much of it crosses in front of the screen). Each requirement a layout fails costs 15 more; with walkways at 0, the path minimum isn't a requirement.`,
    `Screen size: the picture scores full marks when it fills ${R.fovTarget - 3}° to ${R.fovTarget + 5}° of the view across (target ${R.fovTarget}°). ${R.fovNote}`,
    R.listener.mainSeatNote,
    'Subs may only go against a wall, at least 20″ from every walking path and 2′ from each doorway, and may not narrow the walkway. Front heights sit directly above the front towers. Coral marks are first reflections from the front three speakers to your seat that land on a bare wall, ceiling, floor or glass.',
    'The colored layer scores every point in the room the same way as the couch spots, so you can see where extra chairs work. Each spot gets a picture score (how much of your view the screen fills, height, off-angle) and a sound score (Dolby 5.x.4 speaker angles, how far off each speaker’s axis you sit, and bass evenness).',
    'Speaker behavior: ' +
      Object.values(R.speakers)
        .map((s) => s.model + ': ' + (s.directivity || ''))
        .filter((v, i, a) => a.indexOf(v) === i)
        .join(' '),
    ...R.displays.map((d) => d.label + ': ' + (d.source || '')),
    ...R.assumptions,
    R.symmetricFront && R.symmetricNote,
    R.equilateralFronts && R.equilateralNote,
    R.locks?.note,
  ]
    .filter(Boolean)
    .map((a) => `<li>${esc(a)}</li>`)
    .join('');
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
    `Walkway bottleneck: ${width.toFixed(1)}″${between} (${R.walkwayMinimum ?? 30}″ minimum).`;
  options();
  seatsPanel(r);
  steps(r);
  drawRoom?.(r);
}
function render() {
  headline();
  howScored();
  select(cur);
}

// ---------- settings: re-score the saved layouts, or search again, in workers ----------
// Each request gets its own workers; a newer request stops the older one's.
let live = [];
function inWorkers(messages, onEach) {
  const size = Math.max(
      1,
      Math.min(messages.length, (navigator.hardwareConcurrency || 4) - 1),
    ),
    mine = Array.from(
      {length: size},
      () => new Worker(new URL('worker.js', import.meta.url), {type: 'module'}),
    );
  live.push(...mine);
  return new Promise((resolve, reject) => {
    const out = new Array(messages.length);
    let next = 0,
      done = 0;
    const feed = (w) => {
      if (next >= messages.length) return;
      const k = next++;
      w.onmessage = ({data}) => {
        out[k] = data;
        onEach?.();
        if (++done < messages.length) return feed(w);
        for (const t of mine) t.terminate();
        live = live.filter((t) => !mine.includes(t));
        resolve(out);
      };
      w.postMessage(messages[k]);
    };
    for (const w of mine) {
      w.onerror = (e) => reject(new Error(e.message));
      feed(w);
    }
  });
}
function stopWorkers() {
  for (const w of live) w.terminate();
  live = [];
}
const fail = (e) => ($('status').textContent = 'Failed: ' + e.message);
const changed = () => JSON.stringify(R) !== JSON.stringify(SAVED);
function rescore() {
  stopWorkers();
  $('status').textContent = 'Re-scoring…';
  inWorkers([{job: 'rescore', R, RES}])
    .then(([data]) => {
      RES = data;
      $('status').textContent = changed()
        ? 'Scores use your settings. Layouts were searched with room.json’s; search again to fit them to these settings.'
        : '';
      render();
    })
    .catch(fail);
}
async function search() {
  stopWorkers();
  const t = Date.now(),
    total = searchJobs(R).length + R.displays.length + 1;
  let done = 0;
  const tick = () =>
    ($('status').textContent = `Searching… ${n0((100 * ++done) / total)}%`);
  $('status').textContent = 'Searching…';
  try {
    const run = (jobs) =>
      inWorkers(
        jobs.map((job) => ({job: 'run', R, run: job})),
        tick,
      );
    const [{scenarios, layouts}, [current]] = await Promise.all([
      searchAll(R, run),
      inWorkers([{job: 'current', R}], tick),
    ]);
    RES = {
      generated: new Date().toISOString(),
      locks: R.locks,
      symmetricFront: !!R.symmetricFront,
      equilateralFronts: !!R.equilateralFronts,
      current,
      scenarios,
      layouts,
    };
    $('status').textContent =
      `Searched in ${n0((Date.now() - t) / 1000)} s.` +
      (changed()
        ? ' To keep these settings, copy them into room.json and run node precompute.js.'
        : '');
    render();
  } catch (e) {
    fail(e);
  }
}
function settings() {
  const gui = new GUI({
      container: $('settings'),
      title: 'Settings (this visit only)',
    }),
    w = (R.weights = {...weights()}),
    state = {lockBack: !!R.locks};
  const searchButton = gui.add({search}, 'search').name('Search again');
  const f = gui.addFolder('How much each thing matters');
  for (const k of Object.keys(CATS))
    f.add(w, k, 0, 50, 1).name(CATS[k]).onFinishChange(rescore);
  const more = gui.addFolder('Targets and locks');
  more
    .add(R, 'fovTarget', 25, 70, 1)
    .name('Screen size target °')
    .onFinishChange(rescore);
  more
    .add(R.listener, 'mainSeatWeight', 0, 1, 0.05)
    .name('Your seat’s share')
    .onFinishChange(rescore);
  more
    .add(R, 'walkwayMinimum', 20, 40, 1)
    .name('Walkway minimum ″')
    .onFinishChange(rescore);
  more
    .add(state, 'lockBack')
    .name('Lock couch and back speakers')
    .onChange((on) => {
      R.locks = on ? structuredClone(SAVED.locks) : null;
      $('status').textContent = on
        ? 'Search again to see layouts with the couch, surrounds and rear heights where they are now.'
        : 'Search again to see layouts with everything free to move, and the screen on any wall.';
    });
  more
    .add(R, 'symmetricFront')
    .name('Symmetric front wall')
    .onChange((on) => {
      $('status').textContent = on
        ? 'Search again to center the screen, R2, R5s and R8s on the screen wall, with two matching panels mirrored on it. The subs still go wherever is best.'
        : 'Search again to let the screen and front speakers slide along the wall.';
    });
  more
    .add(R, 'equilateralFronts')
    .name('Equilateral fronts')
    .onChange((on) => {
      $('status').textContent = on
        ? 'Search again to space the R5s so they make an equilateral triangle with your seat (30° each side).'
        : 'Search again to let the R5s spread to any width.';
    });
  more.close();
  gui.$children.append(searchButton.domElement); // after the weights, so you adjust first and then search
  gui.add({reset: () => location.reload()}, 'reset').name('Reset to room.json');
}

(async () => {
  try {
    [SAVED, RES] = await Promise.all(
      ['room.json', 'results.json'].map(async (file) => {
        const response = await fetch(file);
        if (!response.ok)
          throw new Error(file + ' (HTTP ' + response.status + ')');
        return response.json();
      }),
    );
    R = structuredClone(SAVED);
    R.weights = {...weights()};
    SAVED.weights = {...R.weights};
    try {
      drawRoom = createRoomScene(R);
    } catch (error) {
      $('stage').textContent =
        '3D view unavailable. Seat scores and setup measurements are below.';
      console.warn('3D view unavailable', error);
    }
    $('ear').textContent = ft(R.listener.earZ);
    settings();
    function selectHash() {
      const [id, orient, extra] = location.hash.slice(1).split('@');
      const valid =
        R.displays.some((d) => d.id === id) &&
        (!orient || Object.hasOwn(RES.layouts[id], orient));
      cur =
        valid && extra === undefined
          ? orient
            ? id + '@' + orient
            : id
          : 'current';
      render();
    }
    selectHash();
    window.addEventListener('hashchange', selectHash);
  } catch (e) {
    $('lede').textContent = 'Could not load the room data: ' + e.message;
  }
})();
