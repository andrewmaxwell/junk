import test from 'node:test';
import assert from 'node:assert/strict';
import {environmentMap} from './environment.js';
import {decodeHDR} from './rgbe.js';
import {scenes} from './scenes.js';
import {grabRotation, around, align} from './navigation.js';
import {dot, normalize, sub} from './vec.js';
import {
  fractal,
  fractalTypes,
  isSolid,
  isFractal,
  BOX,
  CYLINDER,
  TORUS,
  CAPSULE,
  GLASS,
  solid,
  bottomOf,
  hitObject,
  packObjects,
  relativeToEye,
  ownAxes,
} from './shapes.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0001, `${a} vs ${b}`);
test('all scene objects have a complete GPU record', () => {
  for (const scene of Object.values(scenes)) {
    const {objects} = scene();
    const packed = packObjects(objects);
    assert.equal(packed.length, 32 * objects.length);
    assert.ok(packed.every(Number.isFinite));
  }
});
test('round solids have consistent picking, tilt and support heights', () => {
  for (const [kind, half] of [
    [BOX, [2, 1, 3]],
    [CYLINDER, [2, 1]],
    [CAPSULE, [1, 2]],
    [TORUS, [2, 0.4]],
  ]) {
    const obj = solid(kind, [0, 0, 0], half, 0.25, [1, 1, 1], GLASS);
    const hit = (x, z) => hitObject([obj], [x, 5, z], [0, -1, 0]).t;
    near(obj.radius * bottomOf(obj), half[1]);
    if (kind === TORUS) {
      assert.equal(hit(0, 0), Infinity);
      near(hit(1.6, 0), 4.6);
    } else near(hit(0, 0), 5 - half[1]);
    if (kind === BOX) assert.equal(hit(1.99, 2.99), Infinity);
    obj.tilt = 90;
    near(obj.radius * bottomOf(obj), half[2] ?? half[0]);
    near(hit(0, 0), 5 - bottomOf(obj) * obj.radius);
  }
});

const header = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 8\n');
test('RGBE run and literal channels agree with raw, preserve HDR ratios and reject truncation', () => {
  const raw = [],
    rle = [2, 2, 0, 8, 136, 128, 136, 64, 136, 32, 8];
  for (let i = 0; i < 8; i++) {
    raw.push(128, 64, 32, 128 + i);
    rle.push(128 + i);
  }
  const parse = (body) =>
    decodeHDR(Buffer.concat([header, Buffer.from(body)])).data;
  const map = parse(rle);
  assert.deepEqual(map, parse(raw));
  near(map[28] / map[0], 128);
  near(map[0] / map[2], 4);
  assert.throws(() => parse(rle.slice(0, -1)));
  assert.throws(() => parse([2, 2, 0, 8, 137, 42]));
});

test('environment CDFs are monotone, end at one and normalize spherical luminance', () => {
  for (const name of ['studio', 'loft', 'dusk']) {
    const {width: w, height: h, data: d} = environmentMap(name);
    let integral = 0,
      last = 0;
    for (let y = 0; y < h; y++) {
      let sum = 0,
        cdf = 0;
      for (let x = 0; x < w; x++) {
        const i = 4 * (y * w + x);
        sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        assert.ok(d[i + 3] >= cdf);
        cdf = d[i + 3];
      }
      assert.equal(cdf, 1);
      const row = d[4 * (w * h + y) + 3];
      assert.ok(row >= last);
      last = row;
      integral +=
        sum * (Math.cos((Math.PI * y) / h) - Math.cos((Math.PI * (y + 1)) / h));
    }
    near(integral / (2 * w), 1);
    assert.equal(last, 1);
  }
});

test('HDR export preserves highlights, tags PQ and skips padded GPU rows', async () => {
  const {hdrPng} = await import('./hdr-png.js');
  const {inflateSync, crc32} = await import('node:zlib');
  const pixels = new Uint16Array(256);
  pixels.fill(0x3c00, 0, 3); // sRGB white
  pixels.fill(0x4000, 128, 131); // extended sRGB 2
  const png = Buffer.from(
    await (await hdrPng(pixels, 1, 2, 256)).arrayBuffer(),
  );
  const chunks = {};
  for (let i = 8; i < png.length; ) {
    const end = i + 8 + png.readUInt32BE(i);
    assert.equal(png.readUInt32BE(end), crc32(png.subarray(i + 4, end)));
    chunks[png.toString('ascii', i + 4, i + 8)] = png.subarray(i + 8, end);
    i = end + 4;
  }
  assert.equal(chunks.IHDR[8], 16);
  assert.deepEqual([...chunks.cICP], [9, 16, 0, 1]);
  const rows = inflateSync(chunks.IDAT);
  assert.equal(rows.length, 14);
  assert.ok(Math.abs(rows.readUInt16BE(1) / 65535 - 0.580689) < 0.00002);
  assert.ok(rows.readUInt16BE(8) > rows.readUInt16BE(1));
  assert.ok(chunks.cLLI.readUInt32BE(0) > 1000 * 10000);
});

