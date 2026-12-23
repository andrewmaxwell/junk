"""Writes house/decay.json, the data embedded (as whole dB) in the room decay page house/decay.html: decay times, clarity, decay curves and the
reflections at each seat, from the sweeps recorded by house.py. usage: python3 decayData.py"""

import json

import numpy as np
from scipy.io import wavfile

import decay
import house
from wedge import SR

SEATS = {'front_left': 'Front left', 'front_right': 'Front right', 'middle_left': 'Middle left', 'mid_1': 'Middle',
         'middle_right': 'Middle right', 'back_left': 'Back left', 'back_right': 'Back right',
         'balcony_left': 'Left balcony', 'balcony_right': 'Right balcony', 'balcony_rear': 'Rear balcony'}
FC = [1000 * 2 ** (i / 3) for i in range(-9, 10)]  # 125 Hz to 8 kHz
T = np.arange(0, 1.6, 0.02)


def curves(h):
    """Level in dB re the loudest moment, per third octave every 20 ms, and None once in the noise."""
    H, f = np.fft.rfft(h, 1 << 18), np.fft.rfftfreq(1 << 18, 1 / SR)
    w, out = int(0.04 * SR), []
    for fc in FC:
        l = np.abs(np.log2(np.maximum(f, 1) / fc))
        e = np.fft.irfft(H * np.clip((0.22 - l) / 0.08, 0, 1) ** 0.5)[:len(h)] ** 2
        noise = e[-len(e) // 5:].mean()
        v = np.convolve(e, np.ones(w) / w, 'same')
        # 0 is the level as the sound arrives
        k = SR // 10 + (T * SR).astype(int)
        top = v[SR // 10 - w // 2:SR // 10 + w].max()
        db = 10 * np.log10(np.maximum(v[k] - noise, 1e-30) / top)
        gone = np.flatnonzero(v[k] < 2 * noise)
        out.append([None if len(gone) and i >= gone[0] else round(float(min(x, 0)), 1) for i, x in enumerate(db)])
    return out


def reflections(h):
    H, f = np.fft.rfft(h), np.fft.rfftfreq(len(h), 1 / SR)
    e = np.fft.irfft(H * ((f > 700) & (f < 8000)), len(h)) ** 2
    w = int(0.002 * SR)
    v = 10 * np.log10(np.convolve(e, np.ones(w) / w, 'same') + 1e-30)
    v = v[SR // 10 - int(0.004 * SR):][:int(0.304 * SR)]
    v = v[:len(v) // w * w].reshape(-1, w).max(1)
    return [round(float(x - v.max()), 1) for x in v]  # one value per 2 ms, from -4 ms


def main():
    seats = []
    for n, label in SEATS.items():
        m = json.loads((house.OUT / f'{n}.json').read_text())
        x = wavfile.read(house.OUT / f'{n}.wav')[1].astype(float)
        irs, _, _ = house.split(x, m['order'], 3.0)
        h = irs[m['order'].index('both')]
        d = [decay.decay(h, fc) for fc in decay.OCTAVES]
        num = lambda v: None if np.isnan(v) else round(float(v), 2)
        seats.append(dict(id=n, name=label, rt=[num(v['rt']) for v in d], c50=[num(v['c50']) for v in d],
                          curves=curves(h), refl=reflections(h), late=decay.echoes(h)))
    (house.OUT / 'decay.json').write_text(json.dumps(dict(octaves=decay.OCTAVES, bands=[round(f) for f in FC],
                                                          t=[round(float(v), 2) for v in T], seats=seats), separators=(',', ':')))
    for i, fc in enumerate(decay.OCTAVES):
        print(fc, 'RT', round(np.mean([s['rt'][i] for s in seats if s['rt'][i]]), 2), 'C50', round(np.mean([s['c50'][i] for s in seats]), 1))
    print('late', {s['name']: s['late'] for s in seats if s['late']})
    for b in (3, 6, 9, 15):
        print(round(FC[b]), 'Hz curve at 0, .2, .5, 1 s, average:', [round(float(np.mean([s['curves'][b][k] for s in seats if s['curves'][b][k] is not None])), 1) for k in (0, 10, 25, 50)])


if __name__ == '__main__':
    main()
