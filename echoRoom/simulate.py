"""Fake a recording in a known box room, to test analyze.py against the truth.

usage: python3 simulate.py [NAME] [--scan 60] [--messy] [--wrong] [--yaw DEG] [--mac] [--raised] [--lamp [FWD]]
Echoes up to second order off walls, floor and ceiling, plus clock drift, latency and noise.
"""

import argparse
import json
import sys

import numpy as np
from scipy.io import wavfile

from common import RUNS, SR, C, schedule, tick

ROOM = np.array([3.6, 3.0, 2.5])  # width x, depth y, height z (m)
SPEAKERS = np.array([[1.4, 0.35, 0.95], [2.2, 0.35, 0.95]])
HOLD = np.array([0.0, 0.02, 0.0])  # mic 2 cm in front of the left tweeter
LATENCY, DRIFT, BETA = 0.0123, 40e-6, 0.8
MAC_LATENCY = 0.0147  # the MacBook speakers' extra processing delay


def mic_path(sched, rng, messy, wrong):
    """Still on the left speaker, then a smooth wander through random waypoints and back.
    messy: the mic gets to the speaker late at the start, comes back late and 1 cm off at the
    end, and wobbles a little while held. wrong: held on the right speaker instead."""
    home = SPEAKERS[1 if wrong else 0] + HOLD
    ph = {p['name']: p for p in sched['phases']}
    a, b = ph['scan']['start'], ph['scan']['end']
    if 'mac' in ph:  # on the Mac's left speaker a second after the cue, then off from there
        m, mac = ph['mac']['start'], SPEAKERS[2] + HOLD
        lo, hi = np.array([0.3, 0.6, 0.3]), ROOM - 0.3
        wander = [lo + rng.random(3) * (hi - lo) for _ in range(max(1, int((b - a) / 5) - 1))]
        keys = [(0, home), (m, home), (m + 1, mac), (a, mac)]
        keys += list(zip(np.linspace(a + 5, b - 5, len(wander)), wander)) + [(b, home)]
        return interpolate(keys, sched)
    lo, hi = np.array([0.3, 0.6, 0.3]), ROOM - 0.3
    wander = [lo + rng.random(3) * (hi - lo) for _ in range(max(1, int((b - a) / 5) - 1))]
    if messy:
        s0 = ph['start']['start']
        keys = [(0, home + [0.3, 0.3, 0.2]), (s0 + 1.5, home), (a, home)]
        keys += list(zip(np.linspace(a + 5, b, len(wander)), wander))
        keys += [(b + 3, home + [0.01, 0, 0])]
    else:
        keys = [(0, home), (a, home)] + list(zip(np.linspace(a + 5, b - 5, len(wander)), wander))
        keys += [(b, home)]
    t, pos = interpolate(keys, sched)
    if messy:
        held = (t < a) | (t > b + 3)
        pos[held] += rng.normal(0, 0.0015, (held.sum(), 3))
    return t, pos


def interpolate(keys, sched):
    """Positions every 10 ms through (time, position) keys, easing in and out of each."""
    tw = np.array([k[0] for k in keys])
    way = [np.asarray(k[1], float) for k in keys]
    t = np.arange(0, sched['samples'] / SR, 0.01)
    pos = np.empty((len(t), 3))
    for i, ti in enumerate(t):
        k = int(np.clip(np.searchsorted(tw, ti) - 1, 0, len(way) - 2))
        f = np.clip((ti - tw[k]) / (tw[k + 1] - tw[k]), 0, 1)
        f = 0.5 - 0.5 * np.cos(np.pi * f)  # ease in and out
        pos[i] = way[k] * (1 - f) + way[k + 1] * f
    return t, pos


def barks(n, rng, count=20):
    """Bursts of 0.3 s band noise, 400 Hz to 4 kHz, about as loud as a tick from 2 m."""
    from scipy.signal import butter, sosfilt
    out = np.zeros(n)
    sos = butter(4, [400, 4000], 'bp', fs=SR, output='sos')
    for _ in range(count):
        m = int(0.3 * SR)
        b = sosfilt(sos, rng.normal(0, 1, m)) * np.hanning(m)
        i = rng.integers(0, n - m)
        out[i : i + m] += b / np.std(b) * 0.004 / 2
    return out


