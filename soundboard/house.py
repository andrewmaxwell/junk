"""Measure the main speakers and subs from a seat, separately and together.

usage: python3 house.py NAME [--rounds 2] [--configs mains subs both flipped left right]
       python3 house.py NAME NAME ... --seats 'front left' 'front right' ... [--move 30]   (says where to go)
       python3 house.py --analyze NAME
Point the UMIK-1 at the main speakers (midway between them), at ear height: this uses the 0 degree
calibration file. The mains hang about 45 degrees up and forward from the middle seats.
Sweeps go from the Mac over Bluetooth. Between sweeps the board switches what is playing:
mains only, subs only, both, both with the subs' polarity flipped (output 14), left main, right main.
The wedges and the Aux Mix (hallway, stream) are muted. Every setting is put back.
Saves house/NAME.wav and NAME.json.
"""

import argparse
import json
import time
from pathlib import Path

import numpy as np
from scipy.io import wavfile

import wedge
from wedge import SR, SR_OUT, Board, fader

wedge.F1, wedge.F2, wedge.DUR = 22.0, 20000.0, 4.0
OUT = Path(__file__).parent / 'house'
CAL = Path.home() / 'Downloads/7209979.txt'
LEAD, GAP = 2.0, 2.0
STEP = wedge.DUR + GAP
# main LR on, subs on, subs flipped, then which main speakers get the sweep. Left and right are picked by
# the Mac's channel (its left arrives on Bluetooth R): the board links Bluetooth L and R, so taking one
# off the mains takes both off.
CONFIGS = {
    'mains': (1, 0, 0, 1, 1), 'subs': (0, 1, 0, 1, 1), 'both': (1, 1, 0, 1, 1), 'flipped': (1, 1, 1, 1, 1),
    'left': (1, 0, 0, 1, 0), 'right': (1, 0, 0, 0, 1)}
PATHS = ('/main/st/mix/on', '/bus/08/mix/on', '/outputs/main/14/invert')
F = np.geomspace(25, 18000, 48 * 9)


