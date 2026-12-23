"""Record the two piano mics dry, with spoken instructions, to tune their channels from.

usage: python3 piano.py NAME [--test] [--voice 0] [--steps 4]
The board records the mics' raw signal (before gate, compressor and EQ; left = Piano Low, right =
Piano High) to its USB stick. Meanwhile this logs the board's meters for both channels and records
the UMIK-1 to piano/NAME.wav. A loud voice from both wedges says what to play: two high beeps mean
stop and listen, one low beep means go. The piano channels stay
muted, and every setting is put back afterwards. --test says one sentence and plays it back.
"""

import argparse
import contextlib
import json
import socket
import subprocess
import threading
import time
import warnings

import numpy as np
from scipy.io import wavfile

import wedge
from wedge import SR, Board

OUT = wedge.HERE / 'piano'
STOP, PLAY, RECORD = 0, 2, 4
STEPS = [
    ('Hands off the piano, please. I am recording the quiet room.', 5),
    ('Softly play one white key at a time, from the lowest to the highest.', 28),
    ('Now play loud. Hit handfuls of keys, low, then middle, then high.', 15),
    ('Hold the right pedal down, play a few keys, and let them fade all the way out. Do that twice.', 24),
    ('Last one. Play anything you like, at a normal volume.', 20),
]


CLIPS = [
    ('Play loud, all over the keyboard, until the next beeps.', 13),
    ('Play normally, all over the keyboard, until the next beeps.', 13),
]


def beeps(*freqs):
    t = np.arange(int(0.18 * wedge.SR_OUT)) / wedge.SR_OUT
    return np.concatenate([np.r_[np.sin(2 * np.pi * f * t) * np.hanning(len(t)) ** 0.3, np.zeros(2600)] for f in freqs])


def play(y):
    import sounddevice as sd
    y = np.r_[np.zeros(9000), 0.7 * y, np.zeros(9000)].astype(np.float32)
    sd.play(np.stack([y, y * 0], 1), wedge.SR_OUT, device='Esinkin BT Adapter', blocking=True)


def say(text):
    """Speech, squashed so it stays loud next to a piano."""
    f = OUT / '_say.wav'
    subprocess.run(['say', '-r', '165', '-o', str(f), f'--data-format=LEI16@{wedge.SR_OUT}', text], check=True)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        y = wavfile.read(f)[1].astype(float)
    f.unlink()
    env = np.sqrt(np.convolve(y ** 2, np.ones(1500) / 1500, 'same')) + 0.03 * np.abs(y).max()
    y = np.tanh(0.45 * y / env)
    play(y / np.abs(y).max())


