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
  assert.equal(room.walkwayMinimum, 30);
  assert.equal(baseline.wk.width, room.walkwayMinimum);
  assert.equal(baseline.hard, 0);
  const stricter = HT.evaluate({...room, walkwayMinimum: 31}, baseline.L);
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

test('optimized sub positions reproduce the winning acoustic and walkway metrics', async () => {
  const r = await HT.optimize(room, room.displays[1], {n: 12, refine: 8});
  assert.equal(r.L.subs.length, 2);
  assert.deepEqual(r.L.subs, r.subs);
  const bass = HT.bassMetrics(room, r.L.seatsR, r.L.mlp, r.L.subs, 5);
  assert.equal(r.bass.flat, bass.flat);
  assert.equal(r.bass.seatStd, bass.seatStd);
  assert.equal(HT.walkway(room, r.L, r.L.subRects).width, r.wk.width);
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
