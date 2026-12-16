"""Find the walls and the mic's path from the echo tracks.

usage: python3 solve.py NAME
Reads runs/NAME.tracks.json and writes runs/NAME.solve.json.

The frame: the left tweeter at the origin, the right one on +x, z up (the speakers sit level).
The two direct distances put the mic on a circle around the x axis: x and the radius are known,
the angle around the axis is not. Walls are mirrors, so each wall turns a speaker into a fixed
image speaker on its far side, and each echo is the distance from the mic to one of those.

The room is a level box at any angle to the speakers: a floor and a ceiling, and four walls a
quarter turn apart, turned by one unknown angle. The mic's angle at every tick and the box are
found together, alternating: the most likely smooth path of angles for a box (the mic stays
inside it), then the best box for those angles. Floor and ceiling go first, from several
starts, then the walls join in.

A mirror image of the whole solution, top for bottom, fits the echoes equally well, so which
of floor and ceiling is which comes from outside (room.js guesses, and can swap them).
"""

import argparse
import base64
import json
import sys

import numpy as np
from scipy.ndimage import maximum_filter1d, median_filter

from common import RUNS

MIN_EXTRA = 0.3  # m: echoes closer behind the direct sound than this drown in its smear
TOL = 5  # rows (about 4 cm): how far off a predicted echo may land and still count
N_ANG = 180  # angle steps around the speaker axis (2 degrees)
STEP_M = 0.12  # typical mic movement between ticks (a quarter second at a slow walk)
PENALTY = 2.0  # score lost per (movement / STEP_M)^2, so the angle doesn't jump to chase noise


def load(name):
    d = json.loads((RUNS / f'{name}.tracks.json').read_text())
    for sp in d['speakers']:
        n = len(sp['times'])
        db = np.frombuffer(base64.b64decode(sp['image']), np.uint8).reshape(n, -1) / 255 * 60 - 60
        # echo strength: dB above the local background along the path, a little blurred so a
        # prediction a few cm off still finds it
        bg = median_filter(db, size=(1, int(0.005 * d['sr'])))
        sp['energy'] = maximum_filter1d(np.clip(db - bg - 3, 0, 40), 2 * TOL + 1, axis=1)
    return d


def clean(direct):
    """Drop direct distances far from a smooth curve through their neighbours (a misread tick,
    or a direct sound blocked so a reflection was taken for it). A plain median would also drop
    good ticks where the mic moves fast."""
    from scipy.signal import savgol_filter
    keep = np.ones(len(direct), bool)
    for _ in range(3):
        idx = np.flatnonzero(keep)
        if len(idx) < 7:
            break
        fit = savgol_filter(direct[idx], 7, 2)
        keep[idx[np.abs(direct[idx] - fit) > 0.15]] = False
    return keep


def mic_ticks(d, spacing):
    """Every usable scan tick: which speaker, its column, time, and the mic's x and radius."""
    from scipy.interpolate import CubicSpline
    sp = d['speakers']
    ok = []
    for s in (0, 1):
        t, dd = np.array(sp[s]['times']), np.array(sp[s]['direct'])
        good = ~np.array(sp[s]['noisy']) & (np.array(sp[s]['phase']) == 'scan')
        good[np.flatnonzero(good)[~clean(dd[good])]] = False
        ok.append((t[good], dd[good], np.flatnonzero(good)))
    rows = []
    for s in (0, 1):
        t, dd, cols = ok[s]
        # the other speaker's distance at the same moment: its ticks are a quarter second off,
        # and a straight line between them is several cm out when the mic moves fast
        other = CubicSpline(ok[1 - s][0], ok[1 - s][1])(t)
        dl, dr = (dd, other) if s == 0 else (other, dd)
        x = (dl**2 - dr**2 + spacing**2) / (2 * spacing)
        rho = np.sqrt(np.clip(dl**2 - x**2, 0, None))
        rows += [(ti, s, c, xi, ri, di) for ti, c, xi, ri, di in zip(t, cols, x, rho, dd)]
    rows.sort()
    a = np.array(rows)
    return dict(t=a[:, 0], s=a[:, 1].astype(int), col=a[:, 2].astype(int), x=a[:, 3], rho=a[:, 4],
                direct=a[:, 5])


