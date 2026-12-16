"""Turn a recording into echo tracks: for every tick, echo strength against path length.

usage: python3 analyze.py NAME [--hold-cm 2]
Reads runs/NAME.wav and runs/NAME.json, writes runs/NAME.tracks.json for index.html.
--hold-cm is how far the mic capsule sits from the left tweeter during the start and end.
"""

import argparse
import base64
import json
import sys

import numpy as np

from common import NAMES, RUNS, SR, C, load, tick

PRE_S = 0.001  # each column starts this long before sound could arrive
MAX_M = 12.0  # path lengths shown
STILL = 4  # samples: the mic counts as still on the speaker while its delay moves less than this


def envelope(x, meta):
    """Matched filter for the tick, then the envelope: peaks where a tick arrives."""
    k = tick(meta['f1'], meta['f2'], meta['tick_s'])
    n = 1 << int(np.ceil(np.log2(len(x) + len(k))))
    y = np.fft.rfft(x, n) * np.conj(np.fft.rfft(k, n))
    z = np.zeros(n, complex)  # analytic signal: keep only positive frequencies
    z[: n // 2 + 1] = y
    z[1 : n // 2] *= 2
    return np.abs(np.fft.ifft(z))[: len(x)] / np.sum(k * k)


def refine(env, i):
    """Sub-sample peak position by fitting a parabola through three points."""
    a, b, c = env[i - 1], env[i], env[i + 1]
    d = a - 2 * b + c
    return i + (0.5 * (a - c) / d if d < 0 else 0.0)


def peak_near(env, center, half):
    lo, hi = int(center - half), int(center + half)
    return refine(env, lo + int(np.argmax(env[lo:hi])))


def comb(envmax, starts, lags):
    """For each lag, the median over ticks of the envelope that far after each tick left.
    The median ignores the odd tick spoiled by a bark or a fumble."""
    return np.median(envmax[np.asarray(starts)[:, None] + lags[None, :]], 0)


def clock(env, meta, problems):
    """Delay from a tick leaving to it arriving at the mic on the left speaker, as a straight line
    over the recording: the two clocks drift apart, and the start and end holds pin both ends."""
    from scipy.ndimage import maximum_filter1d

    envmax = maximum_filter1d(env, 49)  # 0.5 ms either way, so drift during a hold still lines up
    hold = {ch: {ph: [s for s, c, p in meta['ticks'] if c == ch and p == ph] for ph in ('start', 'end')}
            for ch in (0, 1)}
    e0 = meta['ticks'][0][0]
    noise = np.median(env[max(0, e0 - SR // 2) : e0]) + 1e-9
    thr = 30 * noise

    # latency, up to 3 s. Ticks repeat, so a lag that hears every tick also hears the tick before
    # it at one period less. Only the true lag hears the first tick, which has silence before it.
    lags = np.arange(0, 3 * SR)
    sc0 = comb(envmax, hold[0]['start'], lags)
    lat = next((int(lg) for lg in np.flatnonzero(sc0 > thr) if envmax[e0 + lg] > thr), int(np.argmax(sc0)))
    # that's where the tick's skirt first rises out of the noise; its peak is up to 12 ms later
    lat += int(np.argmax(sc0[lat : lat + int(0.012 * SR)]))

    # which speaker was the mic held on? The other one is heard later and quieter
    near = np.arange(lat - int(0.012 * SR), lat + int(0.012 * SR))
    sc1 = comb(envmax, hold[1]['start'], near)
    h = 0
    if sc1.max() > 2 * sc0[lat]:
        h, lat = 1, int(near[np.argmax(sc1)])
        problems.append('the mic was held on the RIGHT speaker; that works, but distances '
                        'are measured from it instead (fine, just use the same one each time)')
    left = hold[h]

    # the end hold: search ±30 ms around the start's latency for the drifted one
    lags_e = np.arange(max(0, lat - int(0.03 * SR)), lat + int(0.03 * SR))
    lat_e = int(lags_e[np.argmax(comb(envmax, left['end'], lags_e))]) if left['end'] else lat

    pts = [(s, peak_near(env, s + lat, 0.002 * SR) - s) for s in left['start']]
    pts += [(s, peak_near(env, s + lat_e, 0.002 * SR) - s) for s in left['end']]
    pts = np.array(pts)
    is_end = pts[:, 0] >= (left['end'][0] if left['end'] else np.inf)
    # robust line: of the lines through one start tick and one end tick, the one most ticks sit
    # on (within STILL samples), so a hold that took a while to settle doesn't throw it off
    a = np.median(pts[~is_end], 0)
    slope, icept, most = 0.0, a[1], -1
    for p in pts[~is_end]:
        for q in pts[is_end] if is_end.any() else [p + [1, 0]]:
            sl = (q[1] - p[1]) / (q[0] - p[0])
            ic = p[1] - sl * p[0]
            n = int((np.abs(pts[:, 1] - (ic + sl * pts[:, 0])) < STILL).sum())
            if n > most:
                slope, icept, most = sl, ic, n
    for _ in range(3):
        keep = np.abs(pts[:, 1] - (icept + slope * pts[:, 0])) < STILL
        n_start, n_end = int((keep & ~is_end).sum()), int((keep & is_end).sum())
        if n_start < 3 or n_end < 3:
            break
        slope, icept = np.polyfit(pts[keep, 0], pts[keep, 1], 1)
    if n_end < 3:
        problems.append('no steady stretch on the speaker in the end hold, so the clock drift is a guess')
        slope, icept = 0.0, a[1]
    if n_start < 3:
        problems.append('no steady stretch on the speaker in the start hold')
    resid = pts[keep, 1] - (icept + slope * pts[keep, 0])
    info = dict(latency_ms=round(icept / SR * 1000, 3), drift_ppm=round(slope * 1e6, 2),
                still_start=f'{n_start}/{int((~is_end).sum())}', still_end=f'{n_end}/{int(is_end.sum())}',
                resid_us=round(float(np.sqrt(np.mean(resid**2))) / SR * 1e6, 1) if keep.any() else None)
    info['held_on'] = 'LR'[h]
    return (lambda s: icept + slope * s), info, h


def mac_delay(env, meta, delay, hold_m, problems):
    """The MacBook's speakers lag the headphone jack by some ms of processing. In the 'mac' hold
    the mic sits on the Mac's left speaker, so its tick arrives that much after a zero-length path."""
    ticks = [s for s, c, p in meta['ticks'] if c == 2 and p == 'mac']
    if not ticks:
        if meta.get('channels', 2) > 2:
            problems.append("no 'mac' hold, so the Mac speakers' delay is unknown")
        return 0.0
    lags = []
    for s in ticks:
        zero = s + delay(s)
        lags.append(peak_near(env, zero + 0.025 * SR, 0.025 * SR) - zero)  # 0 to 50 ms late
    lags = np.array(lags)
    med = np.median(lags)
    steady = np.abs(lags - med) < STILL
    if steady.sum() < 3:
        problems.append("the mic wasn't steady on the Mac's left speaker in the 'mac' hold")
    # the zero point already stands for the hold distance (the clock was set with the mic on the
    # left speaker's grille), and the mic sits the same way on the Mac's, so no correction
    return float(np.median(lags[steady]))


def heard_from(out, at, phase, hold_m):
    """With the mic held on speaker `at` during `phase`: the median distance to each other speaker.
    Only ticks while the mic sat still on it count, and nothing within 10 cm: a speaker can leak
    a faint copy of another channel, and on the grille that leak is as loud as the real thing."""
    hs = out['speakers'][at]
    settled = [t for t, d, p in zip(hs['times'], hs['direct'], hs['phase']) if p == phase and abs(d - hold_m) < 0.01]
    res = {}
    for ch, sp in enumerate(out['speakers']):
        if ch == at:
            continue
        ds = [d for t, d, p, n in zip(sp['times'], sp['direct'], sp['phase'], sp['noisy'])
              if p == phase and not n and d > 0.1 and any(abs(t - u) < 0.5 for u in settled)]
        if ds:
            res[ch] = float(np.median(ds))
    return res


def columns(env, meta, delay, ch, hold_m, offset=0.0):
    pre, rows = int(PRE_S * SR), int(PRE_S * SR) + int(MAX_M / C * SR)
    img, times, direct, drow, phase, noisy = [], [], [], [], [], []
    for s, c, ph in meta['ticks']:
        if c != ch:
            continue
        zero = s + delay(s) + offset  # where a zero-length path would land, in recording samples
        a = int(round(zero)) - pre
        if a < 0 or a + rows > len(env):
            continue
        col = env[a : a + rows]
        db = 20 * np.log10(col / col.max() + 1e-9)
        # direct sound: the first arrival within 15 dB of the loudest
        i0 = int(np.argmax(db > -15))
        j = refine(col, max(1, min(i0 + int(np.argmax(col[i0 : i0 + 15])), rows - 2)))
        # spoiled tick: something loud (a bark, a bump) in the 40 ms before any sound could arrive
        before = env[max(0, a - int(0.04 * SR)) : a].max()
        noisy.append(bool(before > 0.1 * col.max()))
        direct.append((j - pre - (zero - round(zero))) / SR * C + hold_m)
        drow.append(round(float(j), 2))
        img.append(np.clip((db + 60) / 60 * 255, 0, 255).astype(np.uint8))
        times.append(s / SR)
        phase.append(ph)
    return dict(times=times, direct=direct, directRow=drow, phase=phase, noisy=noisy,
                image=base64.b64encode(np.stack(img).tobytes()).decode())


def truth_direct(meta, ch, times):
    tr = meta['truth']
    path = np.array(tr['path'])  # rows of t, x, y, z
    spk = np.array(tr['speakers'][ch])
    pos = np.stack([np.interp(times, path[:, 0], path[:, i]) for i in (1, 2, 3)], 1)
    return np.linalg.norm(pos - spk, axis=1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--hold-cm', type=float, default=2.0)
    args = ap.parse_args()
    meta, x = load(args.name)
    env = envelope(x, meta)
    problems = []
    delay, info, held = clock(env, meta, problems)
    hold_m = args.hold_cm / 100
    n_ch = meta.get('channels', 2)
    labels = NAMES[n_ch]
    mac = mac_delay(env, meta, delay, hold_m, problems) if n_ch > 2 else 0.0
    if n_ch > 2:
        info['mac_delay_ms'] = round(mac / SR * 1000, 3)
    out = dict(name=args.name, sr=SR, c=C, pre=int(PRE_S * SR), rows=int(PRE_S * SR) + int(MAX_M / C * SR),
               hold=hold_m, phases=meta['phases'], clock=info, names=labels, speakers=[])
    for ch in range(n_ch):
        sp = columns(env, meta, delay, ch, hold_m, mac if ch >= 2 else 0.0)
        if 'truth' in meta:
            sp['truthDirect'] = truth_direct(meta, ch, np.array(sp['times'])).tolist()
        out['speakers'].append(sp)

    # the other speaker heard from the mic on the held one: their spacing. The same at both
    # ends if the mic went back to the same spot; a difference skews every distance in between.
    # Only count ticks while the mic sat on the speaker, and ignore anything within 10 cm: the
    # Logitech amp leaks a faint copy of the other channel out of the held speaker, and on the
    # grille that leak can be as loud as the real speaker.
    hs, r = out['speakers'][held], out['speakers'][1 - held]
    settled = [t for t, d, p in zip(hs['times'], hs['direct'], hs['phase'])
               if p != 'scan' and abs(d - hold_m) < 0.01]
    sep = {ph: [d for t, d, p, n in zip(r['times'], r['direct'], r['phase'], r['noisy'])
                if p == ph and not n and d > 0.1 and any(abs(t - u) < 0.3 for u in settled)]
           for ph in ('start', 'end')}
    if sep['start']:
        info['spacing_cm'] = round(float(np.median(sep['start'])) * 100, 1)
    if sep['start'] and sep['end']:
        moved = (np.median(sep['end']) - np.median(sep['start'])) * 100
        info['end_vs_start_cm'] = round(float(moved), 1)
        if abs(moved) > 3:
            problems.append(f'the mic went back to a spot {abs(moved):.0f} cm different from the start '
                            '(judged by the other speaker): distances drift by up to that much')
    # how far apart the speakers are, heard from the left one and (with the Mac) from the Mac's left
    geo = {}
    for at, phase in ((held, 'start'), (2, 'mac')):
        if at < n_ch:
            for ch, d in heard_from(out, at, phase, hold_m).items():
                geo[f'{labels[at]} to {labels[ch]}'] = round(d, 3)
    out['geometry'] = geo
    if n_ch > 2:
        info['speakers_cm'] = ', '.join(f'{k} {v * 100:.0f}' for k, v in geo.items())
        a, b = geo.get('left to mac left'), geo.get('mac left to left')
        if a and b:
            info['two_ways_cm'] = round((a - b) * 100, 1)
            if abs(a - b) > 0.06:  # the mic sits a couple of cm off each grille, so a few cm is normal
                problems.append(f'the left speaker to Mac distance came out {abs(a - b) * 100:.0f} cm different '
                                'measured from each end: the Mac delay or a hold is off')
    noisy = sum(sum(sp['noisy']) for sp in out['speakers'])
    total = sum(len(sp['noisy']) for sp in out['speakers'])
    info['noisy_ticks'] = f'{noisy}/{total}'
    if noisy > 0.2 * total:
        problems.append(f'{noisy} of {total} ticks had loud noise just before them (dogs? talking?)')
    for p in meta['phases']:
        seg = x[int(p['start'] * SR) : int(p['end'] * SR)]
        info[f"peak_{p['name']}_dbfs"] = round(float(20 * np.log10(np.abs(seg).max() + 1e-12)), 1)
        if info[f"peak_{p['name']}_dbfs"] > -1:
            problems.append(f"the mic clipped during '{p['name']}': turn the speakers down a little")

    (RUNS / f'{args.name}.tracks.json').write_text(json.dumps(out))
    idx_path = RUNS / 'index.json'
    names = json.loads(idx_path.read_text()) if idx_path.exists() else []
    names = [n for n in names if n != args.name] + [args.name]  # newest last
    idx_path.write_text(json.dumps(names))

    for k, v in info.items():
        print(f'{k:16s} {v}')
    if 'truth' in meta:
        for ch, sp in enumerate(out['speakers']):
            err = np.abs(np.array(sp['direct']) - np.array(sp['truthDirect'])) * 100
            print(f"{out['names'][ch]} direct distance error: median {np.median(err):.1f} cm, "
                  f'90th pct {np.percentile(err, 90):.1f} cm')
    print(f'wrote runs/{args.name}.tracks.json')
    for p in problems:
        print('NOTE:' if 'RIGHT speaker' in p else 'PROBLEM:', p)
    if not problems:
        print('no problems found')


if __name__ == '__main__':
    sys.exit(main())
