// Stage boundaries are shared by the route sheet and the vertical mix strips.
export const stages = (s) =>
  [
    'input',
    'IN/LC',
    'gate',
    'insPre',
    'dynPre',
    '<-EQ',
    'eq',
    'EQ->',
    'dynPost',
    'insPost',
    'PRE',
    'fader',
    'POST',
    'GRP',
  ].filter((k) => {
    if (k === 'gate' || k === 'eq') return s[k]?.on;
    if (/^(ins|dyn)/.test(k)) {
      const p = k.startsWith('ins') ? s.insert : s.dyn;
      return p?.on && (p.pos === 'PRE') === k.endsWith('Pre');
    }
    return true;
  });

// Plain early output taps bypass mute. Sends to mixes still follow strip mute.
export function blocked(s, tap, loaded, followsMute = true) {
  const post = tap === 'POST' || tap === 'GRP';
  if (loaded && followsMute && s.mutedBy.length)
    return 'Muted by ' + s.mutedBy.join(', ');
  if (post && s.mix.fader === -Infinity) return 'Fader at −∞';
  return '';
}

// Aux Mix sends that are deliberately not 0.0
const auxLevels = {
  'crowd mic': -16.5,
  'elders mic': 6.8,
  'piano low': -1.8,
  'piano high': -2,
};
export const auxLevel = (name) => auxLevels[name.toLowerCase()] ?? 0;

export function auxChecks(scene) {
  if (scene.buses[4].name.toLowerCase() !== 'aux mix') return [];
  return scene.channels.filter((s) => {
    if (!s.name || /do not use/i.test(s.name)) return false;
    const x = s.sends[4];
    const crowd = s.name.toLowerCase() === 'crowd mic';
    return (
      !x?.on ||
      x.level !== auxLevel(s.name) ||
      x.tap !== (crowd ? 'PRE' : 'POST')
    );
  });
}