class Lookup:
    """Echo energy at a predicted path length, for each tick."""

    def __init__(self, d, tk):
        self.e = [sp['energy'] for sp in d['speakers']]
        self.tk, self.d = tk, d
        self.rows = d['rows']

    def __call__(self, path, idx=None):
        """path: array with the ticks along axis 0. Returns energy, 0 where it can't count."""
        tk, d = self.tk, self.d
        sel = slice(None) if idx is None else idx
        s, col, direct = tk['s'][sel], tk['col'][sel], tk['direct'][sel]
        shape = (-1,) + (1,) * (path.ndim - 1)
        row = np.rint(d['pre'] + (np.minimum(path, 1e3) - d['hold']) / d['c'] * d['sr']).astype(int)
        valid = (path - direct.reshape(shape) > MIN_EXTRA) & (row >= 0) & (row < self.rows)
        row = np.clip(row, 0, self.rows - 1)
        out = np.zeros(path.shape)
        for k in (0, 1):
            m = s == k
            if m.any():
                out[m] = self.e[k][col[m].reshape(shape), row[m]]
        return out * valid


def speakers(tk, spacing):
    """Each tick's speaker position, (n, 3)."""
    out = np.zeros((len(tk['t']), 3))
    out[:, 0] = np.where(tk['s'] == 0, 0.0, spacing)
    return out


def positions(tk, theta):
    """Mic positions for angles theta around the axis: theta (n,) gives (n, 3), (n, k) gives (n, k, 3)."""
    th = np.asarray(theta)
    shape = (-1,) + (1,) * (th.ndim - 1)
    x, rho = tk['x'].reshape(shape), tk['rho'].reshape(shape)
    return np.stack([np.broadcast_to(x, th.shape), rho * np.cos(th), rho * np.sin(th)], -1)


def wall_path(P, S, n, d):
    """Echo path off the plane n.p = d (speakers on the side where n.p < d) for mic positions P,
    (n, 3) or (n, k, 3), and each tick's speaker S, (n, 3). d may be a row of offsets for (n, 3) P.
    Infinite where the mic is beyond the wall."""
    n = np.asarray(n, float)
    sn = S @ n  # (n,)
    pn = P @ n
    if P.ndim == 2 and np.ndim(d):  # many offsets for one set of positions: (n, k)
        img = S[:, None, :] + 2 * (d[None, :] - sn[:, None])[..., None] * n
        path = np.linalg.norm(P[:, None, :] - img, axis=-1)
        return np.where(pn[:, None] < d[None, :], path, np.inf)
    img = S + 2 * (d - sn)[:, None] * n  # (n, 3)
    shape = (-1,) + (1,) * (P.ndim - 2) + (3,)
    path = np.linalg.norm(P - img.reshape(shape), axis=-1)
    return np.where(pn < d, path, np.inf)


def box_walls(box):
    """(name, normal, offset) for a box: floor below, ceiling above, four walls turned by yaw."""
    f, c, yaw, w = box['floor'], box['ceiling'], box['yaw'], box['walls']
    out = [('floor', (0, 0, -1), f), ('ceiling', (0, 0, 1), c)]
    for k in range(4):
        if w[k] is not None:
            a = yaw + k * np.pi / 2
            out.append((f'wall {k + 1}', (np.cos(a), np.sin(a), 0), w[k]))
    return out


ANG = np.arange(N_ANG) * 2 * np.pi / N_ANG


