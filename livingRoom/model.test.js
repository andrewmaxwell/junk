import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as HT from './model.js';
const readJSON = (file) =>
  JSON.parse(fs.readFileSync(new URL(file, import.meta.url)));
const room = readJSON('room.json');

test('the baseline uses measured tweeters and enforces the stated walkway minimum', () => {
  const baseline = HT.current(room);
  for (const [key, speaker] of Object.entries(room.speakers)) {
    for (const axis of ['x', 'y', 'z']) {
      assert.equal(
        baseline.L.spk[key][axis],
        speaker.current[axis],
        key + '.' + axis,
      );
    }
  }
  // the measured path is 30 in. wide; with walkways weighted, a 31 in. minimum fails it
  const walking = {...room, weights: {...room.weights, space: 15}};
  assert.equal(baseline.wk.width, 30);
  assert.equal(
    HT.evaluate({...walking, walkwayMinimum: 30}, baseline.L).hard,
    0,
  );
  const stricter = HT.evaluate({...walking, walkwayMinimum: 31}, baseline.L);
  assert.equal(stricter.hard, 1);
  assert.ok(
    stricter.issues.some((issue) => issue.msg.includes('31 in. minimum')),
  );
});

test('an off-center listener facing the picture sees a centered speaker straight ahead', () => {
  const L = HT.current(room).L;
  const ear = L.seats[0];
  L.spk.C = {x: L.screen.cx, y: L.screen.y, z: ear.z};
  assert.equal(HT.speakerAngles(L, ear).C.az, 0);
});

test('sitting in line with the screen beats turning to face it', () => {
  const L = HT.current(room).L;
  const centered = HT.evaluate(room, L).seatScores.find(
    (s) => s.seat === 'Your seat',
  );
  const p = {
    ...L.p,
    seatAt: (L.p.seatAt ?? room.listener.mlpFromCouchLeft) - 20,
  };
  const L2 = HT.build(room, room.displays[0], p);
  const off = HT.evaluate(room, L2).seatScores.find(
    (s) => s.seat === 'Your seat',
  );
  assert.ok(
    Math.abs(L2.seats[L2.mlp].x - L2.screen.cx) >
      Math.abs(L.seats[L.mlp].x - L.screen.cx),
  );
  assert.ok(off.sound < centered.sound);
});

test('optimized sub positions reproduce the winning acoustic and walkway metrics', async () => {
  const r = await HT.optimize(room, room.displays[1], {n: 12, refine: 8});
  assert.equal(r.L.subs.length, 2);
  assert.deepEqual(r.L.subs, r.subs);
  const bass = HT.bassMetrics(room, r.L.seatsR, r.L.mlp, r.L.subs, room.bass.q);
  assert.equal(r.bass.flat, bass.flat);
  assert.equal(r.bass.seatStd, bass.seatStd);
  assert.equal(HT.walkway(room, r.L, r.L.subRects).width, r.wk.width);
});

test('the bass model matches the measured sub responses at your seat', () => {
  const calib = readJSON('calib_summary.json'),
    mic = room.calibration.trilateratedMLP,
    spots = [-6, 6].flatMap((dx) =>
      [-6, 6].map((dy) => ({x: mic.x + dx, y: mic.y + dy, z: mic.z})),
    ),
    freqs = Array.from({length: 22}, (_, i) => 20 * 2 ** (i / 12)); // 20 to 70 Hz and up, the model's grid below 100 Hz
  room.subs.current.forEach((sub, k) => {
    const m = HT.bassMetrics(room, spots, 0, [sub], room.bass.q),
      pred = freqs.map(
        (_, i) =>
          10 * Math.log10(m.db.reduce((a, r) => a + 10 ** (r[i] / 10), 0) / 4),
      ),
      meas = freqs.map((f) => {
        const j = calib.freqs.findIndex((g, n) => calib.freqs[n + 1] > f),
          t = (f - calib.freqs[j]) / (calib.freqs[j + 1] - calib.freqs[j]),
          mag = calib.mag['SW' + (k + 1)];
        return mag[j] * (1 - t) + mag[j + 1] * t;
      }),
      off = meas.reduce((a, v, i) => a + v - pred[i], 0) / freqs.length,
      rms = Math.sqrt(
        meas.reduce((a, v, i) => a + (v - pred[i] - off) ** 2, 0) /
          freqs.length,
      );
    assert.ok(rms < 5, 'SW' + (k + 1) + ' is off by ' + rms.toFixed(1) + ' dB');
  });
});

test('speaker locks preserve physical positions and aim when the screen frame changes', () => {
  const baseline = HT.current(room);
  const rotated = HT.build(room, room.displays[0], {
    ...baseline.p,
    orient: 'B',
    mount: 'auto',
  });
  for (const key of room.locks.speakers) {
    const speaker = rotated.spk[key];
    const [x, y] = HT.toR(rotated.F, speaker.x, speaker.y);
    assert.ok(Math.abs(x - room.speakers[key].current.x) < 1e-9);
    assert.ok(Math.abs(y - room.speakers[key].current.y) < 1e-9);
    const [dx, dy, dz] = rotated.aim[key];
    const world = [
      dx * rotated.F.r[0] + dy * rotated.F.b[0],
      dx * rotated.F.r[1] + dy * rotated.F.b[1],
      dz,
    ];
    world.forEach((v, axis) =>
      assert.ok(Math.abs(v - baseline.L.aim[key][axis]) < 1e-9),
    );
  }
});

