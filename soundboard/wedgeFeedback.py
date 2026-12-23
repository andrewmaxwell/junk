"""Find how far a vocal mic can be turned up in a wedge before it rings, and at what frequency.

usage: python3 wedgeFeedback.py NAME [--ch 3] [--bus 2] [--over 10]
Plays a short burst of noise from the wedge at every step, to give the loop something to ring on.
Raises the channel's send to that bus from far below its usual level to --over dB above it (using
the bus fader once the send tops out), while the UMIK-1 listens nearby. The moment a steady tone
builds, or the room gets loud, it mutes the channel. The mains, subs and other wedge are muted and
the channel goes nowhere else; every setting is put back afterwards.
Saves wedges/NAME.wav and NAME.json.
"""

import argparse
import json
import socket
import sys
import time

import numpy as np
from scipy.io import wavfile

import wedge
from wedge import SR, Board

N, HOP = 8192, 2048  # 170 ms window, a new look every 43 ms
TONE_SPL, PROMINENCE, FRAMES = 52, 18, 4  # a tone this loud, this far above its neighbors, this long
LOUD_SPL = 82  # above 150 Hz, any sound
FIRST = 31  # ignore tones below 180 Hz: the building hums near 120, and vocal mics have a low cut
STEP_S = 1.6  # a 0.4 s burst, then listen to it die away


class Detector:
    def __init__(self):
        self.f = np.fft.rfftfreq(N, 1 / SR)
        self.w = np.hanning(N)
        self.near = [(i, np.r_[max(1, int(i / 1.26)):max(1, i - 3), i + 4:int(i * 1.26) + 5])
                     for i in range(FIRST, int(12000 * N / SR))]
        self.run, self.last = 0, 0
        self.lo = np.array([a[1][0] for a in self.near])

    def look(self, x):
        """x: the latest N samples. Returns (reason or None, loudest tone Hz, its SPL, prominence)."""
        p = (2 * np.abs(np.fft.rfft(x * self.w)) / self.w.sum()) ** 2 / 2
        spl = 10 * np.log10(p + 1e-20) - wedge.DBFS_AT_94 + 94
        total = 10 * np.log10(p[self.f > 150].sum() / 1.5 + 1e-20) - wedge.DBFS_AT_94 + 94
        best = (0, 0, 0)
        # only the strongest few bins need the neighborhood check
        top = FIRST + np.argsort(spl[FIRST:FIRST + len(self.near)])[-12:]
        for i in top:
            prom = spl[i] - np.median(spl[self.near[i - FIRST][1]])
            if prom > best[2]:
                best = (float(self.f[i]), float(spl[i]), float(prom))
        hot = best[1] > TONE_SPL and best[2] > PROMINENCE
        self.run = (self.run + 1 if self.run and abs(best[0] - self.last) < 15 else 1) if hot else 0
        self.last = best[0]
        why = 'ringing' if self.run >= FRAMES else 'too loud' if total > LOUD_SPL else None
        return why, *best


def burst(sr, seconds=0.4):
    """Pink noise, 150 Hz to 14 kHz, the same every time, RMS 1."""
    n = int(sr * seconds)
    f = np.fft.rfftfreq(n, 1 / sr)
    ph = np.exp(2j * np.pi * np.random.default_rng(7).random(len(f)))
    x = np.fft.irfft(np.where((f > 150) & (f < 14000), 1 / np.sqrt(np.maximum(f, 1)), 0) * ph, n)
    x *= np.clip(np.minimum(np.arange(n), n - np.arange(n)) / (0.01 * sr), 0, 1)
    return x / x.std()


