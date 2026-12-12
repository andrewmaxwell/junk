"""Play a log sweep, record the UMIK-1, and print the calibrated response.

usage: python3 measure.py NAME [--channel both|left|right] [--level -12]
Saves runs/NAME.json and prints 1/3-octave levels plus the 7 PMP960M EQ bands.
"""

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from scipy.io import wavfile

HERE = Path(__file__).parent
RUNS = HERE / 'runs'
CAL = Path.home() / 'Downloads/7209979_90deg.txt'
DBFS_AT_94 = -26.4907  # UMIK-1 sensitivity from REW for this serial
SR = 48000
F1, F2, DUR = 20.0, 20000.0, 3.0
EQ_BANDS = [63, 160, 400, 1000, 2500, 6300, 16000]


def sweep():
    t = np.arange(int(SR * DUR)) / SR
    k = np.log(F2 / F1)
    s = np.sin(2 * np.pi * F1 * DUR / k * (np.exp(t * k / DUR) - 1))
    fade = int(0.02 * SR)
    s[:fade] *= np.linspace(0, 1, fade)
    s[-fade:] *= np.linspace(1, 0, fade)
    inv = s[::-1] * np.exp(-t * k / DUR)  # Farina inverse filter
    return s, inv


def play_and_record(sig, channel, level_db):
    amp = 10 ** (level_db / 20)
    pad = np.zeros(int(0.3 * SR))
    mono = np.concatenate([pad, sig * amp, pad, np.zeros(int(1.2 * SR))])
    l = mono if channel in ('both', 'left') else mono * 0
    r = mono if channel in ('both', 'right') else mono * 0
    out = HERE / 'runs/_play.wav'
    rec = HERE / 'runs/_rec.wav'
    wavfile.write(out, SR, (np.stack([l, r], 1) * 32767).astype(np.int16))
    rec.unlink(missing_ok=True)
    total = len(mono) / SR + 0.8
    ff = subprocess.Popen(
        ['ffmpeg', '-loglevel', 'error', '-f', 'avfoundation', '-i', ':UMIK-1',
         '-t', f'{total:.2f}', '-ac', '1', '-ar', str(SR), '-y', str(rec)])
    time.sleep(0.5)
    subprocess.run(['afplay', str(out)], check=True)
    ff.wait()
    sr, x = wavfile.read(rec)
    x = x.astype(np.float64)
    if x.dtype.kind != 'f' or np.abs(x).max() > 1.5:
        x /= 32768.0
    return x


def response(x, inv):
    n = 1 << int(np.ceil(np.log2(len(x) + len(inv))))
    ir = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(inv, n), n)
    # Find the direct sound from the highs: with strong bass the loudest IR sample
    # can be a bass swing a few ms late, and fading in before it cuts the treble.
    hi = np.fft.irfft(np.fft.rfft(ir) * (np.fft.rfftfreq(n, 1 / SR) > 2000), n)
    peak = int(np.argmax(np.abs(hi)))
    # Like REW, keep 100 ms before the peak (the strongest treble can be a reflection
    # that arrives after the direct sound) and 500 ms after. Harmonic distortion lands
    # about 300 ms early, so it stays outside.
    pre, fin, fout = int(0.1 * SR), int(0.01 * SR), int(0.05 * SR)
    a, b = peak - pre, peak + int(0.5 * SR)
    seg = ir[a:b] * np.concatenate(
        [np.hanning(2 * fin)[:fin], np.ones(b - a - fin - fout),
         np.hanning(2 * fout)[fout:]])
    spec = np.fft.rfft(seg, 1 << 17)
    f = np.fft.rfftfreq(1 << 17, 1 / SR)
    mag = 20 * np.log10(np.abs(spec) + 1e-12)
    cal = np.loadtxt(CAL, skiprows=2)
    mag -= np.interp(f, cal[:, 0], cal[:, 1])
    clip = np.abs(x).max()
    # HVAC rumble below 40 Hz dominates the raw level but doesn't affect the sweep
    lead = x[: int(0.3 * SR)]
    lead_f = np.fft.rfftfreq(len(lead), 1 / SR)
    lead = np.fft.irfft(np.fft.rfft(lead) * (lead_f > 40), len(lead))
    noise = 20 * np.log10(np.std(lead) + 1e-12)
    return f, mag, clip, noise


def band(f, mag, fc, width):
    lo, hi = fc * 2 ** (-width / 2), min(fc * 2 ** (width / 2), F2)  # sweep stops at 20k
    sel = (f >= lo) & (f < hi)
    return float(10 * np.log10(np.mean(10 ** (mag[sel] / 10))))  # power average


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--channel', default='both', choices=['both', 'left', 'right'])
    ap.add_argument('--level', type=float, default=-12)
    args = ap.parse_args()
    RUNS.mkdir(exist_ok=True)
    s, inv = sweep()
    x = play_and_record(s, args.channel, args.level)
    f, mag, clip, noise = response(x, inv)
    thirds = [round(1000 * 2 ** (i / 3)) for i in range(-17, 14)]  # 20 Hz..20 kHz
    t = {fc: band(f, mag, fc, 1 / 3) for fc in thirds}
    ref = np.mean([t[fc] for fc in thirds if 500 <= fc <= 2000])
    rel3 = {fc: round(v - ref, 1) for fc, v in t.items()}
    eq = {fc: round(band(f, mag, fc, 1.0) - ref, 1) for fc in EQ_BANDS}
    # Rough SPL of the sweep at the mic (signal RMS during the sweep)
    win = int(DUR * SR)  # RMS over the loudest sweep-length stretch, not the silence
    csum = np.concatenate([[0], np.cumsum(x * x)])
    sweep_rms = 10 * np.log10((csum[win:] - csum[:-win]).max() / win + 1e-24)
    spl = sweep_rms - DBFS_AT_94 + 94
    out = dict(name=args.name, channel=args.channel, level=args.level,
               time=time.strftime('%H:%M:%S'), peak_dbfs=round(20 * np.log10(clip), 1),
               noise_dbfs=round(noise, 1), approx_spl=round(spl, 1),
               thirds=rel3, eq_bands=eq)
    (RUNS / f'{args.name}.json').write_text(json.dumps(out, indent=1))
    print(f"{args.name}: peak {out['peak_dbfs']} dBFS, noise floor {out['noise_dbfs']} dBFS, ~{out['approx_spl']} dB SPL")
    if out['peak_dbfs'] > -1:
        print('WARNING: mic clipped, turn it down')
    if out['peak_dbfs'] - out['noise_dbfs'] < 30:
        print('WARNING: sweep barely above the room noise, turn it up')
    print('EQ bands (dB vs 500-2k average): ' + '  '.join(f'{k}:{v:+.1f}' for k, v in eq.items()))
    print('1/3 oct: ' + ' '.join(f'{k}:{v:+.0f}' for k, v in rel3.items()))


if __name__ == '__main__':
    sys.exit(main())
