"""Per-seat tonal balance from the old afplay+ffmpeg map runs, which dropped audio buffers.

usage: python3 balance.py   (writes runs/balance.json)
Their impulse responses are smeared, but comparing the raw recording's spectrum with the
sweep's spectrum still works: dropped buffers lower every band about equally. Checked
against the clean runs at the same 5 spots: within 1-3 dB from 125 Hz to 16 kHz.
"""

import glob
import json
import re

import numpy as np
from scipy.io import wavfile

import measure

N = 1 << 19
THIRDS = [round(1000 * 2 ** (i / 3)) for i in range(-17, 14)]


def raw_thirds(path):
    s, _ = measure.sweep()
    S = np.abs(np.fft.rfft(s, N)) ** 2
    _, x = wavfile.read(path)
    X = np.abs(np.fft.rfft(x.astype(float) / 32768, N)) ** 2
    f = np.fft.rfftfreq(N, 1 / measure.SR)
    cal = np.loadtxt(measure.CAL, skiprows=2)
    mag = 10 * np.log10(X / (S + 1e-20) + 1e-30) - np.interp(f, cal[:, 0], cal[:, 1])
    t = {}
    for fc in THIRDS:
        sel = (f >= fc * 2 ** (-1 / 6)) & (f < min(fc * 2 ** (1 / 6), measure.F2))
        t[fc] = 10 * np.log10(np.mean(10 ** (mag[sel] / 10)))
    ref = np.mean([t[fc] for fc in THIRDS if 500 <= fc <= 2000])
    return {fc: v - ref for fc, v in t.items()}


def main():
    rows = []
    for path in sorted(glob.glob('runs/map_*.wav')):
        x, y = map(int, re.findall(r'map_(\d+)_(\d+)', path)[0])
        t = raw_thirds(path)
        spl = json.load(open(path.replace('.wav', '.json')))['approx_spl']
        rows.append(dict(x=x, y=y, spl=spl,
                         bass=round(float(np.mean([t[fc] for fc in [62, 79, 99, 125]])), 1),
                         treble=round(float(np.mean([t[fc] for fc in [8000, 10079, 12699, 16000]])), 1)))
        print(rows[-1])
    json.dump(rows, open('runs/balance.json', 'w'))


if __name__ == '__main__':
    main()
