"""How long the room rings and where its echoes are, from sweeps recorded by house.py.

usage: python3 decay.py NAME [NAME ...]
For each octave: RT60 (from the -5 to -25 dB part of the decay, or -5 to -35 where the recording is
clean enough), EDT (the first 10 dB, closest to what ears notice), and C50, the sound in the first
50 ms against everything later, in dB: above 0 is good for speech, above 3 is very clear.
Then late arrivals that stand out from the decay, which is what an audible echo would be.
"""

import json
import sys

import numpy as np
from scipy.io import wavfile

import house
from wedge import SR

OCTAVES = (63, 125, 250, 500, 1000, 2000, 4000, 8000)


def octave(h, fc):
    H, f = np.fft.rfft(h, 1 << 18), np.fft.rfftfreq(1 << 18, 1 / SR)
    l = np.abs(np.log2(np.maximum(f, 1) / fc))
    return np.fft.irfft(H * np.clip((0.6 - l) / 0.2, 0, 1) ** 0.5)[:len(h)]


def decay(h, fc):
    """dict of rt, edt, c50 and how far the decay can be followed before it meets the noise."""
    e = octave(h, fc)[SR // 10 - int(SR * min(0.01, 1 / fc)):] ** 2
    noise = e[-len(e) // 5:].mean()
    w = int(0.02 * SR)
    env = np.convolve(e, np.ones(w) / w, 'same')
    clean = 10 * np.log10(env.max() / noise)
    quiet = np.flatnonzero(env[env.argmax():] < noise * 2.5)
    end = env.argmax() + (quiet[0] if len(quiet) else len(e) // 2)
    d = np.cumsum((e[:end] - noise)[::-1])[::-1]
    d = 10 * np.log10(np.maximum(d, 1e-30) / d.max())
    t = np.arange(end) / SR

    def fit(a, b):
        k = (d <= a) & (d >= b)
        return -60 / np.polyfit(t[k], d[k], 1)[0]
    k = int((0.05 + min(0.01, 1 / fc)) * SR)
    c50 = 10 * np.log10((e[:k] - noise).sum() / (e[k:end] - noise).sum())
    low = -35 if clean > 48 else -25 if clean > 36 else None
    return dict(rt=fit(-5, low) if low else np.nan, edt=fit(0, -10) if clean > 25 else np.nan, c50=c50, clean=clean)


def echoes(h):
    """Arrivals after 40 ms that stand 6 dB or more above the decay around them, 0.7 to 8 kHz."""
    H, f = np.fft.rfft(h), np.fft.rfftfreq(len(h), 1 / SR)
    e = np.fft.irfft(H * ((f > 700) & (f < 8000)), len(h)) ** 2
    w = int(0.004 * SR)
    v = 10 * np.log10(np.convolve(e, np.ones(w) / w, 'same') + 1e-30)[SR // 10:][:int(0.5 * SR)]
    v -= v[:int(0.01 * SR)].max()
    out = []
    for i in range(int(0.04 * SR), len(v) - int(0.04 * SR), w // 2):
        near = np.r_[v[i - int(0.035 * SR):i - w], v[i + w:i + int(0.035 * SR)]]
        a = i - w // 2 + int(np.argmax(v[i - w // 2:i + w // 2]))
        if v[a] - np.median(near) > 6 and v[a] == v[a - w:a + w].max():
            out.append((round(a / SR * 1000), round(float(v[a]), 1), round(float(v[a] - np.median(near)), 1)))
    return sorted(set(out))


def self_test():
    rng, t = np.random.default_rng(1), np.arange(3 * SR) / SR
    for rt in (0.6, 1.4):
        h = np.zeros(3 * SR)
        n = rng.normal(0, 1, 3 * SR - SR // 10) * 10 ** (-3 * t[:3 * SR - SR // 10] / rt)
        h[SR // 10:] = n
        h += rng.normal(0, 1e-3, len(h))
        got = [decay(h, fc) for fc in (125, 1000, 4000)]
        assert all(abs(g['rt'] / rt - 1) < 0.12 for g in got), (rt, got)
        want = 10 * np.log10(10 ** (6 * 0.05 / rt) - 1)
        assert abs(got[2]['c50'] - want) < 1, (got[2]['c50'], want)
        assert len(echoes(h)) < 2, echoes(h)
        h[SR // 10 + int(0.12 * SR)] += 60 * 10 ** (-3 * 0.12 / rt)
        assert any(abs(x[0] - 120) < 4 for x in echoes(h)), echoes(h)
    print('self-test: found the right decay times and a planted echo at 120 ms')


def main():
    self_test()
    rows = {}
    for n in sys.argv[1:]:
        m = json.loads((house.OUT / f'{n}.json').read_text())
        x = wavfile.read(house.OUT / f'{n}.wav')[1].astype(float)
        irs, _, _ = house.split(x, m['order'], 3.0)
        use = [irs[i] for i, c in enumerate(m['order']) if c in ('both', 'mains', 'flipped')]
        rows[n] = [{k: float(np.nanmean([decay(h, fc)[k] for h in use[-3:]])) for k in ('rt', 'edt', 'c50', 'clean')} for fc in OCTAVES]
        print(f'{n:14s} late arrivals (ms, dB below direct, dB above the decay):', echoes(use[0]))
    for k, nm in (('rt', 'RT60, seconds'), ('edt', 'EDT, seconds'), ('c50', 'C50, dB'), ('clean', 'decay visible above the noise, dB')):
        print(f'\n{nm}\n' + ' ' * 14 + ''.join(f'{f:>7d}' for f in OCTAVES))
        for n, r in rows.items():
            print(f'{n:14s}' + ''.join(f"{v[k]:7.{0 if k == 'clean' else 2 if k != 'c50' else 1}f}" for v in r))
        print(f"{'average':14s}" + ''.join(f'{np.nanmean([r[i][k] for r in rows.values()]):7.2f}' for i in range(len(OCTAVES))))


if __name__ == '__main__':
    main()