def best_angles(tk, look, S, walls):
    """Viterbi: the path of angles that hears the walls' echoes best, moving smoothly."""
    P = positions(tk, np.broadcast_to(ANG, (len(tk['t']), N_ANG)))
    score = np.zeros(P.shape[:2])
    inside = np.ones(P.shape[:2], bool)
    for _, n, d in walls:
        path = wall_path(P, S, n, d)
        score += look(path)
        inside &= np.isfinite(path)
    score = np.where(inside, score, -1e3)  # the mic can't be outside the room
    n = len(tk['t'])
    dang = np.abs((ANG[:, None] - ANG[None, :] + np.pi) % (2 * np.pi) - np.pi)
    total = score[0].copy()
    back = np.zeros((n, N_ANG), int)
    for i in range(1, n):
        r = 0.5 * (tk['rho'][i] + tk['rho'][i - 1])
        steps = max(tk['t'][i] - tk['t'][i - 1], 1e-3) / 0.25  # ticks are 0.25 s apart
        cost = PENALTY * (r * dang / (STEP_M * steps)) ** 2
        cand = total[None, :] - cost  # [to, from]
        back[i] = np.argmax(cand, 1)
        total = cand[np.arange(N_ANG), back[i]] + score[i]
    j = int(np.argmax(total))
    path = np.empty(n, int)
    for i in range(n - 1, -1, -1):
        path[i] = j
        j = back[i, j]
    return ANG[path], float(total.max())


OFFSETS = np.arange(0.15, 6.0, 0.02)
ROOM = None  # (width, depth) in m when known: opposite walls are then that far apart


def pair(sc_a, sc_b, size):
    """Best offsets for two opposite walls a known distance apart: score and both offsets."""
    j = np.rint((size - OFFSETS - OFFSETS[0]) / (OFFSETS[1] - OFFSETS[0])).astype(int)
    ok = (j >= 0) & (j < len(OFFSETS))
    tot = np.where(ok, sc_a + sc_b[np.clip(j, 0, len(OFFSETS) - 1)], -np.inf)
    i = int(np.argmax(tot))
    return tot[i], float(OFFSETS[i]), float(size - OFFSETS[i])


def slide(tk, look, S, P, n, grid=OFFSETS):
    """Score for each offset of a wall with normal n, given mic positions P. Offsets that would
    leave more than 2% of the mic positions outside are ruled out (a few angles can be wrong)."""
    sc = look(wall_path(P, S, n, grid)).sum(0)
    sc[grid <= np.percentile(P @ np.asarray(n, float), 98)] = -1
    return sc


def best_box(tk, look, S, theta, box, walls=True, yaws=None):
    """For fixed angles, the best floor and ceiling, then the best turn and walls."""
    P = positions(tk, theta)
    box = dict(box)
    for name, n in (('floor', (0, 0, -1)), ('ceiling', (0, 0, 1))):
        sc = slide(tk, look, S, P, n)
        box[name] = float(OFFSETS[np.argmax(sc)])
    if not walls:
        return box
    best = None
    for yaw in yaws if yaws is not None else np.radians(np.arange(0, 90, 3)):
        scs = [slide(tk, look, S, P, (np.cos(yaw + k * np.pi / 2), np.sin(yaw + k * np.pi / 2), 0))
               for k in range(4)]
        if ROOM is None:
            cands = [(sum(sc.max() for sc in scs), [float(OFFSETS[np.argmax(sc)]) for sc in scs])]
        else:  # either way round
            cands = []
            for a, b in (ROOM, ROOM[::-1]):
                t02, w0, w2 = pair(scs[0], scs[2], a)
                t13, w1, w3 = pair(scs[1], scs[3], b)
                cands.append((t02 + t13, [w0, w1, w2, w3]))
        for total, ws in cands:
            if best is None or total > best[0]:
                best = (total, yaw, ws)
    box['yaw'], box['walls'] = float(best[1]), best[2]
    return box