def images(src, order=2):
    """Image sources of a shoebox room with corner at the origin: (position, bounces)."""
    out = []
    rng = range(-1, 2)
    for nx in rng:
        for ny in rng:
            for nz in rng:
                for q in np.ndindex(2, 2, 2):
                    n, q = np.array([nx, ny, nz]), np.array(q)
                    k = int(np.sum(np.abs(n - q) + np.abs(n)))
                    if k <= order:
                        out.append(((1 - 2 * q) * src + 2 * n * ROOM, k))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name', nargs='?', default='sim')
    ap.add_argument('--scan', type=float, default=60)
    ap.add_argument('--messy', action='store_true', help='fumbled holds, 1 cm off at the end, barking')
    ap.add_argument('--wrong', action='store_true', help='mic held on the right speaker')
    ap.add_argument('--yaw', type=float, default=0, help='speakers turned this many degrees to the walls')
    ap.add_argument('--mac', action='store_true', help="add the MacBook's speakers: 4 channels and a Mac hold")
    ap.add_argument('--raised', action='store_true',
                    help='with --mac: the right speaker 1.1 m higher, the laptop 0.9 m in front of the left one')
    ap.add_argument('--lamp', type=float, nargs='?', const=0.0,
                    help="Andrew's layout: the laptop on the desk, the left speaker on a lamp 1 m above and "
                         'a little behind it, the right one on the desk 0.9 m right of it and FWD m in front')
    args = ap.parse_args()
    global SPEAKERS
    if args.lamp is not None:  # turned 20 degrees to the walls
        a = np.radians(20)
        ax, fwd = np.array([np.cos(a), np.sin(a), 0]), np.array([-np.sin(a), np.cos(a), 0])
        mid = np.array([1.5, 0.8, 0.78])
        L = mid - 0.3 * ax - 0.35 * fwd + [0, 0, 1.0]
        R = mid + 0.9 * ax + args.lamp * fwd + [0, 0, 0.08]
        SPEAKERS = np.array([L, R, mid - 0.14 * ax, mid + 0.14 * ax])
        args.mac = False
    if args.yaw:
        a = np.radians(args.yaw)
        half = 0.4 * np.array([np.cos(a), np.sin(a), 0])
        center = np.array([1.8, 0.9, 0.95])
        SPEAKERS = np.array([center - half, center + half])
    if args.mac:  # the laptop 35 cm in front of the speakers' midpoint, 20 cm lower
        ax = (SPEAKERS[1] - SPEAKERS[0]) / np.linalg.norm(SPEAKERS[1] - SPEAKERS[0])
        fwd = np.array([-ax[1], ax[0], 0])
        mid = SPEAKERS.mean(0) + 0.35 * fwd + [0, 0, -0.2]
        if args.raised:
            mid = SPEAKERS[0] + 0.9 * fwd + [0, 0, -0.1]
            SPEAKERS[1, 2] += 1.1
        SPEAKERS = np.vstack([SPEAKERS, mid - 0.14 * ax, mid + 0.14 * ax])
    rng = np.random.default_rng(1)
    four = len(SPEAKERS) == 4
    sched = schedule(args.scan, 10, channels=4, mac_hold=6, gap=0.2) if four else schedule(args.scan, 10)
    t, pos = mic_path(sched, rng, args.messy, args.wrong)
    tk = tick() * 0.004
    x = np.zeros(sched['samples'])
    taps = np.arange(-16, 17)
    imgs = [images(s) for s in SPEAKERS]
    for s, ch, _ in sched['ticks']:
        mic = pos[min(int(s / SR / 0.01), len(pos) - 1)]
        h = np.zeros(int(0.06 * SR) + 64)
        lat = LATENCY + (MAC_LATENCY if ch >= 2 else 0)
        base = int(s * (1 + DRIFT) + lat * SR) - 32
        for p, k in imgs[ch]:
            d = np.linalg.norm(p - mic)
            at = (s + d / C * SR) * (1 + DRIFT) + lat * SR - base
            if at + 17 >= len(h):
                continue
            i = int(at)
            h[i + taps] += BETA**k / max(d, 0.05) * np.sinc(taps - (at - i)) * np.hanning(35)[1:-1]
        y = np.convolve(h, tk)
        y = y[: max(0, min(len(y), len(x) - base))]
        x[base : base + len(y)] += y
    x += rng.normal(0, 10 ** (-75 / 20), len(x))
    if args.messy:
        x += barks(len(x), rng)
    RUNS.mkdir(exist_ok=True)
    wavfile.write(RUNS / f'{args.name}.wav', SR, x.astype(np.float32))
    sched.update(name=args.name, truth=dict(room=ROOM.tolist(), speakers=SPEAKERS.tolist(),
                                            path=np.column_stack([t, pos]).round(4).tolist()))
    (RUNS / f'{args.name}.json').write_text(json.dumps(sched))
    print(f'wrote runs/{args.name}.wav, {len(sched["ticks"])} ticks, peak {20 * np.log10(np.abs(x).max()):.1f} dBFS')


if __name__ == '__main__':
    sys.exit(main())
