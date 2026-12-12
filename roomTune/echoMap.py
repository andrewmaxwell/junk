"""Turn the saved map sweeps into impulse responses and an echo image of the room.

usage: python3 echoMap.py check   (far speaker's arrival vs the geometry, a timing sanity check)
       python3 echoMap.py walls   (slide each wall until the echoes agree; writes runs/walls.json)
Reads runs/s_X_Y.wav: sweeps recorded X cm from the left wall, Y cm from the front.
The older runs/map_*.wav were recorded with afplay + ffmpeg, which dropped and repeated
512-sample buffers, so their timing is unusable.
"""

import glob
import json
import re
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, hilbert, sosfiltfilt

import measure

HERE = Path(__file__).parent
RUNS = HERE / 'runs'
SR = measure.SR
C = 34300.0  # cm/s
W, L, H = 830.0, 1796.0, 236.0  # room width, length, ceiling height (cm)
MIC_Z = 114.0
TWEETER_Z = 200.0  # about a foot below the ceiling, from the photos
SPEAKERS = np.array([[65.0, 95.0, TWEETER_Z], [765.0, 95.0, TWEETER_Z]])


def load_points(prefix='s'):
    pts = []
    for f in sorted(glob.glob(str(RUNS / f'{prefix}_*.wav'))):
        x, y = map(float, re.findall(r'_(\d+)_(\d+)\.wav', f)[0])
        pts.append((np.array([x, y, MIC_Z]), Path(f)))
    return pts


def impulse_response(path):
    from scipy.io import wavfile
    _, x = wavfile.read(path)
    x = x.astype(np.float64) / 32768
    _, inv = measure.sweep()
    n = 1 << int(np.ceil(np.log2(len(x) + len(inv))))
    return np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(inv, n), n)


def envelope(ir, lo=1000, hi=8000):
    y = sosfiltfilt(butter(4, [lo, hi], 'bp', fs=SR, output='sos'), ir)
    return np.abs(hilbert(y))


def aligned(mic, path):
    """Envelope with t=0 at sound leaving the speakers, found from the first arrival."""
    ir = impulse_response(path)
    env = envelope(ir)
    peak = int(np.argmax(env))
    # first arrival: the earliest point within 30 ms before the loudest one that comes within
    # 20 dB of it (the loudest can be the far speaker or a reflection), then that arrival's peak
    lo = peak - int(0.03 * SR)
    first = lo + int(np.argmax(env[lo:peak + 1] > 0.1 * env[peak]))
    onset = first + int(np.argmax(env[first:first + int(0.001 * SR)]))
    d_near = min(np.linalg.norm(s - mic) for s in SPEAKERS)
    t0 = onset - d_near / C * SR
    return env / env[peak], t0


def check():
    for mic, path in load_points():
        env, t0 = aligned(mic, path)
        d = [np.linalg.norm(s - mic) for s in SPEAKERS]
        far = max(d)
        i = int(t0 + far / C * SR)
        win = env[i - 48: i + 48]
        found = (int(np.argmax(win)) - 48) / SR * 1000
        print(f'{path.stem:14s} near {min(d):5.0f} cm  far {far:5.0f} cm  '
              f'far speaker expected at +{(far - min(d)) / C * 1000:5.1f} ms, '
              f'strongest peak within ±1 ms is {found:+.2f} ms off at {20 * np.log10(win.max() + 1e-9):+.0f} dB')


def echo_energy(mic, path):
    """Per-point echo strength over time (dB above the local background) and its time origin."""
    from scipy.ndimage import median_filter
    env, t0 = aligned(mic, path)
    env_db = 20 * np.log10(env + 1e-6)
    return np.clip(env_db - median_filter(env_db, int(0.005 * SR)) - 3, 0, None), t0


def scan(axis, positions, min_extra_ms=0.4, tol_ms=0.3):
    """Score a flat wall perpendicular to axis (0=x, 1=y, 2=z) at each position: how well do
    the echoes at all points line up with where that wall's reflection would arrive?"""
    data = [(mic, *echo_energy(mic, p)) for mic, p in load_points()]
    tol = int(tol_ms / 1000 * SR)
    scores = []
    for a in positions:
        total, n = 0.0, 0
        for mic, e, t0 in data:
            for s in SPEAKERS:
                img = s.copy()
                img[axis] = 2 * a - s[axis]
                if (mic[axis] - a) * (s[axis] - a) <= 0:  # wall must not sit between speaker and mic
                    continue
                d_dir, d_ref = np.linalg.norm(s - mic), np.linalg.norm(img - mic)
                if (d_ref - d_dir) / C * 1000 < min_extra_ms:
                    continue
                i = int(t0 + d_ref / C * SR)
                total += e[i - tol: i + tol + 1].max()
                n += 1
        scores.append(total / n if n else 0)
    return np.array(scores)


def walls():
    tests = [('front wall', 1, np.arange(-150, 60, 5), 0.0),
             ('back wall', 1, np.arange(1750, 2100, 5), L),
             ('left wall', 0, np.arange(-200, 60, 5), 0.0),
             ('right wall', 0, np.arange(770, 1100, 5), W),
             ('ceiling', 2, np.arange(205, 320, 2), H),
             ('floor', 2, np.arange(-60, 40, 2), 0.0)]
    out = {}
    for name, axis, pos, truth in tests:
        sc = scan(axis, pos)
        best = pos[int(np.argmax(sc))]
        print(f'{name:10s} echoes say {best:6.0f} cm, measured {truth:6.0f} cm '
              f'(peak {sc.max():.1f} vs median {np.median(sc):.1f})')
        out[name] = dict(pos=pos.tolist(), score=np.round(sc, 2).tolist(), truth=truth, best=float(best))
    (RUNS / 'walls.json').write_text(json.dumps(out))


if __name__ == '__main__':
    if sys.argv[1] == 'walls':
        walls()
    else:
        check()
