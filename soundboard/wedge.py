"""Measure a stage wedge: sweeps over Bluetooth through one monitor bus, recorded with the UMIK-1.

usage: python3 wedge.py NAME --bus 2 [--eq on|off] [--send -30] [--level -12] [--sweeps 3]
       python3 wedge.py --analyze NAME [NAME ...]     (reanalyze saved recordings, no sound)

While it records, Bluetooth goes only to that bus with its own EQ bypassed, and the mains,
subs and the other wedge are muted. Every board setting it touches is put back afterwards.
Aim the mic at the wedge: it uses the 0 degree calibration file.
Saves the whole recording as wedges/NAME.wav (32-bit float) and the settings and results as
wedges/NAME.json. Never overwrites a recording.
"""

import argparse
import json
import socket
import struct
import subprocess
import sys
import threading
import time
import warnings
from pathlib import Path

import numpy as np
from scipy.io import wavfile

HERE = Path(__file__).parent
OUT = HERE / 'wedges'
CAL = Path.home() / 'Downloads/7209979.txt'
DBFS_AT_94 = -26.4907  # UMIK-1 sensitivity from REW for this serial
BOARD = ('10.0.0.100', 10023)
SR = 48000  # recording and analysis
SR_OUT = 44100  # the Bluetooth adapter's own rate
F1, F2, DUR = 40.0, 20000.0, 4.0
LEAD, GAP, TAIL = 1.5, 1.2, 1.5
THIRDS = [1000 * 2 ** (i / 3) for i in range(-14, 14)]