test('equilateral fronts and the R2 shelf hold in every searched layout', () => {
  const results = readJSON('results.json'),
    d = room.displays.find((x) => x.id === 'aeth120');
  assert.ok(room.equilateralFronts && d.centerOnShelf);
  const {spk, seats, mlp} = results.scenarios.aeth120.layout,
    you = seats[mlp],
    span = Math.hypot(spk.FR.x - spk.FL.x, spk.FR.y - spk.FL.y);
  for (const k of ['FL', 'FR'])
    assert.ok(
      Math.abs(Math.hypot(spk[k].x - you.x, spk[k].y - you.y) - span) < 2,
    );
  assert.equal(spk.C.mount, 'open shelf in the console');
  const {panels} = results.scenarios.aeth120.layout;
  for (const pn of room.panels.current.filter((q) => q.behind)) {
    const placed = panels.find((q) => q.id === pn.id);
    assert.equal(placed.wall, 'A');
    assert.ok(Math.abs(placed.c - spk[pn.behind].x) < pn.w / 2);
  }
});

test('a feasible candidate outranks an infeasible one with a higher score', () => {
  assert.ok(HT.compareLayouts({hard: 0, total: 40}, {hard: 1, total: 60}) < 0);
});

test('bottleneck marks the minimum clearance on the saved route in room coordinates', () => {
  const r = HT.current(room);
  const marker = HT.bottleneckMarker(room, r.L, r.wk);
  assert.ok(r.wk.path.some(([x, y]) => marker.x === x && marker.y === y));
  assert.deepEqual(
    new Set(marker.surfaces.map((s) => s.label)),
    new Set(['Wall C', 'Couch']),
  );
  for (const surface of marker.surfaces) {
    assert.ok(
      Math.abs(
        Math.hypot(surface.x - marker.x, surface.y - marker.y) - r.wk.width / 2,
      ) < 1e-5,
    );
  }
});

test('every saved scenario reports its own bottleneck on its walking route', () => {
  const results = readJSON('results.json');
  assert.deepEqual(
    Object.keys(results.scenarios),
    room.displays.map((display) => display.id),
  );
  for (const scenario of [
    results.current,
    ...Object.values(results.scenarios),
  ]) {
    const {width, path, bottleneck} = scenario.walk;
    assert.ok(path.some(([x, y]) => x === bottleneck.x && y === bottleneck.y));
    assert.ok(bottleneck.surfaces.length >= 1);
    const nearest = bottleneck.surfaces[0];
    assert.ok(
      Math.abs(
        Math.hypot(nearest.x - bottleneck.x, nearest.y - bottleneck.y) * 2 -
          width,
      ) < 0.03,
    );
  }
});

test('your seat is scored at its measured spot today and inside the allowed range in every saved layout', () => {
  const today = HT.current(room).L,
    you = today.seats[today.mlp];
  assert.equal(you.label, 'Your seat');
  assert.ok(
    Math.abs(you.x - (room.couch.current.x + room.listener.mlpFromCouchLeft)) <
      1e-9,
  );
  const results = readJSON('results.json');
  const [lo, hi] = room.listener.mainSeatRange;
  for (const scenario of Object.values(results.scenarios)) {
    assert.equal(scenario.layout.seats[scenario.layout.mlp].label, 'Your seat');
    assert.ok(scenario.p.seatAt >= lo && scenario.p.seatAt <= hi);
  }
});

test('re-scoring a saved layout reproduces its saved score', () => {
  const results = readJSON('results.json');
  const display = room.displays[1];
  const again = HT.rescore(room, display, results.scenarios[display.id]);
  assert.ok(Math.abs(again.total - results.scenarios[display.id].total) < 0.1);
});

test('category weights in room.json change the total', () => {
  const display = room.displays[1],
    saved = readJSON('results.json').scenarios[display.id];
  const pictureOnly = HT.rescore(
    {...room, weights: {view: 1, speakers: 0, bass: 0, fit: 0, space: 0}},
    display,
    saved,
  );
  assert.ok(
    Math.abs(
      pictureOnly.total - (pictureOnly.cat.view - 15 * pictureOnly.hard),
    ) < 1e-9,
  );
});

test('with walkways weighted 0, a narrow doorway path is not a failed requirement', () => {
  const baseline = HT.current(room);
  const stricter = {
    ...room,
    walkwayMinimum: 31,
    weights: {...room.weights, space: 15},
  };
  assert.equal(HT.evaluate(stricter, baseline.L).hard, 1);
  const noWalkways = {...stricter, weights: {...room.weights, space: 0}};
  const r = HT.evaluate(noWalkways, baseline.L);
  assert.equal(r.hard, 0);
  assert.ok(!r.issues.some((issue) => issue.msg.includes('minimum')));
});

test('a symmetric front centers the screen and speakers and mirrors a matching pair of panels', () => {
  const R = {...room, symmetricFront: true};
  const d = R.displays.find((x) => x.id === 'aeth120');
  const saved = readJSON('results.json').layouts.aeth120.A;
  const r = HT.rescore(R, d, {...saved, p: {...saved.p, cx: 40}});
  const mid = room.room.w / 2,
    {screen, spk, panels} = r.layout;
  assert.ok(Math.abs(screen.cx - mid) < 1e-9);
  assert.ok(Math.abs(spk.C.x - mid) < 1e-9);
  assert.ok(Math.abs(spk.FL.x + spk.FR.x - 2 * mid) < 1e-9);
  const front = panels.filter((p) => p.wall === 'A');
  assert.equal(front.length, 2);
  assert.ok(Math.abs(front[0].c + front[1].c - 2 * mid) < 1e-9);
  assert.equal(front[0].zc, front[1].zc);
});
