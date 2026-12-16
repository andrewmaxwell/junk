"""Shared by record.py, simulate.py and analyze.py: the tick, the schedule and the cue beeps."""

import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
RUNS = HERE / 'runs'
SR = 48000
C = 343.0  # speed of sound, m/s at about 20 C
F1, F2, TICK_S = 1500.0, 14000.0, 0.010  # the tick is a 10 ms chirp from 1.5 to 14 kHz
GAP = 0.25  # seconds between ticks; the speakers take turns, so each ticks every GAP x channels
# channel names, in output order. With the EchoRoom device (aggregate.swift) there are four:
# the Logitech pair on the headphone jack, then the MacBook's own speakers.
NAMES = {2: ['left', 'right'], 4: ['left', 'right', 'mac left', 'mac right']}
LEAD, TAIL = 2.0, 1.5  # silence before the first tick (time to grab the mic) and after the last


def tick(f1=F1, f2=F2, dur=TICK_S):
    t = np.arange(int(dur * SR)) / SR
    s = np.sin(2 * np.pi * (f1 * t + (f2 - f1) / (2 * dur) * t * t))
    w = int(0.15 * len(s))
    ramp = 0.5 - 0.5 * np.cos(np.pi * np.arange(w) / w)
    s[:w] *= ramp
    s[-w:] *= ramp[::-1]
    return s


def beeps(freqs):
    """Cue beeps, far below the tick's band so they don't show up as echoes."""
    out = []
    for f in freqs:
        t = np.arange(int(0.12 * SR)) / SR
        out += [np.sin(2 * np.pi * f * t) * np.hanning(len(t)), np.zeros(int(0.06 * SR))]
    return np.concatenate(out)


CUES = {'mac': [750, 750], 'scan': [600, 900], 'end': [900, 600]}  # level: move; rising: go; falling: back


def schedule(scan_s, hold_s, channels=2, mac_hold=0.0, gap=GAP):
    """Ticks (sample, channel, phase) and cues. The mic sits on the left speaker during 'start'
    and 'end', on the MacBook's left speaker during 'mac' (which measures the Mac speakers'
    extra delay), and wanders during 'scan'. The channels tick in turn."""
    phases, t = [], LEAD
    plan = [('start', hold_s)] + ([('mac', mac_hold)] if mac_hold else []) + [('scan', scan_s), ('end', hold_s)]
    for name, dur in plan:
        phases.append(dict(name=name, start=t, end=t + dur))
        t += dur
    total = t + TAIL
    cues = [dict(time=p['start'], freqs=CUES[p['name']]) for p in phases[1:]]
    ticks, k = [], 0
    for p in phases:
        tt = p['start']
        while tt < p['end'] - 1e-9:
            if not any(-0.1 < tt - c['time'] < 0.45 for c in cues):  # keep clear of the beeps
                ticks.append([int(round(tt * SR)), k % channels, p['name']])
            tt += gap
            k += 1
    return dict(sr=SR, f1=F1, f2=F2, tick_s=TICK_S, gap=gap, channels=channels, phases=phases,
                cues=cues, ticks=ticks, samples=int(total * SR))


def playback(sched, level_db):
    """The output signal for a schedule, one column per channel."""
    out = np.zeros((sched['samples'], sched.get('channels', 2)))
    tk = tick() * 10 ** (level_db / 20)
    for s, ch, _ in sched['ticks']:
        out[s:s + len(tk), ch] += tk
    for c in sched['cues']:
        b = beeps(c['freqs']) * 10 ** ((level_db - 8) / 20)
        s = int(c['time'] * SR)
        out[s:s + len(b)] += b[:, None]
    return out


def load(name):
    from scipy.io import wavfile
    meta = json.loads((RUNS / f'{name}.json').read_text())
    sr, x = wavfile.read(RUNS / f'{name}.wav')
    assert sr == meta['sr']
    if x.dtype == np.int16:
        x = x / 32768
    return meta, x.astype(np.float64)
