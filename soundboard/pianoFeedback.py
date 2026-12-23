"""How much stage and speaker sound the piano mics pick up, and how far they are from feeding back.

usage: python3 pianoFeedback.py NAME [--over 6]
1. Piano mics muted: noise in four bands from the mains and subs, then each wedge. The board's meters
   show how loudly each piano mic hears it.
2. Piano mics open into the mains and subs, gates and compressors off, raised from -20 to --over dB
   around their usual faders with a noise burst at each step. Mutes them the moment anything rings.
The Aux Mix (hallway, stream) stays muted. Every setting is put back. Saves piano/NAME.json and .wav.
"""

import argparse
import json
import socket
import time

import numpy as np
from scipy.io import wavfile

import piano
import wedge
from wedge import SR, SR_OUT, Board, fader
from wedgeFeedback import HOP, STEP_S, Detector, N, loop_test, self_test

BANDS = ((40, 150), (150, 600), (600, 2500), (2500, 10000))
LOW_FRAMES = 22  # a bass tone has to outlast the burst: 22 looks is 0.94 s
spl = lambda rms: 20 * np.log10(rms + 1e-12) - wedge.DBFS_AT_94 + 94


def noise(lo, hi, seconds, rms_db):
    n = int(SR_OUT * seconds)
    f = np.fft.rfftfreq(n, 1 / SR_OUT)
    ph = np.exp(2j * np.pi * np.random.default_rng(7).random(len(f)))
    x = np.fft.irfft(np.where((f > lo) & (f < hi), 1 / np.sqrt(np.maximum(f, 1)), 0) * ph, n)
    x *= np.clip(np.minimum(np.arange(n), n - np.arange(n)) / (0.02 * SR_OUT), 0, 1)
    return (x / x.std() * 10 ** (rms_db / 20)).astype(np.float32)


class BassDetector(Detector):
    """Also catches a tone from 35 to 180 Hz that stands 12 dB above the quiet room and the other
    bass, and doesn't die away. The building's own hum is in the quiet-room reference."""
    base, low_run, low_last = None, 0, 0

    def look(self, x):
        r = super().look(x)
        p = 10 * np.log10((2 * np.abs(np.fft.rfft(x * self.w)) / self.w.sum()) ** 2 / 2 + 1e-20)[6:31]
        p += 94 - wedge.DBFS_AT_94
        if self.base is None:
            return r
        i = int(np.argmax(p - self.base))
        hot = p[i] > 52 and p[i] - self.base[i] > 12 and p[i] - np.median(p) > 12
        self.low_run = (self.low_run + 1 if self.low_run and abs(i - self.low_last) < 2 else 1) if hot else 0
        self.low_last = i
        if self.low_run >= LOW_FRAMES:
            return ('ringing', float(self.f[i + 6]), float(p[i]), float(p[i] - np.median(p)))
        return r

    def quiet(self, x):
        w = [x[i:i + N] * self.w for i in range(0, len(x) - N, HOP)]
        p = [(2 * np.abs(np.fft.rfft(v)) / self.w.sum()) ** 2 / 2 for v in w]
        self.base = 10 * np.log10(np.mean(p, 0) + 1e-20)[6:31] + 94 - wedge.DBFS_AT_94


def bass_test():
    rng, t = np.random.default_rng(0), np.arange(SR * 5) / SR
    a = lambda s: 10 ** ((s - 94 + wedge.DBFS_AT_94) / 20)
    room = np.convolve(rng.normal(0, a(62), len(t)), np.ones(200) / 200, 'same') + 1.4 * a(40) * np.sin(2 * np.pi * 120 * t)
    y = np.interp(np.arange(0, SR * .4) / SR, np.arange(int(SR_OUT * .4)) / SR_OUT, noise(40, 14000, .4, 0)) * a(72)
    hit = np.zeros(len(t))
    tail = np.convolve(y, np.exp(-np.arange(int(SR * .5)) / SR / .09) * rng.normal(0, .02, int(SR * .5)))
    hit[SR * 2:SR * 2 + len(tail)] = tail
    hit[SR * 2:SR * 2 + len(y)] += y
    ring = np.where(t > 2.2, 1.4 * a(50) * 10 ** (np.clip(t - 2.2, 0, 2) * 8 / 20) * np.sin(2 * np.pi * 88 * t), 0)
    for name, x, want in (('burst and hum', room + hit, False), ('burst, hum and an 88 Hz ring', room + hit + ring, True)):
        d, got = BassDetector(), None
        d.quiet(x[:SR])
        for i in range(SR + N, len(x), HOP):
            r = d.look(x[i - N:i])
            if r[0]:
                got = (round(i / SR - 2.2, 2), *r)
                break
        assert bool(got) == want, (name, got)
        print(f'bass test, {name}:', f'caught after {got[0]} s, {got[2]:.0f} Hz at {got[3]:.0f} dB SPL' if got else 'not tripped')