def polish(tk, look, S, box, total):
    """Nudge one number of the box at a time and keep whatever raises the full score. The
    alternation above can settle where a wall and the mic's angles prop each other up."""
    steps = (-0.8, -0.5, -0.3, -0.15, -0.06, -0.02, 0.02, 0.06, 0.15, 0.3, 0.5, 0.8)
    # with the room size known, opposite walls move together
    keys = ('floor', 'ceiling') + (((0, 2), (1, 3)) if ROOM else ((0,), (1,), (2,), (3,)))
    moves = [(k, dv) for k in keys for dv in steps]
    moves += [('yaw', np.radians(dv)) for dv in (-8, -4, -2, -1, 1, 2, 4, 8)]
    for _ in range(4):
        improved = False
        for key, dv in moves:
            new = dict(box, walls=list(box['walls']))
            if isinstance(key, tuple):
                new['walls'][key[0]] += dv
                if len(key) == 2:
                    new['walls'][key[1]] -= dv
            else:
                new[key] += dv
            if min([new['floor'], new['ceiling']] + new['walls']) < 0.1:
                continue
            theta, t = best_angles(tk, look, S, box_walls(new))
            if t > total + 1:
                box, total, improved = new, t, True
        if not improved:
            break
    return box, total


def strength(tk, look, S, theta, walls):
    """How each wall's score compares with a typical offset: about 1 means it explains nothing."""
    P = positions(tk, theta)
    out = []
    for _, n, d in walls:
        sc = look(wall_path(P, S, n, OFFSETS)).sum(0)
        out.append(round(float(sc[np.argmin(np.abs(OFFSETS - d))] / (np.median(sc) + 1e-9)), 2))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--room', type=float, nargs=2, metavar=('W', 'D'),
                    help='the room\'s floor size, wall to wall (m, or cm if over 20), either way round')
    args = ap.parse_args()
    if args.room:
        global ROOM
        ROOM = tuple(v / 100 if v > 20 else v for v in args.room)
    d = load(args.name)
    if len(d['speakers']) > 2:  # with the Mac's speakers: three sources place the mic directly
        import solve3
        save(args.name, solve3.run(args.name, d, ROOM))
        return
    spacing = d['clock']['spacing_cm'] / 100
    tk = mic_ticks(d, spacing)
    look = Lookup(d, tk)
    print(f'{len(tk["t"])} scan ticks, speakers {spacing * 100:.1f} cm apart')

    S = speakers(tk, spacing)

    results = []
    starts = [(f, c) for f in (0.6, 1.0, 1.4, 1.8) for c in (0.6, 1.0, 1.4, 1.8) if f <= c]
    for f, c in starts:
        box = dict(floor=f, ceiling=c, yaw=0.0, walls=[None] * 4)
        for _ in range(3):  # floor and ceiling alone first
            theta, _ = best_angles(tk, look, S, box_walls(box))
            box = best_box(tk, look, S, theta, box, walls=False)
        theta, _ = best_angles(tk, look, S, box_walls(box))
        box = best_box(tk, look, S, theta, box)  # walls join, every turn tried
        for _ in range(6):
            theta, total = best_angles(tk, look, S, box_walls(box))
            yaws = box['yaw'] + np.radians(np.arange(-6, 7, 1))  # fine-tune the turn
            new = best_box(tk, look, S, theta, box, yaws=yaws)
            same = np.allclose([new['floor'], new['ceiling'], new['yaw']] + new['walls'],
                               [box['floor'], box['ceiling'], box['yaw']] + box['walls'])
            box = new
            if same:
                break
        theta, total = best_angles(tk, look, S, box_walls(box))
        results.append((total, box))
        print(f"  start floor {f} ceiling {c}: floor {box['floor']:.2f} ceiling {box['ceiling']:.2f} "
              f"turn {np.degrees(box['yaw']):.0f}° walls {np.round(box['walls'], 2).tolist()} score {total:.0f}")
    # polish the two best starts
    best = None
    for total, box in sorted(results, key=lambda r: -r[0])[:2]:
        box, total = polish(tk, look, S, box, total)
        print(f"  polished: floor {box['floor']:.2f} ceiling {box['ceiling']:.2f} turn "
              f"{np.degrees(box['yaw']):.0f}° walls {np.round(box['walls'], 2).tolist()} score {total:.0f}")
        if best is None or total > best[0]:
            best = (total, box)
    total, box = best
    theta, total = best_angles(tk, look, S, box_walls(box))
    walls = box_walls(box)
    st = strength(tk, look, S, theta, walls)
    print(f"best: floor {box['floor']:.2f} m below the tweeters, ceiling {box['ceiling']:.2f} above, "
          f"walls turned {np.degrees(box['yaw']):.0f}° from the speaker line, "
          f"{np.round(box['walls'], 2).tolist()} m away")
    print('strength (x a typical offset):', dict(zip([w[0] for w in walls], st)))

    pos = positions(tk, theta)
    # predicted echo paths per speaker column, for the track viewer
    pred = {}
    for i in range(len(tk['t'])):
        paths = [wall_path(pos[i : i + 1], S[i : i + 1], n, d)[0] for _, n, d in walls]
        pred.setdefault(int(tk['s'][i]), {})[int(tk['col'][i])] = [
            float(p) if np.isfinite(p) else None for p in paths]
    out = dict(name=args.name, spacing=spacing, box=box, room=ROOM,
               walls=[dict(name=nm, normal=list(map(float, n)), d=float(d), strength=sv)
                      for (nm, n, d), sv in zip(walls, st)],
               t=tk['t'].round(3).tolist(), pos=pos.round(4).tolist(), speaker=tk['s'].tolist(),
               predicted=[pred.get(0, {}), pred.get(1, {})])

    if 'truth' in json.loads((RUNS / f'{args.name}.json').read_text()):
        truth(args.name, out)
    save(args.name, out)


