// Parses an X32 .scn scene file into a plain model of strips, buses and mains.
// See soundboard/CLAUDE.md, "Reading .scn lines", for the traps this handles.

const tokenize = (line) =>
  [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

// "1k49" → 1490, "-oo" → -Infinity, "+0" → 0
export const num = (s) =>
  s === '-oo'
    ? -Infinity
    : s.includes('k')
      ? parseFloat(s.replace('k', '.')) * 1000
      : parseFloat(s);

const isOn = (s) => s === 'ON';
const pad = (n) => String(n).padStart(2, '0');
const pad3 = (n) => String(n).padStart(3, '0');

// "%000010" → [2]: the rightmost bit is group 1
const bits = (s) =>
  [...s.slice(1)].reverse().flatMap((b, i) => (b === '1' ? [i + 1] : []));

// Input source numbers used by /ch/NN/config and /auxin/NN/config
export const sourceName = (s) =>
  s === 0
    ? 'Off'
    : s <= 32
      ? `In ${s}`
      : s <= 38
        ? `Aux ${s - 32}`
        : s <= 40
          ? `USB ${s === 39 ? 'L' : 'R'}`
          : s <= 48
            ? `FX${Math.ceil((s - 40) / 2)} ${s % 2 ? 'L' : 'R'}`
            : s <= 64
              ? `Bus ${s - 48}`
              : `Source ${s}`;

export const parseScene = (text) => {
  const lines = new Map();
  for (const raw of text.split('\n')) {
    if (!raw.startsWith('/')) continue;
    const [path, ...args] = tokenize(raw.trim());
    lines.set(path, {raw: raw.trim(), args});
  }
  const get = (path) => lines.get(path)?.args;
  const rawOf = (...paths) =>
    paths.map((p) => lines.get(p)?.raw).filter(Boolean);

  const headamps = [];
  for (let i = 0; get(`/headamp/${pad3(i)}`); i++) {
    const [gain, phantom] = get(`/headamp/${pad3(i)}`);
    headamps.push({
      gain: num(gain),
      phantom: isOn(phantom),
      raw: rawOf(`/headamp/${pad3(i)}`),
    });
  }

  const fx = [];
  for (let n = 1; n <= 8; n++) {
    fx.push({n, type: (get(`/fx/${n}`) ?? [])[0]});
  }

  // Mute groups that are switched on mute every strip in them
  const muteGroupsOn = (get('/config/mute') ?? []).flatMap((v, i) =>
    isOn(v) ? [i + 1] : [],
  );
  const dcas = [];
  for (let n = 1; get(`/dca/${n}`); n++) {
    const [on, fader] = get(`/dca/${n}`);
    const [name = ''] = get(`/dca/${n}/config`) ?? [];
    dcas.push({n, on: isOn(on), fader: num(fader), name});
  }

  // One entry per pair of strips: entry i links strips 2i+1 and 2i+2
  const linked = (key, n) =>
    isOn((get(`/config/${key}`) ?? [])[Math.floor((n - 1) / 2)]);

  // kind: ch, auxin, fxrtn, bus or main (n is 'st' or 'm' for main)
  const strip = (kind, n) => {
    const id = kind === 'main' ? `/main/${n}` : `/${kind}/${pad(n)}`;
    const p = (suffix) => id + suffix;
    const [name = '', icon, color = 'OFF', source] = get(p('/config')) ?? [];
    const s = {
      kind,
      n,
      id,
      name: kind === 'main' ? (n === 'st' ? 'Main LR' : 'Mono') : name,
      icon: +icon,
      color,
      linked:
        kind !== 'main' &&
        linked(
          {ch: 'chlink', auxin: 'auxlink', fxrtn: 'fxlink', bus: 'buslink'}[
            kind
          ],
          n,
        ),
      raw: {config: rawOf(p('/config'))},
    };

    if (kind === 'fxrtn') {
      s.sourceLabel = `FX${Math.ceil(n / 2)} ${n % 2 ? 'L' : 'R'}`;
    } else if (kind === 'bus' || kind === 'main') {
      s.sourceLabel = 'Mix';
    } else {
      s.source = +source;
      s.sourceLabel = sourceName(s.source);
      if (s.source >= 1 && s.source <= 32) {
        s.headamp = headamps[s.source - 1];
      }
    }

    const pre = get(p('/preamp'));
    if (pre) {
      const [trim, invert, lcOn, lcSlope, lcFreq] = pre;
      s.preamp = {trim: num(trim), invert: isOn(invert)};
      if (lcOn !== undefined) {
        Object.assign(s.preamp, {
          lcOn: isOn(lcOn),
          lcSlope: +lcSlope,
          lcFreq: num(lcFreq),
        });
      }
      s.raw.preamp = rawOf(p('/preamp'));
    }

    const delay = get(p('/delay'));
    if (delay) {
      s.delay = {on: isOn(delay[0]), ms: num(delay[1])};
      s.raw.config.push(...rawOf(p('/delay')));
    }

    const gate = get(p('/gate'));
    if (gate) {
      const [on, mode, thr, range, attack, hold, release, key] = gate;
      const [fOn, fType, fFreq] = get(p('/gate/filter'));
      s.gate = {
        on: isOn(on),
        mode,
        thr: num(thr),
        range: num(range),
        attack: num(attack),
        hold: num(hold),
        release: num(release),
        key: +key,
        filter: {on: isOn(fOn), type: fType, freq: num(fFreq)},
      };
      s.raw.gate = rawOf(p('/gate'), p('/gate/filter'));
    }

    const dyn = get(p('/dyn'));
    if (dyn) {
      const [on, mode, det, env, thr, ratio, knee, gain, attack, hold] = dyn;
      // the mains have no key source field
      const [release, pos, key, mix, auto] =
        dyn.length === 14
          ? [dyn[10], dyn[11], '0', dyn[12], dyn[13]]
          : dyn.slice(10);
      const [fOn, fType, fFreq] = get(p('/dyn/filter'));
      s.dyn = {
        on: isOn(on),
        mode,
        det,
        env,
        thr: num(thr),
        ratio: num(ratio),
        knee: num(knee),
        gain: num(gain),
        attack: num(attack),
        hold: num(hold),
        release: num(release),
        pos,
        key: +key,
        mix: num(mix),
        auto: isOn(auto),
        filter: {on: isOn(fOn), type: fType, freq: num(fFreq)},
      };
      s.raw.dyn = rawOf(p('/dyn'), p('/dyn/filter'));
    }

    const ins = get(p('/insert'));
    if (ins) {
      s.insert = {on: isOn(ins[0]), pos: ins[1], sel: ins[2]};
      s.raw.insert = rawOf(p('/insert'));
    }

    const eq = get(p('/eq'));
    if (eq) {
      s.eq = {on: isOn(eq[0]), bands: []};
      const paths = [p('/eq')];
      for (let b = 1; get(p(`/eq/${b}`)); b++) {
        const [type, freq, gain, q] = get(p(`/eq/${b}`));
        s.eq.bands.push({type, freq: num(freq), gain: num(gain), q: num(q)});
        paths.push(p(`/eq/${b}`));
      }
      s.raw.eq = rawOf(...paths);
    }

    const mix = get(p('/mix'));
    if (id === '/main/st') {
      // on fader pan
      s.mix = {on: isOn(mix[0]), fader: num(mix[1]), pan: num(mix[2])};
    } else if (id === '/main/m') {
      s.mix = {on: isOn(mix[0]), fader: num(mix[1])};
    } else {
      const [mOn, fader, lr, pan, mono, monoLevel] = mix;
      s.mix = {
        on: isOn(mOn),
        fader: num(fader),
        lr: isOn(lr),
        pan: num(pan),
        mono: isOn(mono),
        monoLevel: num(monoLevel),
      };
    }
    s.raw.mix = rawOf(p('/mix'));

    // Sends: to buses 1–16 from inputs, to matrices 1–6 from buses and mains.
    // Only odd sends list pan and tap; the even send beside it shares them.
    s.sends = [];
    const sendPaths = [];
    for (let b = 1; get(p(`/mix/${pad(b)}`)); b++) {
      const [on, level, sPan, tap] = get(p(`/mix/${pad(b)}`));
      const odd = s.sends[b - 2];
      s.sends.push({
        to: b,
        on: isOn(on),
        level: num(level),
        pan: sPan === undefined ? odd.pan : num(sPan),
        tap: tap ?? odd.tap,
        raw: rawOf(p(`/mix/${pad(b)}`)),
      });
      sendPaths.push(p(`/mix/${pad(b)}`));
    }
    s.raw.sends = rawOf(...sendPaths);

    const grp = get(p('/grp'));
    if (grp) {
      s.dca = bits(grp[0]);
      s.muteGroups = bits(grp[1]);
      s.raw.config.push(...rawOf(p('/grp')));
    }

    const automix = get(p('/automix'));
    if (automix) {
      s.automix = {group: automix[0], weight: num(automix[1])};
      s.raw.config.push(...rawOf(p('/automix')));
    }

    // Why the strip is silent as the scene loads, if it is
    s.mutedBy = [
      !s.mix.on && 'its mute',
      ...(s.muteGroups ?? [])
        .filter((g) => muteGroupsOn.includes(g))
        .map((g) => `mute group ${g}`),
      ...(s.dca ?? []).filter((d) => !dcas[d - 1]?.on).map((d) => `DCA ${d}`),
    ].filter(Boolean);

    return s;
  };

  const range = (n, f) => Array.from({length: n}, (_, i) => f(i + 1));
  return {
    header: text.split('\n')[0],
    headamps,
    fx,
    dcas,
    muteGroupsOn,
    channels: range(32, (n) => strip('ch', n)),
    auxins: range(8, (n) => strip('auxin', n)),
    fxrtns: range(8, (n) => strip('fxrtn', n)),
    buses: range(16, (n) => strip('bus', n)),
    mains: [strip('main', 'st'), strip('main', 'm')],
  };
};
