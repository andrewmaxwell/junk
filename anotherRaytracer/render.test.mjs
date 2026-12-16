import test from 'node:test';
import assert from 'node:assert/strict';
import {environmentMap} from './environment.js';
import {decodeHDR} from './rgbe.js';
import {scenes} from './scenes.js';
import {
  BOX,
  CYLINDER,
  TORUS,
  CAPSULE,
  GLASS,
  solid,
  bottomOf,
  hitObject,
  packObjects,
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