def loop_test(recording='monL_s5_eqnew'):
    """Close a pretend loop through a wedge's measured response: a stable one must not trip the
    detector, one just past the limit must."""
    if not (wedge.OUT / f'{recording}.wav').exists():
        return print(f'loop test skipped: no {recording}.wav')
    x = wavfile.read(wedge.OUT / f'{recording}.wav')[1].astype(float)
    h = wedge.impulses(x, 3)[0][0][int(0.098 * SR):int(0.5 * SR)]
    n, delay = 1 << 16, 960
    g = 1 / np.abs(np.fft.rfft(h, n))[int(200 * n / SR):int(12000 * n / SR)].max()
    rms = lambda spl: 10 ** ((spl - 94 + wedge.DBFS_AT_94) / 20)
    src = np.zeros(SR * 3)
    b = burst(SR)
    src[SR // 2:SR // 2 + len(b)] = b
    k = rms(68) / np.convolve(b, h)[:len(b)].std()
    H = np.fft.rfft(h * k, n)
    for db, want in ((-3, False), (2, True)):
        out = np.random.default_rng(1).normal(0, rms(40), len(src) + n)
        for i in range(0, len(src), delay):
            back = out[i - delay:i] * g / k * 10 ** (db / 20) if i else np.zeros(delay)
            out[i:i + n] += np.fft.irfft(np.fft.rfft(src[i:i + delay] + back, n) * H, n)
        d, hit = Detector(), None
        for i in range(N, len(src), HOP):
            r = d.look(out[i - N:i])
            if r[0]:
                hit = (round(i / SR - 0.5, 2), *r)
                break
        assert bool(hit) == want, (db, hit)
        print(f'loop test, {db:+d} dB from the limit:', f'tripped {hit[0]} s after the burst began: {hit[1]}, {hit[2]:.0f} Hz '
              f'at {hit[3]:.0f} dB SPL' if hit else 'did not trip')


def self_test():
    rng, t = np.random.default_rng(0), np.arange(SR * 6) / SR
    noise = rng.normal(0, 10 ** ((45 - 94 + wedge.DBFS_AT_94) / 20), len(t))
    rms = lambda spl: 10 ** ((spl - 94 + wedge.DBFS_AT_94) / 20)
    # a 2.3 kHz ring growing 40 dB per second from 30 dB SPL, starting at 3 s
    ring = np.where(t > 3, np.sqrt(2) * rms(30 + 40 * np.clip(t - 3, 0, 2)) * np.sin(2 * np.pi * 2300 * t), 0)
    for name, x, want in (('noise', noise, False), ('ring', noise + ring, True)):
        d, hit = Detector(), None
        for i in range(N, len(x), HOP):
            r = d.look(x[i - N:i])
            if r[0]:
                hit = (i / SR, *r)
                break
        assert bool(hit) == want, (name, hit)
        if hit:
            assert abs(hit[2] - 2300) < 10 and hit[0] < 4.2, hit
            print(f'self-test: caught the fake ring {hit[0] - 3:.2f} s after it began, at '
                  f'{30 + 40 * (hit[0] - 3):.0f} dB SPL; ignored plain noise')
    t0 = time.time()
    for _ in range(50):
        d.look(x[:N])
    assert (time.time() - t0) / 50 < 0.015, 'detector too slow'


def main():
    import sounddevice as sd
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--ch', type=int, default=3)
    ap.add_argument('--bus', type=int, default=2)
    ap.add_argument('--over', type=float, default=10)
    a = ap.parse_args()
    self_test()
    loop_test()
    if (wedge.OUT / f'{a.name}.wav').exists():
        sys.exit(f'wedges/{a.name}.wav exists already: pick another name')
    b, ch, bus = Board(), f'/ch/{a.ch:02d}/mix', f'/bus/{a.bus:02d}/mix'
    send, busf = f'{ch}/{a.bus:02d}/level', f'{bus}/fader'
    db = lambda v: v * 40 - 30 if v >= .5 else v * 80 - 50 if v >= .25 else v * 160 - 70
    usual, usual_bus = db(b.get(send)), db(b.get(busf))
    print(f'usual send {usual:+.1f} dB, bus fader {usual_bus:+.1f} dB')
    a.over = min(a.over, 20 - usual - usual_bus)  # as far as the send and the bus fader go
    offs = [*range(-20, -4, 2), *np.arange(-4, a.over + .1, 1)]
    noise, bt_send = np.stack([burst(wedge.SR_OUT) * 10 ** (-23 / 20)] * 2, 1).astype(np.float32), -3
    noise[:, 1] = 0
    # Bluetooth to this wedge only, everything else muted, then the mic to this wedge only
    plan = wedge.isolate(a.bus, None, bt_send) + [(f'{ch}/st', 0)]
    plan += [(f'{ch}/{x:02d}/on', 0) for x in range(1, 17) if x != a.bus]
    plan += [(send, wedge.fader(usual + offs[0])), (busf, b.get(busf)), (f'{ch}/{a.bus:02d}/on', 1)]
    before = [(p, b.get(p)) for p, _ in plan]
    was_on = b.get(f'{ch}/on')
    raw = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    raw.setblocking(False)
    mute = Board.pad(f'{ch}/on'.encode()) + Board.pad(b',i') + b'\0\0\0\0'
    blocks, det, log, hit = [], Detector(), [], None
    meters, renew, seen = {}, 0, 0

    def poll():
        """Read the board's meters, look at any new sound. Returns the detector's answer."""
        nonlocal renew, seen
        if time.time() > renew:
            raw.sendto(Board.pad(b'/meters') + Board.pad(b',s') + Board.pad(b'/meters/0'), wedge.BOARD)
            renew = time.time() + 8
        while True:
            try:
                m = raw.recv(4096)
            except BlockingIOError:
                break
            if m.startswith(b'/meters/0'):
                v = np.frombuffer(m[m.index(b',b') + 12:], '<f4')
                for k, j in (('mic', a.ch - 1), ('bus', 47 + a.bus)):
                    meters[k] = max(meters.get(k, -120), 20 * float(np.log10(v[j] + 1e-6)))
        n = sum(map(len, blocks[-12:]))
        if len(blocks) > seen and n >= N:
            seen = len(blocks)
            return det.look(np.concatenate(blocks[-12:])[-N:])
        return None

    pos = [len(noise)]

    def on_out(data, n, *_):
        chunk = noise[pos[0]:pos[0] + n]
        data[:len(chunk)], data[len(chunk):] = chunk, 0
        pos[0] += len(chunk)

    try:
        b.set(f'{ch}/on', 0)
        for p, v in plan:
            b.set(p, v)
        wedge.speak('Starting the feedback test. You will hear bursts of noise. Please stay quiet.')
        with sd.OutputStream(device='Esinkin BT Adapter', samplerate=wedge.SR_OUT, channels=2, dtype='float32',
                             callback=on_out), sd.InputStream(device='UMIK-1', samplerate=SR, channels=1, dtype='float32', blocksize=HOP,
                            callback=lambda d, *_: blocks.append(d[:, 0].copy())):
            end = time.time() + 1.5
            while time.time() < end:
                poll()
                time.sleep(0.005)
            print(f"mic level on the board before unmuting: {meters.get('mic', -120):.0f} dB")
            if meters.get('mic', -120) < -94:  # on in a quiet room is about -88, off about -98
                print('NO SIGNAL from the mic: is it on? Stopping.')
                return
            b.set(f'{ch}/on', 1)
            for off in offs:
                s = min(usual + off, 10)
                b.set(send, wedge.fader(s))
                extra = usual + off - s  # the bus fader takes over, and the noise stays put
                for x in ('03', '04'):
                    b.set(f'/auxin/{x}/mix/{a.bus:02d}/level', wedge.fader(bt_send - extra))
                b.set(busf, wedge.fader(usual_bus + extra))
                pos[0] = 0
                meters.clear()
                start, heard, peak = time.time(), seen, (0, 0, 0)
                last = start
                while time.time() - start < STEP_S and not hit:
                    r = poll()
                    if r:
                        last = time.time()
                        if r[3] > peak[2]:
                            peak = r[1:]
                        if r[0]:
                            hit = r
                    elif time.time() - last > 0.4:
                        hit = ('mic recording stalled', 0, 0, 0)
                    if hit:
                        for _ in range(3):
                            raw.sendto(mute, wedge.BOARD)
                    time.sleep(0.003)
                log.append(dict(over_usual=float(off), t=round(sum(map(len, blocks)) / SR, 2), mic=round(meters.get('mic', -120), 1),
                                bus=round(meters.get('bus', -120), 1), tone_hz=round(peak[0]), tone_spl=round(peak[1], 1),
                                prominence=round(peak[2], 1)))
                e = log[-1]
                print(f"{off:+5.0f} dB: mic {e['mic']:6.1f}  bus {e['bus']:6.1f}  strongest tone {e['tone_hz']:5d} Hz "
                      f"{e['tone_spl']:5.1f} dB SPL, {e['prominence']:4.1f} above its neighbors", flush=True)
                if hit:
                    print(f'STOPPED at {off:+.0f} dB over usual: {hit[0]}, {hit[1]:.0f} Hz at {hit[2]:.0f} dB SPL')
                    break
            else:
                print(f'no ringing up to {a.over:+.0f} dB over usual')
        b.set(f'{ch}/on', 0)
        b.set(busf, wedge.fader(usual_bus))
        wedge.speak('Feedback test finished.')
    finally:
        for _ in range(3):
            raw.sendto(mute, wedge.BOARD)
        b.set(f'{ch}/on', 0)
        for p, v in reversed(before):
            b.set(p, v)
        b.set(f'{ch}/on', was_on)
        if blocks:
            wavfile.write(wedge.OUT / f'{a.name}.wav', SR, np.concatenate(blocks))
            (wedge.OUT / f'{a.name}.json').write_text(json.dumps(dict(
                name=a.name, time=time.strftime('%Y-%m-%d %H:%M:%S'), ch=a.ch, bus=a.bus, usual_send=usual,
                usual_bus=usual_bus, stopped=hit, steps=log), indent=1))


if __name__ == '__main__':
    main()
