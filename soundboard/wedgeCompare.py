"""Play the Mac's audio through one wedge, switching between two EQs by ear.

usage: python3 wedgeCompare.py [--bus 2] [--send -3] [--new-trim 1] [--seconds 15] [--rounds 3]
"Old" is the bus EQ in master.scn, "new" is what's on the board now. The wedge says which is
which. --new-trim turns the new one up by that many dB, so the louder one doesn't win by being
louder. Everything goes back afterwards, with the new EQ left on.
"""

import argparse
import threading
import time

import wedge


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bus', type=int, default=2)
    ap.add_argument('--send', type=float, default=-3)
    ap.add_argument('--new-trim', type=float, default=1)
    ap.add_argument('--seconds', type=float, default=15)
    ap.add_argument('--rounds', type=int, default=3)
    a = ap.parse_args()
    b = wedge.Board()
    pre = f'/bus/{a.bus:02d}/eq/'

    def node(path):
        for _ in range(5):
            b.s.sendto(b.pad(b'/node') + b.pad(b',s') + b.pad(path[1:].encode()), wedge.BOARD)
            try:
                line = b.s.recv(4096)[12:].split(b'\0')[0].decode('latin1').strip()
            except TimeoutError:
                continue
            if line.startswith(path + ' '):
                return line
        raise RuntimeError(f'no reply from the board for {path}')

    def apply(lines, send):
        for line in lines:
            b.s.sendto(b.pad(b'/') + b.pad(b',s') + b.pad(line.encode()), wedge.BOARD)
        for x in ('03', '04'):
            b.set(f'/auxin/{x}/mix/{a.bus:02d}/level', wedge.fader(send))

    new = [node(f'{pre}{i}') for i in range(1, 7)]
    old = [l.strip() for l in open(wedge.HERE / 'master.scn', encoding='latin1') if l.startswith(pre)]
    assert len(old) == 6
    print('old', *old, 'new', *new, sep='\n', flush=True)
    plan = wedge.isolate(a.bus, True, a.send)
    before = [(p, b.get(p)) for p, _ in plan]
    try:
        for p, v in plan:
            b.set(p, v)
        peaks, stop = {}, threading.Event()
        threading.Thread(target=wedge.watch_meters, args=(stop, a.bus, peaks), daemon=True).start()
        end = time.time() + 60
        while max(peaks.get('bluetooth_l', -120), peaks.get('bluetooth_r', -120)) < -50 and time.time() < end:
            time.sleep(0.3)
        print('music heard:', peaks, flush=True)
        if time.time() >= end:
            wedge.speak('I hear no music from the Mac. Stopping.')
            return
        for i in range(a.rounds * 2):
            name, lines, send = ('old', old, a.send) if i % 2 == 0 else ('new', new, a.send + a.new_trim)
            apply(lines, send)
            wedge.speak(name)
            peaks.clear()
            time.sleep(a.seconds)
            print(name, peaks, flush=True)
        wedge.speak('Done')
        stop.set()
    finally:
        apply(new, a.send)
        for p, v in reversed(before):
            b.set(p, v)
        print('now on the board:', *[node(f'{pre}{i}') for i in range(1, 7)], sep='\n', flush=True)


if __name__ == '__main__':
    main()