def save(name, out):
    (RUNS / f'{name}.solve.json').write_text(json.dumps(out))
    lst = RUNS / 'solved.json'  # for room.html's run list
    names = json.loads(lst.read_text()) if lst.exists() else []
    lst.write_text(json.dumps([n for n in names if n != name] + [name]))
    print(f'wrote runs/{name}.solve.json')


def truth(name, out):
    """For a simulation: line the solution up with the true room and report the errors."""
    tr = json.loads((RUNS / f'{name}.json').read_text())['truth']
    room, spk = np.array(tr['room']), np.array(tr['speakers'])
    path = np.array(tr['path'])
    # the solve frame in room coordinates: x along the speakers, z up, y the horizontal normal
    ex = (spk[1] - spk[0]) / np.linalg.norm(spk[1] - spk[0])
    ez = np.array([0, 0, 1.0])
    ey = np.cross(ez, ex)
    rel = np.stack([np.interp(out['t'], path[:, 0], path[:, i]) for i in (1, 2, 3)], 1) - spk[0]
    true_pos = rel @ np.stack([ex, ey, ez], 1)
    L = spk[0]
    yaw = np.degrees(np.arctan2(ex[1], ex[0]))
    print(f'true: floor {L[2]:.2f} ceiling {room[2] - L[2]:.2f}, walls '
          f'{sorted(np.round([L[0], room[0] - L[0], L[1], room[1] - L[1]], 2).tolist())}, '
          f'turn {(-yaw) % 90:.0f}° or {yaw % 90:.0f}° (mirror)')
    print(f"solved: floor {out['box']['floor']:.2f} ceiling {out['box']['ceiling']:.2f}, walls "
          f"{sorted(np.round(out['box']['walls'], 2).tolist())}, turn {np.degrees(out['box']['yaw']):.0f}°")
    pos = np.array(out['pos'])
    errs = [np.median(np.linalg.norm(pos * [1, sy, sz] - true_pos, axis=1)) for sy in (1, -1) for sz in (1, -1)]
    k = int(np.argmin(errs))
    err = np.linalg.norm(pos * [1, (1, 1, -1, -1)[k], (1, -1, 1, -1)[k]] - true_pos, axis=1)
    print(f'mic position error after the best mirror: median {np.median(err) * 100:.1f} cm, '
          f'90th pct {np.percentile(err, 90) * 100:.1f} cm')


if __name__ == '__main__':
    sys.exit(main())
