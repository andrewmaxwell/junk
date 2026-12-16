"""Tick the speakers while you wave the UMIK-1 around the room, recording the whole time.

usage: python3 record.py NAME [--scan 120] [--hold 10] [--level -12] [--speakers all|logitech|mac]

--speakers all (the default) ticks the Logitech pair and the MacBook's speakers in turn, through
the EchoRoom device that `swift aggregate.swift create` makes. The left speaker is the Logitech
on the left channel, which ticks first. One Logitech goes up high, about a meter above the desk,
and the other off the line of the laptop's speakers (see the README). Point the mic straight up the whole time, as the
90-degree calibration assumes.
1. Press Enter, then hold the mic's tip against the left speaker's grille, still, until the beeps.
2. (all) Two level beeps: hold it against the MacBook's left speaker grille (left of the
   keyboard), still, until the next beeps.
3. Rising beeps: wander slowly, high and low, near each wall. Hold the mic at arm's length and
   keep your body out from between the mic and the speakers.
4. Falling beeps: put the mic back on the left speaker the same way as at the start, and hold
   still until it ends.
Saves runs/NAME.wav (the recording) and runs/NAME.json (what was played when).
"""

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
from scipy.io import wavfile

from common import RUNS, SR, playback, schedule

DEVICES = {'all': 'EchoRoom', 'logitech': 'External Headphones', 'mac': 'MacBook Pro Speakers'}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--scan', type=float, default=120, help='seconds of wandering')
    ap.add_argument('--hold', type=float, default=10, help='seconds on the speaker at each end')
    ap.add_argument('--level', type=float, default=-12, help='tick level, dBFS')
    ap.add_argument('--speakers', default='all', choices=list(DEVICES))
    args = ap.parse_args()
    RUNS.mkdir(exist_ok=True)
    if (RUNS / f'{args.name}.wav').exists():
        sys.exit(f'runs/{args.name}.wav exists already: pick another name')
    if args.speakers == 'all':
        sched = schedule(args.scan, args.hold, channels=4, mac_hold=6, gap=0.2)
    else:
        sched = schedule(args.scan, args.hold)
    out = playback(sched, args.level).astype(np.float32)

    import sounddevice as sd
    input(f'{sched["samples"] / SR:.0f} s in all. Press Enter, then put the mic on the left speaker. ')
    # one stream for both, so playback and recording share a start time
    rec = sd.playrec(out, SR, input_mapping=[1], device=('UMIK-1', DEVICES[args.speakers]),
                     blocking=False)
    t0 = time.time()
    said = set()
    msgs = {'start': 'hold still on the left speaker', 'mac': "MAC: mic on the MacBook's left speaker, hold still",
            'scan': 'GO: wander the room', 'end': 'BACK: mic on the left speaker, hold still'}
    while time.time() - t0 < sched['samples'] / SR:
        el = time.time() - t0
        for p in sched['phases']:
            if p['start'] <= el < p['end'] and p['name'] not in said:
                said.add(p['name'])
                print(f"{el:5.1f}s  {msgs[p['name']]} ({p['end'] - p['start']:.0f} s)")
        time.sleep(0.05)
    sd.wait()
    x = rec[:, 0]
    wavfile.write(RUNS / f'{args.name}.wav', SR, x.astype(np.float32))
    sched.update(name=args.name, level=args.level, speakers=args.speakers,
                 time=time.strftime('%Y-%m-%d %H:%M:%S'))
    (RUNS / f'{args.name}.json').write_text(json.dumps(sched))
    peak = 20 * np.log10(np.abs(x).max() + 1e-12)
    print(f'saved runs/{args.name}.wav, peak {peak:.1f} dBFS' + ('  CLIPPED' if peak > -0.5 else ''))
    # check the take right away, while the mic is still in hand
    import subprocess
    sys.stdout.flush()
    subprocess.run([sys.executable, str(Path(__file__).parent / 'analyze.py'), args.name])


if __name__ == '__main__':
    sys.exit(main())
