"""Play a piano recording made by piano.py back through the real piano channels, out of the mains
and subs, with a voice announcing each set of settings. For tuning by ear.

usage: python3 pianoListen.py
Channels 12 and 13 take their input from the board's USB player instead of the mics, so nothing can
feed back. The wedges and the Aux Mix (hallway, stream) are muted. Everything is put back afterwards.
"""

import contextlib
import json
import socket
import struct
import threading
import time

import numpy as np

import piano
import wedge
from wedge import SR, SR_OUT, Board, fader

# Short clips on the board's USB stick, made by piano.py --clip. The board can't jump to a point in a
# long recording (fast-forward lands anywhere within a minute), but it can restart a short one.
LOUD, NORMAL = 'clip_loud', 'clip_normal'
OLD = {
    '12': ['gate ON GATE -59.0 40.0 0 502 983 0', 'dyn ON COMP RMS LIN -20.0 2.0 2 0.00 25 10.0 173 POST 0 100 OFF'],
    '13': ['gate ON GATE -60.5 40.0 33 100 804 0', 'dyn ON COMP RMS LIN -20.0 2.0 2 0.00 25 10.0 173 POST 0 100 OFF'],
}
NEW = {c: ['gate ON GATE -62.0 12.0 1 502 1468 0', 'dyn ON COMP RMS LIN -28.0 2.0 2 0.00 25 10.0 173 POST 0 100 OFF']
       for c in ('12', '13')}


def eq(hz, db, q):
    return {c: [*NEW[c], f'eq/2 PEQ {hz} {db:+.2f} {q}', 'eq/1 PEQ 143.2 +0.00 2.2', 'eq/3 PEQ 990.9 +0.00 2.4',
                'eq/4 PEQ 2k79 +0.00 2.1', 'eq ON'] for c in ('12', '13')}


VERSIONS = [
    ('Level check.', NORMAL, NEW),
    ('Loud playing. Old settings.', LOUD, OLD),
    ('Loud playing. New settings.', LOUD, NEW),
    ('Normal playing. One. No E Q.', NORMAL, NEW),
    ('Two. Less boom.', NORMAL, eq('221.0', -4, 1.2)),
    ('Three. Less bite.', NORMAL, eq('2k79', -4, 1.0)),
]
LINES = ('gate', 'dyn', 'eq', 'eq/1', 'eq/2', 'eq/3', 'eq/4')


def raw(b, addr, v):
    b.s.sendto(b.pad(addr.encode()) + b.pad(b',i') + struct.pack('>i', v), wedge.BOARD)


def text(b, addr, v):
    b.s.sendto(b.pad(addr.encode()) + b.pad(b',s') + b.pad(v.encode()), wedge.BOARD)


def node(b, path):
    for _ in range(5):
        text(b, '/node', path)
        end = time.time() + 0.4
        while time.time() < end:
            try:
                m = b.s.recv(4096)
            except socket.timeout:
                break
            i = m.find(b'/' + path.encode() + b' ')
            if m.startswith(b'node') and i > 0:
                return m[i:].split(b'\n')[0].decode()
    raise RuntimeError(f'no reply for {path}')


def play(y):
    import sounddevice as sd
    y = np.r_[np.zeros(9000), 0.7 * y, np.zeros(6000)].astype(np.float32)
    sd.play(np.stack([y, y], 1), SR_OUT, device='Esinkin BT Adapter', blocking=True)


def main():
    import sounddevice as sd
    piano.play = play
    b = Board()
    files = {c: json.loads((piano.OUT / f'{c}.json').read_text())['usb'] for c in (LOUD, NORMAL)}
    files = {c: '/' + f.lstrip('/') for c, f in files.items()}
    assert b.get('/-stat/tape/state') == 0, 'the USB player is busy'
    plan = [(f'/bus/{n}/mix/on', 0) for n in ('01', '02', '05')]
    for a in ('03', '04'):  # the voice
        plan += [(f'/auxin/{a}/mix/08/on', 0), (f'/auxin/{a}/eq/on', 0), (f'/auxin/{a}/mix/fader', fader(-16)),
                 (f'/auxin/{a}/mix/st', 1), (f'/auxin/{a}/mix/on', 1)]
    for c, src in (('12', 39), ('13', 40)):
        plan += [(f'/ch/{c}/mix/on', 0), (f'/ch/{c}/config/source', src), (f'/ch/{c}/mix/fader', fader(-20))]
    before = [(p, b.get(p)) for p, _ in plan]
    lines = [node(b, f'ch/{c}/{x}') for c in ('12', '13') for x in LINES]
    # the UMIK-1, if it's plugged in, only confirms that the room heard something
    has_mic = any('UMIK-1' in d['name'] for d in sd.query_devices())
    mic = sd.InputStream(device='UMIK-1', samplerate=SR, channels=1, dtype='float32', latency='high',
                         callback=lambda d, *_: blocks.append(d.copy())) if has_mic else contextlib.nullcontext()
    blocks, log, marks, stop, t0 = [], [], [], threading.Event(), time.time()
    try:
        for p, v in plan:
            b.set(p, v)
        threading.Thread(target=piano.watch, args=(stop, log, t0), daemon=True).start()
        with mic:
            for i, (name, clip, settings) in enumerate(VERSIONS):
                raw(b, '/-stat/tape/state', 0)
                text(b, '/-stat/tape/file', files[clip])
                for c, ls in settings.items():
                    if not any(x.startswith('eq') for x in ls):
                        ls = [*ls, 'eq OFF']
                    for x in ls:
                        text(b, '/', f'/ch/{c}/{x}')
                piano.say(name)
                for c in ('12', '13'):
                    b.set(f'/ch/{c}/mix/on', 1)
                raw(b, '/-stat/tape/state', 2)
                marks.append([name, round(time.time() - t0, 2), b.get('/-stat/tape/etime')])
                if i == 0:
                    for db in np.arange(-20, 0.1, 2.5):
                        for c in ('12', '13'):
                            b.set(f'/ch/{c}/mix/fader', float(fader(db)))
                        time.sleep(0.6)
                time.sleep(1)
                while b.get('/-stat/tape/state') == 2 and time.time() - t0 - marks[-1][1] < 14:
                    time.sleep(0.1)
                marks[-1].append(round(time.time() - t0, 2))
                for c in ('12', '13'):
                    b.set(f'/ch/{c}/mix/on', 0)
            piano.say('Done.')
    finally:
        raw(b, '/-stat/tape/state', 0)
        for x in lines:
            text(b, '/', x)
        for p, v in reversed(before):
            b.set(p, v)
        stop.set()
    x = np.concatenate(blocks)[:, 0] if blocks else None
    c = np.array([r[1:] for r in log if r[0] == 'ch'])
    for name, a, e, z in marks:
        q = c[(c[:, 0] > a + 0.5) & (c[:, 0] < z)]
        if not len(q):
            print(name, 'DID NOT PLAY')
            continue
        room = 'no mic' if x is None else f'{20 * np.log10(np.std(x[int((a + 0.5) * SR):int(z * SR)]) + 1e-9):.1f} dBFS'
        print(f'{name:30s} from {e} s, {z - a:4.1f} s | in max {q[:, 1].max():.0f}/{q[:, 4].max():.0f} '
              f'| gate lowest {q[:, 2].min():.1f}/{q[:, 5].min():.1f} | comp most {q[:, 3].min():.1f}/{q[:, 6].min():.1f} '
              f'| room {room}')
    print(json.dumps(marks))


if __name__ == '__main__':
    main()
