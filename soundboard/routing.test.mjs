import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseScene} from './scn.js';
import {stages, blocked, auxChecks} from './routing.js';

const load = (name) =>
  parseScene(readFileSync(new URL(name, import.meta.url), 'utf8'));
const master = load('master.scn');
test('P16s keep the assigned channels and follow mute independently of fader', () => {
  const p16 = master.outputs.filter((o) => o.kind === 'p16');
  assert.deepEqual(
    p16.map((o) => o.source.n),
    [14, 15, 16, 9, 17, 11, 21, 22, 12, 13, 3, 4, 5, 6, 7, 8],
  );
  for (const o of p16) {
    assert.equal(o.source.kind, 'ch');
    assert.equal(o.tap, '<-EQ');
    assert.equal(o.followsMute, true);
    const s = master.channels[o.source.n - 1];
    assert.equal(blocked(s, o.tap, false, o.followsMute), '');
    assert.match(
      blocked({...s, mutedBy: ['its mute']}, o.tap, true, o.followsMute),
      /Muted/,
    );
  }
  const plain = load('scenes/10-81626.scn').outputs.find(
    (o) => o.kind === 'p16' && o.tap === '<-EQ',
  );
  assert.equal(
    blocked(master.channels[2], plain.tap, true, plain.followsMute),
    '',
  );
});
test('Crowd Mic is intentionally pre-fader with fader down', () => {
  const s = master.channels[24];
  assert.equal(blocked(s, s.sends[4].tap, true), '');
  assert.match(blocked(s, 'POST', false), /∞/);
  assert.deepEqual(auxChecks(master), []);
  assert.ok(auxChecks(load('scenes/10-81626.scn')).length > 0);
});
test('Aux Mix feeds both recorder tracks, USB 1–2 and analog outs post fader', () => {
  for (const [kind, numbers] of [
    ['rec', [1, 2]],
    ['card', [1, 2]],
    ['aux', [2, 3, 4, 5, 6]],
    ['out', [6, 7]],
  ]) {
    const outputs = master.outputs.filter(
      (o) => o.kind === kind && numbers.includes(o.n),
    );
    assert.deepEqual(
      outputs.map((o) => o.n),
      numbers,
    );
    for (const o of outputs) {
      assert.deepEqual(o.source, {kind: 'bus', n: 5});
      assert.equal(o.tap, 'POST');
      assert.equal(o.invert, false);
      assert.equal(o.delay, 0);
      if (kind === 'card') assert.equal(o.via, 'Out 7');
    }
  }
});
test('the hallway gets the Aux Mix through Matrix 1, on Aux Out 1', () => {
  const lines = readFileSync(
    new URL('master.scn', import.meta.url),
    'utf8',
  ).split(/\r?\n/);
  // Matrix 1 is send 01 of each bus and main, and nothing else feeds it
  assert.deepEqual(
    lines.filter((l) => /^\/(bus\/\d+|main\/\w+)\/mix\/01 ON/.test(l)),
    ['/bus/05/mix/01 ON   0.0 -100 PRE 0'],
  );
  const fed = master.outputs.filter(
    (o) => o.source?.kind === 'mtx' && o.source.n === 1,
  );
  assert.deepEqual(
    fed.map((o) => [o.kind, o.n, o.tap]),
    [['aux', 1, 'POST']],
  );
  const m = master.matrices[0];
  assert.equal(m.name, 'Hallway');
  assert.equal(blocked(m, 'POST', true), '');
  assert.equal(m.mix.fader, 0);
  assert.equal(m.eq.on, false);
});
test('retired strips are disconnected without losing cello or bass', () => {
  for (const [active, jack] of [
    [11, 31],
    [14, 32],
  ]) {
    const retired = master.channels[jack - 1];
    assert.equal(retired.source, 0);
    assert.equal(retired.mix.lr, false);
    assert.equal(retired.mix.on, false);
    assert.equal(master.channels[active - 1].source, jack);
  }
});
test('compressors and bypassed EQs match the master and presets', () => {
  for (const idx of [1, 24]) {
    const seq = stages(master.channels[idx]);
    assert.ok(seq.indexOf('dynPost') > seq.indexOf('EQ->'));
  }
  for (const strip of [
    master.channels[20],
    master.channels[21],
    master.buses[7],
  ])
    assert.equal(strip.eq.on, false);
  for (const [file, ids, keys] of [
    ['005-Sergei', [2], ['dyn']],
    ['042-Keyboard', [21, 22], ['eq']],
    ['056-Choir Mic', [19, 20], ['eq']],
  ]) {
    const preset = readFileSync(
      new URL('./presets/' + file + '.chn', import.meta.url),
      'utf8',
    ).split(/\r?\n/);
    for (const id of ids)
      for (const key of keys) {
        const strip = master.channels[id - 1];
        for (const line of strip.raw[key])
          assert.ok(preset.includes(line.slice(strip.id.length)), line);
      }
  }
});