test('Ultra HDR JPEG indexes the gain map and carries ISO and XMP metadata', async () => {
  const {packageJpeg} = await import('./hdr-jpeg.js');
  const base = Buffer.from([255, 216, 1, 2, 3, 255, 217]);
  const gain = Buffer.from([255, 216, 4, 5, 255, 217]);
  const blob = packageJpeg(base, gain, 3);
  assert.equal(blob.type, 'image/jpeg');
  const data = Buffer.from(await blob.arrayBuffer());
  const tiff = data.indexOf('MPF\0') + 4;
  const second = data.indexOf(Buffer.from([255, 216]), 2);
  assert.equal(data.readUInt32BE(tiff + 54), second);
  assert.equal(data.readUInt32BE(tiff + 74) + tiff, second);
  assert.equal(data.readUInt32BE(tiff + 70), data.length - second);
  assert.ok(data.includes('Item:Length="' + (data.length - second) + '"'));
  assert.ok(data.includes('hdrgm:GainMapMax="3"'));
  const iso = data.indexOf('urn:iso:std:iso:ts:21496:-1\0', second);
  assert.ok(iso > second);
  assert.equal(data.readUInt32BE(iso + 28 + 5 + 8), 3 * 65536);
});

test('each named fractal is selectable, supported and packed with its own depth', () => {
  assert.equal(new Set(fractalTypes.map((t) => t.shape)).size, 6);
  for (const type of fractalTypes) {
    const o = fractal(type, 10, [1, 2, 3], 19);
    assert.ok(isFractal(o) && !isSolid(o));
    near(o.center[1] - 10 * bottomOf(o), 2);
    const record = packObjects([o]);
    assert.equal(record[7], type.shape);
    assert.equal(record[11], type.level);
    const ray = (x, y) =>
      hitObject([o], [1 + x, o.center[1] + y, 23], [0, 0, -1]);
    assert.equal(ray(11, 0).index, -1);
    let hits = 0;
    for (let y = -8; y <= 8; y++)
      for (let x = -8; x <= 8; x++) {
        const {index, t} = ray(x, y);
        if (index === 0) {
          assert.ok(t >= 10 && t <= 30);
          hits++;
        }
      }
    assert.ok(hits > 5, type.name);
  }
});

test('sphereflake lowest sphere touches the floor at every depth', () => {
  const type = fractalTypes.find((t) => t.name === 'Sphereflake');
  for (let level = type.min; level <= type.max; level++) {
    const o = fractal({...type, level}, 10, [0, 0, 0], 0);
    const {t} = hitObject([o], [0, -2, 0], [0, 1, 0]);
    near(t, 2);
  }
});

test('planet upload preserves near-eye coordinates and original editable objects', () => {
  const {objects} = scenes.planet();
  const original = structuredClone(objects);
  const eye = [-75.6714012, -32.6014034, -5.6155045];
  const [sun, bulb] = relativeToEye(objects, eye);
  assert.deepEqual(objects, original);
  const packed = packObjects([sun, bulb]);
  const axes = ownAxes(bulb.turn, bulb.tilt);
  assert.equal(packed[63], 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(packed[i], Math.fround(objects[0].center[i] - eye[i]));
    const local =
      axes[i].reduce((v, a, j) => v + a * (eye[j] - objects[1].center[j]), 0) /
      bulb.radius;
    assert.equal(packed[60 + i], Math.fround(local));
  }
  const dir = eye.map((x) => -x / Math.hypot(...eye));
  const before = hitObject(objects, eye, dir);
  const after = hitObject([sun, bulb], [0, 0, 0], dir);
  assert.equal(before.index, 1);
  near(before.t, after.t);
});

test('orbital and near-surface picks agree after translating the planet', () => {
  const {objects} = scenes.planet();
  const eye = [0, 110, 0];
  const dir = [0, -1, 0];
  const initial = hitObject(objects, eye, dir);
  assert.equal(initial.index, 1);
  const close = [0, 110 - initial.t + 0.001, 0];
  const local = relativeToEye(objects, close);
  const distance = hitObject(local, [0, 0, 0], dir).t;
  near(distance, 0.001);
});

test('looking keeps a grabbed off-axis ray under the cursor without screen twist', () => {
  const forward = [0, 0, -1];
  const old = normalize([-0.61, 0.33, -1]);
  const next = normalize([0.74, 0.21, -1]);
  const rotate = grabRotation(next, old, forward);
  const right = rotate([1, 0, 0]),
    up = rotate([0, 1, 0]);
  near(dot(rotate(next), old), 1);
  near(right[1], up[0]);
  near(dot(right, up), 0);
  near(dot(align(forward, [0, 0, 1])(forward), forward), -1);
});

test('orbit preserves the screen location and range of an off-centre subject at 35 degrees roll', () => {
  const a = (35 * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const initial = {
    position: [3, 7, 12],
    forward: [0, 0, -1],
    right: [c, s, 0],
    up: [-s, c, 0],
  };
  const point = [2, 9, 6];
  const next = around(initial, point, 0.55, -0.42);
  const before = sub(point, initial.position),
    after = sub(point, next.position);
  near(Math.hypot(...before), Math.hypot(...after));
  near(dot(before, initial.right), dot(after, next.right));
  near(dot(before, initial.forward), dot(after, next.forward));
});