def split(x, order, seconds=1.0):
    """One impulse response per sweep, from 100 ms before it arrives."""
    n = 1 << int(np.ceil(np.log2(len(x) + wedge.DUR * SR * 1.1)))
    X, ff = np.fft.rfft(x, n), np.fft.rfftfreq(n, 1 / SR)
    hi = (ff > 1500) & (ff < 12000)
    dec = lambda e, band=1: np.fft.irfft(X * np.fft.rfft(wedge.sweep(SR, e)[1], n) * band, n)
    full = [i for i, c in enumerate(order) if c != 'subs']  # the subs alone have no treble to time by
    score = lambda e: np.sort(np.abs(dec(e, hi)).reshape(-1, 1 << 12).max(1))[-len(full):].mean()
    e = max(np.arange(-6, 6.1, 0.5) * 1e-3, key=score)
    e = max(e + np.arange(-4, 5) * 1e-4, key=score)
    h, s = np.abs(dec(e, hi)), STEP * (1 + e) * SR
    # slide the whole pattern of sweeps along to find where it fits, then refine each one
    env = h[:len(h) // 48 * 48].reshape(-1, 48).max(1)
    a, b = (int((LEAD + wedge.DUR + v) * SR / 48) for v in (-0.5, 2))  # Bluetooth is up to 2 s late
    first = (a + int(np.argmax(sum(env[int(i * s / 48) + a:][:b - a] for i in full)))) * 48
    at = {}
    for i in full:
        a = max(0, int(first + i * s - 0.15 * SR))
        at[i] = a + int(np.argmax(h[a:a + int(0.3 * SR)]))
    # a speaker that made no sound has no arrival of its own: place it by the others
    at = {i: p for i, p in at.items() if h[p] > 0.1 * max(h[q] for q in at.values())}
    k, c = np.polyfit(list(at), list(at.values()), 1)
    y = dec(e)
    pos = [at.get(i, int(k * i + c)) for i in range(len(order))]
    return [y[max(0, p - SR // 10):][:int(seconds * SR)] for p in pos], pos, e


def level(ir, octaves=1 / 6):
    t = np.arange(len(ir)) / SR - 0.1
    w = np.clip((t + 0.06) / 0.03, 0, 1) * np.clip((0.7 - t) / 0.2, 0, 1)
    p, ff = np.abs(np.fft.rfft(ir * w, 1 << 17)) ** 2, np.fft.rfftfreq(1 << 17, 1 / SR)
    c = np.loadtxt(CAL, skiprows=1)
    cum = np.r_[0, np.cumsum(p)]
    a, b = (np.searchsorted(ff, F * 2 ** (s * octaves / 2)) for s in (-1, 1))
    return 10 * np.log10((cum[b] - cum[a]) / np.maximum(b - a, 1) + 1e-20) - np.interp(F, c[:, 0], c[:, 1])


def analyze(name):
    meta = json.loads((OUT / f'{name}.json').read_text())
    x = wavfile.read(OUT / f'{name}.wav')[1].astype(float)
    order = meta['order']
    irs, pos, e = split(x, order)
    L = {c: np.array([level(irs[i]) for i, o in enumerate(order) if o == c]) for c in dict.fromkeys(order)}
    quiet = level(np.r_[x[:SR // 2], np.zeros(SR // 2)])
    ref = L[order[0]].mean(0)[(F > 500) & (F < 2000)].mean()
    body = lambda i: x[max(0, pos[i] - int(3 * SR)):pos[i]]
    print(f'{name}: peak {20 * np.log10(np.abs(x).max()):.1f} dBFS, clock {e * 1e6:.0f} ppm, flags {meta["flags"] or "none"}; SPL',
          {o: round(20 * np.log10(body(i).std()) - wedge.DBFS_AT_94 + 94) for i, o in enumerate(order)})
    ok = (F > 35) & (F < 12000)
    print('repeat difference, worst / typical dB:',
          {c: (round(float(np.ptp(v, 0)[ok & ((F < 100) if c == 'subs' else True)].max()), 1),
               round(float(np.median(np.ptp(v, 0)[ok & ((F < 100) if c == 'subs' else True)])), 1)) for c, v in L.items() if len(v) > 1})
    M = {c: 10 * np.log10(np.mean(10 ** (v / 10), 0)) - ref for c, v in L.items()}
    print('    Hz ' + ''.join(f'{c:>9s}' for c in M))
    for fc in [1000 * 2 ** (i / 6) for i in range(-31, -16)] + [1000 * 2 ** (i / 3) for i in range(-8, 13)]:
        print(f'{fc:6.0f} ' + ''.join(f'{np.interp(fc, F, v):9.1f}' for v in M.values()))
    return F, M


def self_test():
    """A pretend room: subs below 90 Hz wired backwards must show as louder when flipped."""
    from scipy.signal import butter, fftconvolve, sosfilt
    rng, order = np.random.default_rng(0), [*CONFIGS] * 2
    lp, hp = butter(4, 90, 'low', fs=SR, output='sos'), butter(4, 90, 'high', fs=SR, output='sos')
    x = rng.normal(0, 1e-5, int((LEAD + STEP * len(order) + 2) * SR))
    s = wedge.sweep(SR, -0.0031)[0] * 0.02
    d = np.zeros(4800)
    d[960] = 1
    for i, c in enumerate(order):
        m, sub, flip, a, b = CONFIGS[c]
        h = m * (a + b) / 2 * sosfilt(hp, d) - sub * (1 - 2 * flip) * sosfilt(lp, d)
        at = int((LEAD + 0.3 + i * STEP * (1 - 0.0031)) * SR)
        y = fftconvolve(s, h)
        x[at:at + len(y)] += y
    irs, _, e = split(x, order)
    v = {c: np.interp(90, F, level(irs[i])) for i, c in enumerate(order)}
    assert abs(e + 0.0031) < 2e-4, e
    # 4th-order halves add up in phase, so wired backwards they cancel at 90 Hz
    assert v['flipped'] - v['both'] > 8 and abs(v['flipped'] - v['mains'] - 6) < 1 and abs(v['mains'] - v['left'] - 6) < 0.5, v
    print('self-test: spotted the backwards subs', {c: round(float(k - v['mains']), 1) for c, k in v.items()})


def main():
    import sounddevice as sd
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='+')
    ap.add_argument('--seats', nargs='+', help='one per NAME; the first starts right away')
    ap.add_argument('--move', type=float, default=30)
    ap.add_argument('--analyze', action='store_true')
    ap.add_argument('--rounds', type=int, default=2)
    ap.add_argument('--configs', nargs='+', default=[*CONFIGS], choices=[*CONFIGS])
    ap.add_argument('--level', type=float, default=-15)
    ap.add_argument('--note', default='')
    a = ap.parse_args()
    if a.analyze:
        return [analyze(n) for n in a.names]
    assert len(a.names) == 1 or len(a.seats or []) == len(a.names), 'give one seat per name'
    names = [d['name'] for d in sd.query_devices()]
    for d in ('UMIK-1', 'Esinkin BT Adapter'):
        assert d in names, f'{d} is not connected to the Mac'
    self_test()
    OUT.mkdir(exist_ok=True)
    assert not any((OUT / f'{n}.json').exists() for n in a.names), 'pick another name'
    b, order = Board(), a.configs * a.rounds
    plan = [(f'/bus/{n}/mix/on', 0) for n in ('01', '02', '05')]
    for x in ('03', '04'):
        plan += [(f'/auxin/{x}/eq/on', 0), (f'/auxin/{x}/mix/05/on', 0), (f'/auxin/{x}/mix/08/on', 1), (f'/auxin/{x}/mix/st', 1),
                 (f'/auxin/{x}/mix/fader', fader(-3)), (f'/auxin/{x}/mix/on', 1)]
    plan += list(zip(PATHS, CONFIGS['mains']))
    before = [(p, b.get(p)) for p, _ in plan]
    s = wedge.sweep(SR_OUT)[0] * 10 ** (a.level / 20)
    out = np.zeros((int((LEAD + STEP * len(order) + 0.5) * SR_OUT), 2), np.float32)
    for i, c in enumerate(order):
        k = int((LEAD + i * STEP) * SR_OUT)
        out[k:k + len(s)] = s[:, None] * (CONFIGS[c][4], CONFIGS[c][3])
    try:
        for p, v in plan:
            b.set(p, v)
        if not a.seats:
            wedge.speak('Measuring the main speakers. Please stay quiet and away from the microphone.')
        for i, name in enumerate(a.names):
            if a.seats:
                if i:
                    wedge.speak(f'Next, move to {a.seats[i]}.')
                    time.sleep(max(0, a.move - 10))
                    wedge.speak(f'Ten seconds. {a.seats[i]}.')
                    time.sleep(8)
                wedge.speak(f'Measuring {a.seats[i]}. Quiet please.')
            sweeps(b, sd, name, order, out, a)
        for p, v in zip(PATHS, CONFIGS['mains']):
            b.set(p, v)
        wedge.speak('All finished. Thank you.')
    finally:
        for p, v in reversed(before):
            b.set(p, v)
    for n in a.names:
        analyze(n)


def sweeps(b, sd, name, order, out, a):
    blocks, flags, pos = [], [], [0]

    def on_in(d, n, t, status):
        flags.extend([f'in: {status}'] if status else [])
        blocks.append(d.copy())

    def on_out(d, n, t, status):
        flags.extend([f'out: {status}'] if status else [])
        c = out[pos[0]:pos[0] + n]
        d[:len(c)], d[len(c):] = c, 0
        pos[0] += n

    def switch(c):
        for p, v in zip(PATHS, CONFIGS[c]):
            b.set(p, v)

    switch(order[0])
    with sd.InputStream(device='UMIK-1', samplerate=SR, channels=1, dtype='float32', latency='high', callback=on_in), \
            sd.OutputStream(device='Esinkin BT Adapter', samplerate=SR_OUT, channels=2, dtype='float32', latency='high', callback=on_out):
        for i, c in enumerate(order):
            # 1.2 s after the last sweep left the Mac: it has arrived and died away by then
            while i and pos[0] / SR_OUT < LEAD + i * STEP - 0.8:
                time.sleep(0.01)
            switch(c)
            late = pos[0] / SR_OUT - (LEAD + i * STEP)
            if late > 0:
                flags.append(f'{c} switched {late:.2f} s late')
        while pos[0] < len(out):
            time.sleep(0.05)
        time.sleep(1.2)
    switch('mains')
    x = np.concatenate(blocks)[:, 0]
    wavfile.write(OUT / f'{name}.wav', SR, x)
    note = f'{a.note} {a.seats[a.names.index(name)]}'.strip() if a.seats else a.note
    (OUT / f'{name}.json').write_text(json.dumps(dict(
        name=name, time=time.strftime('%Y-%m-%d %H:%M:%S'), order=order, level_db=a.level, note=note, flags=flags,
        lead=LEAD, gap=GAP, f1=wedge.F1, f2=wedge.F2, dur=wedge.DUR, cal=CAL.name), indent=1))
    print(name, 'saved,', round(len(x) / SR), 's, peak', round(20 * np.log10(np.abs(x).max()), 1), 'dBFS, flags', flags or 'none', flush=True)


if __name__ == '__main__':
    main()