# --- board -----------------------------------------------------------------
class Board:
    def __init__(self):
        self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.s.settimeout(0.4)

    @staticmethod
    def pad(b):
        return b + b'\0' * (4 - len(b) % 4)

    def get(self, addr):
        for _ in range(5):
            self.s.sendto(self.pad(addr.encode()), BOARD)
            end = time.time() + 0.4
            while time.time() < end:
                try:
                    m = self.s.recv(4096)
                except socket.timeout:
                    break
                if m.split(b'\0')[0].decode('latin1') == addr:
                    i = (len(addr) // 4 + 1) * 4
                    return struct.unpack('>f' if m[i + 1:i + 2] == b'f' else '>i', m[i + 4:i + 8])[0]
        raise RuntimeError(f'no reply from the board for {addr}')

    def set(self, addr, v):
        tag, fmt = (b',f', '>f') if isinstance(v, float) else (b',i', '>i')
        for _ in range(5):
            self.s.sendto(self.pad(addr.encode()) + self.pad(tag) + struct.pack(fmt, v), BOARD)
            if abs(self.get(addr) - v) < 0.0035:  # send levels move in steps of 1/160
                return
        raise RuntimeError(f'the board did not accept {addr} = {v}')


def fader(db):
    """dB to the X32's 0..1 fader position."""
    if db >= -10:
        return (db + 30) / 40
    if db >= -30:
        return (db + 50) / 80
    if db >= -60:
        return (db + 70) / 160
    return (db + 90) / 480


def watch_meters(stop, bus, peaks):
    """Highest level the board's own meters show (dBFS) for Bluetooth in and the bus."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(0.2)
    renew = 0
    while not stop.is_set():
        if time.time() > renew:
            s.sendto(Board.pad(b'/meters') + Board.pad(b',s') + Board.pad(b'/meters/0'), BOARD)
            renew = time.time() + 8
        try:
            m = s.recv(4096)
        except socket.timeout:
            continue
        i = m.index(b',b') + 4
        v = np.frombuffer(m[i + 8:], '<f4')  # 32 ch, 8 aux, 8 FX returns, 16 buses, 6 matrices
        if len(v) >= 70:
            for k, j in (('bluetooth_l', 34), ('bluetooth_r', 35), ('bus', 47 + bus)):
                peaks[k] = max(peaks.get(k, -120), round(20 * float(np.log10(v[j] + 1e-6)), 1))


def mac_volume(v=None):
    if v is not None:
        subprocess.run(['osascript', '-e', f'set volume output volume {v}'], check=True)
    r = subprocess.run(['osascript', '-e', 'output volume of (get volume settings)'], capture_output=True, text=True)
    return int(r.stdout)


def isolate(bus, eq, send_db):
    """Settings for a measurement, in the order to apply them (restored in reverse)."""
    s = [(f'/bus/{b:02d}/mix/on', 0) for b in (1, 2, 8) if b != bus]
    s.append(('/main/st/mix/on', 0))
    for a in ('03', '04'):
        s += [(f'/auxin/{a}/mix/st', 0), (f'/auxin/{a}/mix/05/on', 0), (f'/auxin/{a}/mix/08/on', 0),
              (f'/auxin/{a}/eq/on', 0), (f'/auxin/{a}/mix/{bus:02d}/level', fader(send_db)),
              (f'/auxin/{a}/mix/{bus:02d}/on', 1)]
    if eq is not None:
        s.append((f'/bus/{bus:02d}/eq/on', int(eq)))
    return s + [('/auxin/03/mix/on', 1), ('/auxin/04/mix/on', 1)]


# --- sound -----------------------------------------------------------------
def sweep(sr, stretch=0.0):
    """The sweep and its inverse. stretch: how much slower than nominal it was played."""
    dur = DUR * (1 + stretch)
    t = np.arange(int(sr * dur)) / sr
    k = np.log(F2 / F1)
    s = np.sin(2 * np.pi * F1 * DUR / k * (np.exp(t * k / dur) - 1))
    a, b = int(0.05 * sr), int(0.01 * sr)
    s[:a] *= np.hanning(2 * a)[:a]
    s[-b:] *= np.hanning(2 * b)[b:]
    return s, s[::-1] * np.exp(-t * k / dur) * 2 * k / (dur * sr)


def record(level_db, sweeps):
    import sounddevice as sd
    s = sweep(SR_OUT)[0] * 10 ** (level_db / 20)
    gap = np.zeros(int(GAP * SR_OUT))
    mono = np.concatenate([np.zeros(int(LEAD * SR_OUT))] + [s, gap] * sweeps + [np.zeros(int(TAIL * SR_OUT))])
    out = np.stack([mono, mono * 0], 1).astype(np.float32)
    # Two streams in one process, each on its own device's clock. Glitches are flagged here
    # and would also show up as sweeps that don't match each other.
    blocks, flags, pos = [], [], [0]

    def on_in(data, n, t, status):
        if status:
            flags.append(f'in: {status}')
        blocks.append(data.copy())

    def on_out(data, n, t, status):
        if status:
            flags.append(f'out: {status}')
        chunk = out[pos[0]:pos[0] + n]
        data[:len(chunk)] = chunk
        data[len(chunk):] = 0
        pos[0] += n

    with sd.InputStream(device='UMIK-1', samplerate=SR, channels=1, dtype='float32', latency='high', callback=on_in):
        with sd.OutputStream(device='Esinkin BT Adapter', samplerate=SR_OUT, channels=2, dtype='float32',
                             latency='high', callback=on_out):
            time.sleep(len(out) / SR_OUT + 0.6)
    return np.concatenate(blocks)[:, 0], flags


def speak(text):
    """Say something through the wedge being measured."""
    import sounddevice as sd
    f = OUT / '_say.wav'
    subprocess.run(['say', '-o', str(f), f'--data-format=LEI16@{SR_OUT}', text], check=True)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')  # say adds a chunk scipy doesn't know
        _, y = wavfile.read(f)
    f.unlink()
    y = y / np.abs(y).max() * 0.5
    y = np.concatenate([np.zeros(SR_OUT // 2), y, np.zeros(SR_OUT // 2)]).astype(np.float32)
    sd.play(np.stack([y, y * 0], 1), SR_OUT, device='Esinkin BT Adapter', blocking=True)


# --- analysis --------------------------------------------------------------
def impulses(x, sweeps):
    """One impulse response per sweep: 100 ms before the direct sound to 600 ms after.

    The Bluetooth adapter's clock runs about 0.3% slow, which smears a plain deconvolution, so
    each sweep is matched with the stretch that makes its arrival sharpest."""
    n = 1 << int(np.ceil(np.log2(len(x) + DUR * SR * 1.1)))
    band = np.fft.rfftfreq(n, 1 / SR)
    band = (band > 1500) & (band < 16000)

    def deconvolve(X, e, hi=False):
        H = X * np.fft.rfft(sweep(SR, e)[1], n)
        return np.fft.irfft(H * band if hi else H, n)

    X = np.fft.rfft(x, n)
    coarse = np.arange(-6, 6.1, 0.5) * 1e-3
    e0 = max(coarse, key=lambda e: np.abs(deconvolve(X, e, True)).max())
    hi = np.abs(deconvolve(X, e0, True))
    step = (DUR + GAP) * (1 + e0) * SR
    env = np.maximum.reduceat(hi, np.arange(0, n, 48))
    span = len(env) - int(step * (sweeps - 1) / 48) - 2
    first = int(np.argmax(sum(env[int(k * step / 48):][:span] for k in range(sweeps)))) * 48
    irs, peaks, stretch = [], [], []
    for k in range(sweeps):
        # this sweep alone, so its stretch and any glitch in it are its own
        c = first + k * step
        a, b = max(0, int(c - (DUR + 0.3) * SR)), int(c + 0.8 * SR)
        Y = np.fft.rfft(x[a:b], n)
        e = max(e0 + np.arange(-6, 7) * 1e-4, key=lambda e: np.abs(deconvolve(Y, e, True)).max())
        ir = deconvolve(Y, e)
        p = int(np.argmax(np.abs(deconvolve(Y, e, True))))
        ir = np.roll(ir, int(0.1 * SR) - p)[:int(0.7 * SR)]
        irs.append(ir)
        peaks.append(a + p)
        stretch.append(e)
    return irs, peaks, stretch


def spectrum(ir, cycles=None):
    """Calibrated level in dB on a log grid. cycles: keep only that many cycles after the
    direct sound at each frequency (the wedge itself); None keeps 500 ms (wedge plus room)."""
    f = np.geomspace(40, 20000, 48 * 9)
    c = np.loadtxt(CAL, skiprows=1)
    t = (np.arange(len(ir)) - int(0.1 * SR)) / SR
    if cycles is None:
        w = np.clip((t + 0.02) / 0.01, 0, 1) * np.clip((0.55 - t) / 0.05, 0, 1)
        F = np.fft.rfft(ir * w, 1 << 17)
        ff = np.fft.rfftfreq(1 << 17, 1 / SR)
        p = np.interp(f, ff, np.abs(F) ** 2)
    else:
        p = np.empty(len(f))
        for i, fc in enumerate(f):
            L = max(cycles / fc, 0.0015)
            w = np.where(t < 0, np.clip(1 + t / (L / 2), 0, 1), np.clip(1 - t / L, 0, 1))
            w = np.sin(w * np.pi / 2) ** 2
            p[i] = np.abs(np.sum(ir * w * np.exp(-2j * np.pi * fc * t))) ** 2
    return f, 10 * np.log10(p + 1e-20) - np.interp(f, c[:, 0], c[:, 1])


def smooth(f, db, octaves=1 / 3):
    p = 10 ** (db / 10)
    lf = np.log2(f)
    return np.array([10 * np.log10(p[np.abs(lf - x) <= octaves / 2].mean()) for x in lf])


def analyze(name, quiet=False):
    meta = json.loads((OUT / f'{name}.json').read_text())
    sr, x = wavfile.read(OUT / f'{name}.wav')
    x = x.astype(np.float64)
    irs, peaks, stretch = impulses(x, meta['sweeps'])
    f = spectrum(irs[0])[0]
    room = [smooth(f, spectrum(i)[1]) for i in irs]
    # average levels, not waveforms: the Bluetooth clock wanders, so sweeps don't line up in phase
    direct = smooth(f, 10 * np.log10(np.mean([10 ** (spectrum(i, 8)[1] / 10) for i in irs], 0)), 1 / 6)
    spread = np.max([np.ptp(np.array(room)[:, (f > 100) & (f < 12000)], axis=0)])
    mean = 10 * np.log10(np.mean(10 ** (np.array(room) / 10), 0))
    # signal to noise per band: the same analysis on the quiet lead-in would be too short, so
    # compare the recording's spectrum during a sweep with the spectrum of the quiet lead.
    a = peaks[0] - int(DUR * SR)
    lead = x[max(0, a - int(1.2 * SR)):max(1, a - int(0.1 * SR))]
    body = x[max(0, a):peaks[0]]
    ff = lambda y: (np.fft.rfftfreq(len(y), 1 / SR), np.abs(np.fft.rfft(y)) ** 2 / len(y))
    snr = {}
    for fc in THIRDS:
        r = []
        for y in (body, lead):
            g, p = ff(y)
            r.append(p[(g > fc * 2 ** (-1 / 6)) & (g < fc * 2 ** (1 / 6))].sum() / len(y))
        # A log sweep spends 1/27 of its time in each third-octave, so its level while it is
        # there is 27 times the average. Take the room noise out first: 0 means nothing heard.
        sig = max(r[0] - r[1], 1e-3 * r[1]) * np.log2(F2 / F1) * 3
        snr[round(fc)] = round(10 * np.log10(sig / r[1]), 0)
    ref = np.mean(mean[(f > 500) & (f < 2000)])
    at = lambda y: {round(fc): round(float(np.interp(fc, f, y)) - ref, 1) for fc in THIRDS}
    rms = 10 * np.log10(np.mean(body ** 2))
    res = dict(spl=round(rms - DBFS_AT_94 + 94, 1), peak_dbfs=round(20 * np.log10(np.abs(x).max()), 1),
               ref_db=round(float(ref), 2), sweep_spread_db=round(float(spread), 2),
               spacing_error_samples=[int(b - a - (DUR + GAP) * SR) for a, b in zip(peaks, peaks[1:])],
               stretch_ppm=[round(e * 1e6) for e in stretch],
               room=at(mean), direct=at(direct), snr=snr)
    if not quiet:
        print(f"{name}: {res['spl']} dB SPL, mic peak {res['peak_dbfs']} dBFS, sweeps agree within "
              f"{res['sweep_spread_db']} dB, spacing error {res['spacing_error_samples']} samples, "
              f"stretch {res['stretch_ppm']} ppm, flags {meta.get('flags') or 'none'}, board meters {meta.get('board_meters')}")
        low = [k for k in snr if 80 <= k <= 16000 and snr[k] < 25]
        if low:
            print(f'WARNING: too quiet or not heard at {low} Hz')
        print('   Hz   room  direct  S/N')
        for k in res['room']:
            v = res['room'][k]
            print(f"{k:6d} {v:+6.1f} {res['direct'][k]:+6.1f} {snr[k]:5.0f}  " + ' ' * max(0, int(v + 24)) + '#')
    return res, f, mean, direct


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='+')
    ap.add_argument('--analyze', action='store_true')
    ap.add_argument('--bus', type=int, default=2)
    ap.add_argument('--eq', choices=['on', 'off'])
    ap.add_argument('--send', type=float, default=-30)
    ap.add_argument('--level', type=float, default=-12)
    ap.add_argument('--volume', type=int, help='Mac output volume while measuring (default: leave it alone)')
    ap.add_argument('--sweeps', type=int, default=3)
    ap.add_argument('--note', default='')
    ap.add_argument('--cues', nargs='+', help='one per NAME: say this through the wedge, wait --move seconds, then measure')
    ap.add_argument('--move', type=float, default=20)
    a = ap.parse_args()
    if a.analyze:
        for n in a.names:
            analyze(n)
        return
    OUT.mkdir(exist_ok=True)
    for n in a.names:
        if (OUT / f'{n}.wav').exists():
            sys.exit(f'wedges/{n}.wav exists already: pick another name')
    if a.cues and len(a.cues) != len(a.names):
        sys.exit('give one cue per name')
    b = Board()
    plan = isolate(a.bus, None if a.eq is None else a.eq == 'on', a.send)
    before = [(p, b.get(p)) for p, _ in plan]
    volume = mac_volume()
    try:
        if a.volume is not None:
            mac_volume(a.volume)
        for p, v in plan:
            b.set(p, v)
        for i, name in enumerate(a.names):
            note = a.note
            if a.cues:
                note = f'{a.note} {a.cues[i]}'.strip()
                speak(a.cues[i])
                time.sleep(a.move)
                speak('Quiet please')
            measure(name, a, note, volume)
        if a.cues:
            speak('All done. Thank you.')
    finally:
        for p, v in reversed(before):
            b.set(p, v)
        if a.volume is not None:
            mac_volume(volume)


def measure(name, a, note, volume):
    meters, stop = {}, threading.Event()
    threading.Thread(target=watch_meters, args=(stop, a.bus, meters)).start()
    try:
        x, flags = record(a.level, a.sweeps)
    finally:
        stop.set()
    wavfile.write(OUT / f'{name}.wav', SR, x)
    meta = dict(name=name, time=time.strftime('%Y-%m-%d %H:%M:%S'), bus=a.bus, eq=a.eq, send_db=a.send,
                level_db=a.level, mac_volume=volume if a.volume is None else a.volume, sweeps=a.sweeps,
                note=note, flags=flags, board_meters=meters, sr=SR, f1=F1, f2=F2, dur=DUR, gap=GAP,
                lead=LEAD, cal=CAL.name)
    (OUT / f'{name}.json').write_text(json.dumps(meta, indent=1))
    meta.update(analyze(name)[0])
    (OUT / f'{name}.json').write_text(json.dumps(meta, indent=1))


if __name__ == '__main__':
    main()