def get_text(b, addr):
    b.s.sendto(b.pad(addr.encode()), wedge.BOARD)
    end = time.time() + 1
    while time.time() < end:
        try:
            m = b.s.recv(4096)
        except socket.timeout:
            continue
        if m.split(b'\0')[0] == addr.encode():
            return m[(len(addr) // 4 + 1) * 4 + 4:].split(b'\0')[0].decode()
    return None


def watch(stop, log, t0):
    """Both channels' input level, gate gain and compressor gain, and the USB playback level."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(0.2)
    renew = 0
    while not stop.is_set():
        if time.time() > renew:
            for m in (b'/meters/1', b'/meters/0'):
                s.sendto(Board.pad(b'/meters') + Board.pad(b',s') + Board.pad(m), wedge.BOARD)
            renew = time.time() + 8
        try:
            m = s.recv(4096)
        except socket.timeout:
            continue
        v = 20 * np.log10(np.frombuffer(m[m.index(b',b') + 12:], '<f4') + 1e-6)
        t = round(time.time() - t0, 3)
        if m.startswith(b'/meters/1\0') and len(v) >= 96:
            log.append(['ch', t, *[round(float(v[k + i]), 1) for i in (11, 12) for k in (0, 32, 64)]])
        elif m.startswith(b'/meters/0\0') and len(v) >= 70:
            log.append(['usb', t, round(float(v[38]), 1), round(float(v[39]), 1)])


def main():
    import sounddevice as sd
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--test', action='store_true')
    ap.add_argument('--voice', type=float, default=0, help='Bluetooth send to the wedges, dB')
    ap.add_argument('--steps', type=int, nargs='+', help='only these steps, counting from 1')
    ap.add_argument('--clip', type=int, choices=(1, 2), help='a short file holding only the playing: 1 loud, 2 normal')
    a = ap.parse_args()
    OUT.mkdir(exist_ok=True)
    assert not (OUT / f'{a.name}.json').exists(), 'pick another name'
    b = Board()
    assert b.get('/-stat/usbmounted') == 1, 'no USB stick in the board'
    assert b.get('/-stat/tape/state') == STOP, 'the USB recorder is busy'
    # the voice comes from both wedges, loud; the mains and subs stay muted
    plan = [(p, v) for p, v in wedge.isolate(1, None, a.voice) if p != '/bus/02/mix/on']
    for x in ('03', '04'):
        plan += [(f'/auxin/{x}/mix/02/level', wedge.fader(a.voice)), (f'/auxin/{x}/mix/02/on', 1)]
    # direct outs of ch 12 and 13, tapped right after the preamp, with no recording gain
    for n, src in (('01', 37), ('02', 38)):
        plan += [(f'/outputs/rec/{n}/src', src), (f'/outputs/rec/{n}/pos', 0)]
    for g in ('gainL', 'gainR'):
        plan.append((f'/config/tape/{g}', 0.2))  # 0 dB; it's normally +7, which could clip loud playing
    before = [(p, b.get(p)) for p, _ in plan]
    print('recorder settings before:', before[-6:])
    has_mic = any('UMIK-1' in d['name'] for d in sd.query_devices())
    mic = sd.InputStream(device='UMIK-1', samplerate=SR, channels=1, dtype='float32', latency='high',
                         callback=lambda d, *_: blocks.append(d.copy())) if has_mic else contextlib.nullcontext()
    blocks, log, marks, stop, t0 = [], [], [], threading.Event(), time.time()
    th = threading.Thread(target=watch, args=(stop, log, t0))
    steps = [('Testing the piano recorder. One, two, three.', 1)] if a.test else [STEPS[i - 1] for i in a.steps] if a.steps else STEPS
    usb = None
    try:
        for p, v in plan:
            b.set(p, v)
        th.start()
        with mic:
            if a.clip:  # talk first, so the file starts with the playing
                steps = []
                text, seconds = CLIPS[a.clip - 1]
                play(beeps(1400, 1400))
                say(text)
                play(beeps(700))
            b.set('/-stat/tape/state', RECORD)
            marks.append(['record', round(time.time() - t0, 2)])
            time.sleep(seconds if a.clip else 1)
            for text, seconds in steps:
                play(beeps(1400, 1400))
                time.sleep(1.2)  # let the last notes stop before talking
                say(text)
                play(beeps(700))
                marks.append([text, round(time.time() - t0, 2), seconds])
                time.sleep(seconds)
            b.s.sendto(b.pad(b'/-stat/tape/state') + b.pad(b',i') + b'\0\0\0\0', wedge.BOARD)
            marks.append(['stop', round(time.time() - t0, 2)])
            if a.clip:
                play(beeps(1400, 1400))
            elif not a.test:
                play(beeps(1400, 1400))
                say('All done. Thank you.')
        time.sleep(1)
        print('recorder state after stopping:', b.get('/-stat/tape/state'))
        usb = get_text(b, '/-stat/tape/file')
        print('recorded', usb)
        if a.test:
            b.set('/-stat/tape/state', PLAY)
            marks.append(['play', round(time.time() - t0, 2)])
            time.sleep(8)
            b.s.sendto(b.pad(b'/-stat/tape/state') + b.pad(b',i') + b'\0\0\0\0', wedge.BOARD)
    finally:
        b.s.sendto(b.pad(b'/-stat/tape/state') + b.pad(b',i') + b'\0\0\0\0', wedge.BOARD)
        for p, v in reversed(before):
            b.set(p, v)
        stop.set()
        if blocks:
            wavfile.write(OUT / f'{a.name}.wav', SR, np.concatenate(blocks)[:, 0])
        (OUT / f'{a.name}.json').write_text(json.dumps(dict(
            name=a.name, usb=usb, time=time.strftime('%Y-%m-%d %H:%M:%S'), marks=marks,
            columns='ch: t, low in/gate/comp, high in/gate/comp; usb: t, L, R', log=log)))


if __name__ == '__main__':
    main()
