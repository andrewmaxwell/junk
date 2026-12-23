"""Average several wedge.py measurements and fit the monitor bus's six EQ bands.

usage: python3 wedgeEq.py NAME [NAME ...]     (measurements taken with the bus EQ off)
Prints each spot, the average, how much the spots disagree, and a suggested EQ. Changes nothing.
"""

import sys

import numpy as np
from scipy.optimize import minimize

import wedge

LOW, HIGH = 90, 12000  # fit range: below it the 8-inch woofer has run out


def biquad_db(f, kind, fc, g, q):
    """Same formulas as eq.js."""
    A, w = 10 ** (g / 40), 2 * np.pi * fc / 48000
    c, al, al2 = np.cos(w), np.sin(w) / (2 * q), np.sin(w) / np.sqrt(2)
    if kind == 'PEQ':
        b, a = [1 + al * A, -2 * c, 1 - al * A], [1 + al / A, -2 * c, 1 - al / A]
    elif kind == 'LCut':
        b, a = [(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + al2, -2 * c, 1 - al2]
    z = np.exp(-2j * np.pi * f / 48000)
    return 20 * np.log10(np.abs((b[0] + b[1] * z + b[2] * z ** 2) / (a[0] + a[1] * z + a[2] * z ** 2)))


def target(f):
    """Flat, easing down 2 dB by 12 kHz so it isn't harsh."""
    return -2 * np.clip(np.log2(f / 4000) / np.log2(3), 0, None)


def load(names):
    room, direct = [], []
    for n in names:
        r, f, m, d = wedge.analyze(n, True)
        room.append(m - r['ref_db'])
        direct.append(d - r['ref_db'])
    return f, np.array(room), np.array(direct)


def fit(f, y, spread, bands):
    """y: average response. Bands that would fix something only one spot has are discouraged."""
    sel = (f > LOW) & (f < HIGH)
    w = 1 / (1 + (spread[sel] / 2) ** 2)
    ff, err = f[sel], (y - target(f))[sel]

    def unpack(p):
        return [(2 ** a, g, 2 ** q) for a, g, q in p[:-1].reshape(-1, 3)]

    def cost(p):
        eq = sum(biquad_db(ff, 'PEQ', *b) for b in unpack(p))
        oct_ = np.sort(p[:-1].reshape(-1, 3)[:, 0])
        return (np.average((err + eq - p[-1]) ** 2, weights=w) + 0.01 * sum(g * g for _, g, _ in unpack(p))
                + 10 * np.mean(np.clip(eq - 3, 0, None) ** 2)  # never more than 3 dB of boost in all
                + 5 * np.sum(np.clip(0.6 - np.diff(oct_), 0, None) ** 2))  # no two bands on one spot

    rng, best = np.random.default_rng(1), None
    lim = [(np.log2(LOW), np.log2(HIGH)), (-8, 3), (np.log2(0.7), np.log2(4))] * bands + [(-6, 6)]
    for _ in range(8):
        x0 = [rng.uniform(*b) if i % 3 != 1 else 0 for i, b in enumerate(lim)]
        r = minimize(cost, x0, bounds=lim, method='L-BFGS-B')
        if best is None or r.fun < best.fun:
            best = r
    return sorted(unpack(best.x))


def main():
    names = sys.argv[1:]
    f, room, direct = load(names)
    y = 10 * np.log10(np.mean(10 ** (room / 10), 0))
    d = 10 * np.log10(np.mean(10 ** (direct / 10), 0))
    spread = room.std(0)
    both = (y + d) / 2  # what the ear hears is between the two
    bands = fit(f, both, spread, 4)
    eq = sum(biquad_db(f, 'PEQ', *b) for b in bands)
    print('   Hz ' + ''.join(f'{n[-7:]:>8}' for n in names) + '    room  direct  spread  after EQ')
    for x in wedge.THIRDS[1:]:
        g = lambda v: float(np.interp(x, f, v))
        print(f'{x:6.0f}' + ''.join(f'{g(r):8.1f}' for r in room)
              + f'{g(y):8.1f}{g(d):8.1f}{g(spread):8.1f}{g(both + eq):10.1f}')
    for fc, g, q in bands:
        print(f'PEQ {fc:6.0f} Hz {g:+5.1f} dB  Q {q:.1f}')


if __name__ == '__main__':
    main()
