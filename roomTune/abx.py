"""Blind A/B of the new room EQ against the old one, recreated in software.

usage: python3 abx.py setup BEFORE AFTER [--trials 8]   (run names in runs/)
       python3 abx.py play N                           (plays trial N: A, pause, B)
       python3 abx.py score ANSWERS                    (e.g. ABBAABAB: the clearer one each trial)
Leave the mixer on the new EQ. The "old" clip adds back BEFORE minus AFTER, as measured.
"""

import json
import random
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

HERE = Path(__file__).parent
RUNS = HERE / 'runs'
SR = 48000
STATE = RUNS / '_abx.json'
TEXT = ('Good morning, and welcome. Please turn in your bulletins to page six. '
        'This Sunday, our fellowship lunch starts right after the service, so stick around.')


def load_speech():
    src = RUNS / '_speech_src.wav'
    if not src.exists():
        subprocess.run(['say', '-v', 'Samantha', '-o', str(src),
                        '--data-format=LEI16@48000', TEXT], check=True)
    _, x = wavfile.read(src)
    return x.astype(np.float64) / 32768


def old_version(x, before, after):
    """Apply BEFORE minus AFTER (1/3-octave, lightly smoothed) as a zero-phase EQ."""
    b, a = json.loads((RUNS / f'{before}.json').read_text()), json.loads((RUNS / f'{after}.json').read_text())
    fc = np.array([float(k) for k in b['thirds']])
    d = np.array([b['thirds'][k] - a['thirds'][k] for k in b['thirds']])
    d[fc < 100] = 0  # below 100 Hz the difference is rumble, not EQ
    d = np.convolve(np.pad(d, 1, mode='edge'), [0.25, 0.5, 0.25], 'valid')
    n = len(x)
    f = np.fft.rfftfreq(n, 1 / SR)
    gain_db = np.interp(np.log(np.maximum(f, 1)), np.log(fc), d)
    return np.fft.irfft(np.fft.rfft(x) * 10 ** (gain_db / 20), n)


def at_level(x, rms_db=-26):
    return x * 10 ** (rms_db / 20) / np.sqrt(np.mean(x * x))


def main():
    cmd = sys.argv[1]
    if cmd == 'setup':
        before, after = sys.argv[2], sys.argv[3]
        trials = int(sys.argv[5]) if len(sys.argv) > 5 and sys.argv[4] == '--trials' else 8
        x = load_speech()
        new, old = at_level(x), at_level(old_version(x, before, after))
        for name, sig in [('new', new), ('old', old)]:
            wavfile.write(RUNS / f'_abx_{name}.wav', SR, (np.stack([sig, sig], 1) * 32767).astype(np.int16))
        order = [random.choice(['new', 'old']) for _ in range(trials)]  # which one is A
        STATE.write_text(json.dumps(dict(order=order)))
        print(f'{trials} trials ready')
    elif cmd == 'play':
        i = int(sys.argv[2]) - 1
        a = json.loads(STATE.read_text())['order'][i]
        b = 'old' if a == 'new' else 'new'
        subprocess.run(['afplay', str(RUNS / f'_abx_{a}.wav')], check=True)
        subprocess.run(['sleep', '1.5'])
        subprocess.run(['afplay', str(RUNS / f'_abx_{b}.wav')], check=True)
        print(f'trial {i + 1} played')
    elif cmd == 'score':
        answers = sys.argv[2].upper()
        order = json.loads(STATE.read_text())['order']
        picks = ['new' if (c == 'A') == (o == 'new') else 'old' for c, o in zip(answers, order)]
        k, n = picks.count('new'), len(picks)
        from math import comb
        p = sum(comb(n, j) for j in range(k, n + 1)) / 2 ** n
        print(f'Picked the new EQ {k} of {n} times (chance of doing that well by guessing: {p:.0%})')
        print('A was: ' + ' '.join(order[:n]))


if __name__ == '__main__':
    sys.exit(main())