def main():
    import sounddevice as sd
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--over', type=float, default=6)
    ap.add_argument('--check', action='store_true', help='only test the detectors')
    a = ap.parse_args()
    self_test()
    loop_test()
    bass_test()
    if a.check:
        return
    assert not (piano.OUT / f'{a.name}.json').exists(), 'pick another name'
    b = Board()
    db = lambda v: v * 40 - 30 if v >= .5 else v * 80 - 50 if v >= .25 else v * 160 - 70
    usual = {c: db(b.get(f'/ch/{c}/mix/fader')) for c in ('12', '13')}
    print('usual faders', {c: round(v, 1) for c, v in usual.items()}, 'main', round(db(b.get('/main/st/mix/fader')), 1))
    plan = [('/ch/12/mix/on', 0), ('/ch/13/mix/on', 0), ('/bus/05/mix/on', 0), ('/bus/01/mix/on', 0), ('/bus/02/mix/on', 0)]
    for x in ('03', '04'):
        plan += [(f'/auxin/{x}/mix/st', 1), (f'/auxin/{x}/mix/08/on', 1), (f'/auxin/{x}/mix/05/on', 0), (f'/auxin/{x}/eq/on', 0),
                 (f'/auxin/{x}/mix/fader', fader(-3)), (f'/auxin/{x}/mix/on', 1)]
        plan += [(f'/auxin/{x}/mix/{w}/{k}', v) for w in ('01', '02') for k, v in (('level', fader(-3)), ('on', 0))]
    plan += [(f'/ch/{c}/{k}', v) for c in ('12', '13') for k, v in
             (('gate/on', 0), ('dyn/on', 0), ('mix/fader', fader(usual[c] - 20)))]
    before = [(p, b.get(p)) for p, _ in plan]
    raw = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    raw.setblocking(False)
    mute = [Board.pad(f'/ch/{c}/mix/on'.encode()) + Board.pad(b',i') + b'\0\0\0\0' for c in ('12', '13')]
    blocks, det, steps, spill, hit = [], BassDetector(), [], [], None
    meters, renew, seen, out = {}, 0, 0, [np.zeros(0, np.float32), 0]

    def poll():
        nonlocal renew, seen
        if time.time() > renew:
            for m in (b'/meters/0', b'/meters/2'):
                raw.sendto(Board.pad(b'/meters') + Board.pad(b',s') + Board.pad(m), wedge.BOARD)
            renew = time.time() + 8
        while True:
            try:
                m = raw.recv(4096)
            except BlockingIOError:
                break
            if m.startswith((b'/meters/0\0', b'/meters/2\0')):
                v = 20 * np.log10(np.frombuffer(m[m.index(b',b') + 12:], '<f4') + 1e-6)
                keys = (('low', 11), ('high', 12), ('bt', 34)) if m.startswith(b'/meters/0') else (('main', 22),)
                for k, j in keys:
                    meters.setdefault(k, []).append(float(v[j]))
        if len(blocks) > seen and sum(map(len, blocks[-12:])) >= N:
            seen = len(blocks)
            return det.look(np.concatenate(blocks[-12:])[-N:])
        return None

    def on_out(data, n, *_):
        chunk = out[0][out[1]:out[1] + n]
        data[:len(chunk)], data[len(chunk):] = chunk[:, None] if len(chunk) else 0, 0
        out[1] += len(chunk)

    def wait(seconds):
        end = time.time() + seconds
        while time.time() < end:
            poll()
            time.sleep(0.004)

    def route(where):
        """Bluetooth to the mains and subs, or to one wedge."""
        for x in ('03', '04'):
            b.set(f'/auxin/{x}/mix/st', int(where == 'mains'))
            b.set(f'/auxin/{x}/mix/08/on', int(where == 'mains'))
            for w in ('01', '02'):
                b.set(f'/auxin/{x}/mix/{w}/on', int(where == w))
        for w in ('01', '02'):
            b.set(f'/bus/{w}/mix/on', int(where == w))

    mid = lambda k: round(float(np.median(meters.get(k, [-120]))), 1)
    try:
        for p, v in plan:
            b.set(p, v)
        wedge.speak('Starting the piano mic test. Please stay quiet, and keep your hands off the piano.')
        with sd.OutputStream(device='Esinkin BT Adapter', samplerate=SR_OUT, channels=2, dtype='float32', callback=on_out), \
                sd.InputStream(device='UMIK-1', samplerate=SR, channels=1, dtype='float32', blocksize=HOP,
                               callback=lambda d, *_: blocks.append(d[:, 0].copy())):
            wait(0.8)
            meters.clear()
            wait(1.6)
            quiet = {k: mid(k) for k in ('low', 'high', 'bt', 'main')}
            det.quiet(np.concatenate(blocks)[-int(1.5 * SR):])
            print('quiet room:', quiet)
            for where in ('mains', '01', '02'):
                route(where)
                for lo, hi in BANDS:
                    out[:] = [noise(lo, hi, 1.5, -26), 0]
                    wait(0.6)
                    meters.clear()
                    wait(0.8)
                    y = np.concatenate(blocks[-15:])
                    F, f = np.abs(np.fft.rfft(y * np.hanning(len(y)))) ** 2, np.fft.rfftfreq(len(y), 1 / SR)
                    level = spl(np.sqrt(F[(f > lo) & (f < hi)].sum() * 2 / len(y) / (np.hanning(len(y)) ** 2).sum()))
                    spill.append(dict(source=where, band=[lo, hi], room_spl=round(float(level), 1), low=mid('low'), high=mid('high'), bt=mid('bt')))
                    print(spill[-1], flush=True)
                    wait(0.35)
            route('mains')
            wait(0.5)
            for c in ('12', '13'):
                b.set(f'/ch/{c}/mix/on', 1)
            for off in [*range(-20, -4, 4), *np.arange(-4, a.over + .1, 1)]:
                for c in ('12', '13'):
                    b.set(f'/ch/{c}/mix/fader', fader(usual[c] + float(off)))
                det.run = det.low_run = 0
                out[:] = [noise(40, 14000, 0.4, -26), 0]
                meters.clear()
                start = last = time.time()
                peak = (0, 0, 0)
                while time.time() - start < STEP_S + 0.2 and not hit:
                    r = poll()
                    if r:
                        last = time.time()
                        peak = max(peak, r[1:], key=lambda p: p[2])
                        hit = r if r[0] else None
                    elif time.time() - last > 0.4:
                        hit = ('mic recording stalled', 0, 0, 0)
                    if hit:
                        for m in mute * 3:
                            raw.sendto(m, wedge.BOARD)
                    time.sleep(0.003)
                steps.append(dict(over_usual=float(off), t=round(sum(map(len, blocks)) / SR, 2), low=round(max(meters.get('low', [-120])), 1),
                                  high=round(max(meters.get('high', [-120])), 1), main_after=round(float(np.median(meters.get('main', [-120])[-6:])), 1),
                                  tone=[round(float(v), 1) for v in peak]))
                print(steps[-1], flush=True)
                if hit:
                    print(f'STOPPED at {off:+.0f} dB over usual: {hit[0]}, {hit[1]:.0f} Hz at {hit[2]:.0f} dB SPL')
                    break
            else:
                print(f'no ringing up to {a.over:+.0f} dB over usual')
            for c in ('12', '13'):
                b.set(f'/ch/{c}/mix/on', 0)
        wedge.speak('The piano mic test is finished.')
    finally:
        for m in mute * 3:
            raw.sendto(m, wedge.BOARD)
        for p, v in reversed(before):
            b.set(p, v)
        if blocks:
            wavfile.write(piano.OUT / f'{a.name}.wav', SR, np.concatenate(blocks))
            (piano.OUT / f'{a.name}.json').write_text(json.dumps(dict(
                name=a.name, time=time.strftime('%Y-%m-%d %H:%M:%S'), usual=usual, quiet=quiet, spill=spill, steps=steps, stopped=hit), indent=1))


if __name__ == '__main__':
    main()
