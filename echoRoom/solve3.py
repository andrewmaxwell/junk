"""The walls and the mic's path, for recordings with the MacBook's speakers too (record.py's
default). solve.py hands these over.

The four speakers' positions come from the holds and the scan (mic_ticks), and each tick's four
distances place the mic, or with all four near one plane, place it up to a mirror image across
it. The frame has the Mac's speakers along x; up is z tipped by a tilt about x and a small roll.
The room is a box: floor and ceiling square to up, four walls a quarter turn apart, turned by an
unknown yaw. Found by alternating:
- which mirror image the mic is at each tick, as a smooth path that matches the distances and
  hears the box's echoes best (Viterbi over the two)
- the best box for those positions: up from floor and ceiling, then yaw and the walls
then polishing one number at a time against the full score.
"""

import json

import numpy as np

from common import RUNS
from solve import OFFSETS, PENALTY, STEP_M, Lookup, clean, pair, slide, wall_path


def sources(geo):
    """The left, right and Mac-left speakers from the distances the holds measured, in a plane."""
    D = geo['left to right']
    lm = np.mean([geo[k] for k in ('left to mac left', 'mac left to left') if k in geo])
    rm = geo['mac left to right']
    a = (lm**2 - rm**2 + D**2) / (2 * D)
    b = np.sqrt(max(lm**2 - a**2, 1e-6))
    return np.array([[0, 0, 0], [D, 0, 0], [a, b, 0]], float)


def distances(d):
    """Every usable scan tick: when, which speaker, its column, and the mic's distance to every
    speaker then (the others interpolated from their own ticks)."""
    from scipy.interpolate import CubicSpline

    good = []
    for sp in d['speakers']:
        t, dd = np.array(sp['times']), np.array(sp['direct'])
        ok = ~np.array(sp['noisy']) & (np.array(sp['phase']) == 'scan')
        ok[np.flatnonzero(ok)[~clean(dd[ok])]] = False
        good.append((t[ok], dd[ok], np.flatnonzero(ok)))
    splines = [CubicSpline(t, dd) for t, dd, _ in good]
    lo, hi = max(g[0][0] for g in good), min(g[0][-1] for g in good)
    rows = []
    for ch, (ts, ds, cols) in enumerate(good):
        for ti, di, col in zip(ts, ds, cols):
            if lo <= ti <= hi:
                rows.append((ti, ch, col, [di if k == ch else float(sp(ti)) for k, sp in enumerate(splines)]))
    rows.sort(key=lambda r: r[0])
    return (np.array([r[0] for r in rows]), np.array([r[1] for r in rows]), np.array([r[2] for r in rows]),
            np.array([r[3] for r in rows]))


def trio(D, src):
    """Mic positions from the first three distances: the two mirror images across their plane."""
    L, a, b = src[1, 0], src[2, 0], src[2, 1]
    x = (D[:, 0] ** 2 - D[:, 1] ** 2 + L**2) / (2 * L)
    y = (D[:, 0] ** 2 - D[:, 2] ** 2 + a**2 + b**2 - 2 * a * x) / (2 * b)
    z2 = D[:, 0] ** 2 - x**2 - y**2
    P = np.stack([x, y, np.sqrt(np.maximum(z2, 0))], 1)
    return np.stack([P, P * [1, 1, -1]], 1), z2 > -0.1**2  # the three distances must meet


def locate(P, S, D, steps=8):
    """Gauss-Newton from starting positions P (n, k, 3) to the points whose distances to the
    sources S best match D (n, sources). Returns the points and their summed squared misfit."""
    for _ in range(steps):
        diff = P[:, :, None, :] - S  # (n, k, s, 3)
        dist = np.linalg.norm(diff, axis=-1) + 1e-9
        res = dist - D[:, None, :]
        J = diff / dist[..., None]
        A = np.einsum('nksi,nksj->nkij', J, J) + 1e-4 * np.eye(3)
        g = np.einsum('nksi,nks->nki', J, res)
        P = P - np.linalg.solve(A, g[..., None])[..., 0]
    res = np.linalg.norm(P[:, :, None, :] - S, axis=-1) - D[:, None, :]
    return P, (res**2).sum(-1)


def place(P, D):
    """Where a speaker is (and how much its distances read long), from mic positions and the
    distances to it."""
    from scipy.optimize import least_squares

    f = lambda v: np.linalg.norm(P - v[:3], axis=1) + v[3] - D  # noqa: E731
    v0 = np.append(P[np.argmin(D)], 0.0)
    return least_squares(f, v0, loss='soft_l1', f_scale=0.05).x


REFINE = 6  # rounds of refining the speakers' positions against the scan
SIDE_W = 20  # weight of the distances' say on the mirror side, against the echoes
SIGMA = 0.03  # m, typical distance error


def mic_ticks(d):
    """Every usable scan tick with its candidate mic positions, and the speakers' positions.

    The holds give the left, right and Mac-left speakers' spacings, which place them in a plane
    and each tick's mic at two mirror images across it. The Mac's right speaker, off that plane
    by however much, tells the images apart. Its position comes from the scan itself, and then
    all four speakers are refined against all the ticks, alternating with the mic positions.
    Each speaker also gets a constant distance offset, which soaks up a hold that wasn't quite
    on the speaker's acoustic center. Last, everything turns into a frame with the Mac's speaker
    line (which sits level on the desk) along x; up is then only a tilt about x from z."""
    t, s, col, D = distances(d)
    src = sources(d['geometry'])
    cand, ok = trio(D[:, :3], src)
    t, s, col, D, cand = t[ok], s[ok], col[ok], D[ok], cand[ok]
    n_src = D.shape[1]
    S, bias = np.vstack([src, np.zeros((n_src - 3, 3))]), np.zeros(n_src)
    if n_src > 3:  # a first guess for the Mac's right speaker: whichever mirror image fits it
        from scipy.optimize import least_squares

        r = lambda m: np.min(np.abs(np.linalg.norm(cand - m, axis=2) - D[:, 3:4]), 1)  # noqa: E731
        S[3] = least_squares(r, S[2] + [0.25, 0, 0.05], loss='soft_l1', f_scale=0.05).x
        P = cand
        for _ in range(REFINE):
            P, ss = locate(cand, S, D - bias)
            best = P[np.arange(len(P)), np.argmin(ss, 1)]
            good = np.min(ss, 1) < (3 * SIGMA) ** 2 * n_src
            for j in range(1, n_src):  # the left speaker stays put: it's the origin
                v = place(best[good], D[good, j])
                S[j], bias[j] = v[:3], (v[3] if j >= 2 else 0.0)  # the Logitechs share the clock's zero
        cand = P
    P, ss = locate(cand, S, D - bias)
    # the level frame: x along the Mac's speakers, z square to x and to the left speaker
    e1 = S[3] - S[2] if n_src > 3 else S[1] - S[0]
    e1 /= np.linalg.norm(e1)
    e3 = np.cross(e1, S[0] - S[2]) if n_src > 3 else np.array([0, 0, 1.0])
    e3 /= np.linalg.norm(e3)
    R = np.stack([e1, np.cross(e3, e1), e3], 1)
    P, S = (P - S[0]) @ R, (S - S[0]) @ R
    # how sure the distances are about the side: misfit difference, capped against misreads
    hint = -SIDE_W * np.minimum(0.5 * ss / SIGMA**2, 8)
    unsure = (np.abs(ss[:, 0] - ss[:, 1]) < 4 * SIGMA**2) & (np.linalg.norm(P[:, 0] - P[:, 1], axis=1) > 0.1)
    print(f'speakers at {np.round(S, 2).tolist()} m, offsets {np.round(bias * 100, 1).tolist()} cm')
    print(f'up or down unsure on {np.mean(unsure) * 100:.0f}% of ticks; '
          f'distance misfit median {np.sqrt(np.median(ss.min(1)) / n_src) * 100:.1f} cm')
    return dict(t=t, s=s, col=col, direct=D[np.arange(len(D)), s], cand=P, S=S[s], src=S, hint=hint)


def frame(tilt, roll=0.0):
    """Up (z tipped by tilt about x, and a little roll about y), and two level directions."""
    up = np.array([np.sin(roll), -np.cos(roll) * np.sin(tilt), np.cos(roll) * np.cos(tilt)])
    e1 = np.array([1.0, 0, 0]) - up[0] * up
    e1 /= np.linalg.norm(e1)
    return up, e1, np.cross(up, e1)


def box_walls(box):
    up, e1, e2 = frame(box['tilt'], box['roll'])
    out = [('floor', -up, box['floor']), ('ceiling', up, box['ceiling'])]
    for k in range(4):
        a = box['yaw'] + k * np.pi / 2
        out.append((f'wall {k + 1}', np.cos(a) * e1 + np.sin(a) * e2, box['walls'][k]))
    return out


def upright(box, src):
    """Floor and ceiling look alike to echoes, so the box may have come out upside down. Turn it
    so the Logitech farthest from the Mac's height is above it: one is up high."""
    up, _, _ = frame(box['tilt'], box['roll'])
    h = (src[:2] - src[2]) @ up
    if h[np.argmax(np.abs(h))] >= 0:
        return box
    w = box['walls']  # the same walls, seen from the other side: the yaw turns the other way
    return dict(box, tilt=box['tilt'] + np.pi, roll=-box['roll'], floor=box['ceiling'], ceiling=box['floor'],
                yaw=-box['yaw'], walls=[w[0], w[3], w[2], w[1]])


def best_sides(tk, look, walls):
    """Viterbi over the two mirror candidates per tick: the smooth path that hears the walls best."""
    P, S = tk['cand'], tk['S']
    score = np.zeros(P.shape[:2])
    inside = np.ones(P.shape[:2], bool)
    for _, n, d in walls:
        path = wall_path(P, S, n, d)
        score += look(path)
        inside &= np.isfinite(path)
    score = np.where(inside, score + tk['hint'], -1e3)
    n = len(tk['t'])
    total = score[0].copy()
    back = np.zeros((n, 2), int)
    for i in range(1, n):
        steps = max(tk['t'][i] - tk['t'][i - 1], 1e-3) / 0.25
        dist = np.linalg.norm(P[i][:, None, :] - P[i - 1][None, :, :], axis=-1)  # [to, from]
        cand = total[None, :] - PENALTY * (dist / (STEP_M * steps)) ** 2
        back[i] = np.argmax(cand, 1)
        total = cand[np.arange(2), back[i]] + score[i]
    j = int(np.argmax(total))
    side = np.empty(n, int)
    for i in range(n - 1, -1, -1):
        side[i] = j
        j = back[i, j]
    return side, float(total.max())


ROLLS = np.radians(np.arange(-9, 10, 3))  # how far up may lean the other way: the Mac's line isn't quite level


def likely_ups(src):
    """Up directions to try: square to the Mac's speakers (x), leaning up to 9 degrees, and
    within 30 degrees of leaving one Logitech at the Mac's height (on the desk) with the other
    at least half a meter off it (up high). If that doesn't pin it down (a Logitech in line with
    the Mac's speakers), every way square to x."""
    ups = [(t, r) for t in np.radians(np.arange(-90, 90, 3)) for r in ROLLS]
    level = []
    for j in (0, 1):
        v = src[j] - src[2]
        n = np.cross([1.0, 0, 0], v)
        if np.linalg.norm(n) > 0.25 * np.linalg.norm(v):  # far enough off the Mac's line to say
            n /= np.linalg.norm(n)
            if abs((src[1 - j] - src[2]) @ n) > 0.5:
                level.append(n)
    if not level:
        return ups
    near = [(t, r) for t, r in ups if max(abs(frame(t, r)[0] @ n) for n in level) > np.cos(np.radians(30))]
    return near


def best_box(tk, look, P, box, room, ups=None, yaws=None):
    """For fixed mic positions: the up direction (tilt, roll), floor and ceiling, yaw and walls.
    A box has three axes and echoes don't say which is vertical, so the few best up directions
    for a floor and ceiling each go on to the walls, and the best whole box wins. Given the
    room's floor size, only the true vertical leaves walls that far apart."""
    S = tk['S']
    if ups is None:
        ups = likely_ups(tk['src'])
    found = []
    for tilt, roll in ups:
        up, _, _ = frame(tilt, roll)
        fl, ce = slide(tk, look, S, P, -up), slide(tk, look, S, P, up)
        found.append((fl.max() + ce.max(), tilt, roll, up, float(OFFSETS[np.argmax(fl)]), float(OFFSETS[np.argmax(ce)])))
    found.sort(key=lambda f: -f[0])
    tops = []  # the best few, at least 25 degrees apart either way up
    for f in found:
        if all(abs(f[3] @ g[3]) < np.cos(np.radians(25)) for g in tops):
            tops.append(f)
        if len(tops) == 3:
            break
    best = None
    for fc, tilt, roll, _, floor, ceiling in tops:
        new = dict(box, tilt=tilt, roll=roll, floor=floor, ceiling=ceiling)
        tot, new['yaw'], new['walls'] = best_walls(tk, look, P, new, room, yaws)
        if best is None or fc + tot > best[0]:
            best = (fc + tot, new)
    return best[1]


def best_walls(tk, look, P, box, room, yaws=None):
    S = tk['S']
    _, e1, e2 = frame(box['tilt'], box['roll'])
    best = None
    for yaw in yaws if yaws is not None else np.radians(np.arange(0, 90, 3)):
        scs = []
        for k in range(4):
            a = yaw + k * np.pi / 2
            scs.append(slide(tk, look, S, P, np.cos(a) * e1 + np.sin(a) * e2))
        if room is None:
            cands = [(sum(sc.max() for sc in scs), [float(OFFSETS[np.argmax(sc)]) for sc in scs])]
        else:
            cands = []
            for w, dp in (room, room[::-1]):
                t02, w0, w2 = pair(scs[0], scs[2], w)
                t13, w1, w3 = pair(scs[1], scs[3], dp)
                cands.append((t02 + t13, [w0, w1, w2, w3]))
        for tot, ws in cands:
            if best is None or tot > best[0]:
                best = (tot, float(yaw), ws)
    return best


def chosen(tk, side):
    return tk['cand'][np.arange(len(side)), side]


def polish(tk, look, box, total, room):
    steps = (-1.2, -0.8, -0.5, -0.3, -0.15, -0.06, -0.02, 0.02, 0.06, 0.15, 0.3, 0.5, 0.8, 1.2)
    keys = ('floor', 'ceiling') + (((0, 2), (1, 3)) if room else ((0,), (1,), (2,), (3,)))
    moves = [(k, dv) for k in keys for dv in steps]
    moves += [(k, np.radians(dv)) for k in ('yaw', 'tilt', 'roll') for dv in (-8, -4, -2, -1, 1, 2, 4, 8)]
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
            _, t = best_sides(tk, look, box_walls(new))
            if t > total + 1:
                box, total, improved = new, t, True
        if not improved:
            break
    return box, total


def strength(tk, look, P, walls):
    out = []
    for _, n, d in walls:
        sc = look(wall_path(P, tk['S'], n, OFFSETS)).sum(0)
        out.append(round(float(sc[np.argmin(np.abs(OFFSETS - d))] / (np.median(sc) + 1e-9)), 2))
    return out


def run(name, d, room):
    tk = mic_ticks(d)
    src = tk['src']
    look = Lookup(d, tk)
    print(f"{len(tk['t'])} scan ticks")

    results = []
    for start in (0, 1):  # everything above the plane, or everything below
        side = np.full(len(tk['t']), start)
        box = best_box(tk, look, chosen(tk, side), dict(walls=[1.0] * 4), room)
        for _ in range(8):
            side, total = best_sides(tk, look, box_walls(box))
            near = lambda v: v + np.radians(np.arange(-6, 7, 1))  # noqa: E731
            ups = [(t, box['roll']) for t in near(box['tilt'])] + [(box['tilt'], r) for r in near(box['roll'])]
            new = best_box(tk, look, chosen(tk, side), box, room, ups=ups, yaws=near(box['yaw']))
            keys = ['floor', 'ceiling', 'tilt', 'roll', 'yaw']
            same = np.allclose([new[k] for k in keys] + new['walls'], [box[k] for k in keys] + box['walls'])
            box = new
            if same:
                break
        _, total = best_sides(tk, look, box_walls(box))
        results.append((total, box))
        print(f"  start {'below' if start else 'above'}: " + describe(box) + f' score {total:.0f}')
    best = None
    for total, box in sorted(results, key=lambda r: -r[0]):
        box, total = polish(tk, look, box, total, room)
        print('  polished: ' + describe(box) + f' score {total:.0f}')
        if best is None or total > best[0]:
            best = (total, box)
    total, box = best
    box = upright(box, src)
    walls = box_walls(box)
    side, total = best_sides(tk, look, walls)
    P = chosen(tk, side)
    st = strength(tk, look, P, walls)
    print('best: ' + describe(box))
    print('strength (x a typical offset):', dict(zip([w[0] for w in walls], st)))

    pred = {}
    for i in range(len(tk['t'])):
        paths = [wall_path(P[i : i + 1], tk['S'][i : i + 1], n, dd)[0] for _, n, dd in walls]
        pred.setdefault(int(tk['s'][i]), {})[int(tk['col'][i])] = [float(p) if np.isfinite(p) else None for p in paths]
    # for room.js: everything in a level frame, x along the speakers, z up
    up, e1, e2 = frame(box['tilt'], box['roll'])
    R = np.stack([e1, e2, up], 1)
    level = lambda v: (np.asarray(v) @ R).round(4).tolist()  # noqa: E731
    out = dict(name=name, spacing=float(np.linalg.norm(src[1])), sources=level(src),
               box=dict(box, tilt=float(box['tilt']), roll=float(box['roll'])), room=room, frame_up=level(up),
               walls=[dict(name=nm, normal=level(n), d=float(dd), strength=sv)
                      for (nm, n, dd), sv in zip(walls, st)],
               t=tk['t'].round(3).tolist(), pos=level(P), speaker=tk['s'].tolist(),
               predicted=[pred.get(ch, {}) for ch in range(len(d['speakers']))])
    meta = json.loads((RUNS / f'{name}.json').read_text())
    if 'truth' in meta:
        truth(meta['truth'], out)
    return out


def describe(box):
    return (f"floor {box['floor']:.2f} ceiling {box['ceiling']:.2f} tilt {np.degrees(box['tilt']):.0f}° roll {np.degrees(box['roll']):.0f}° "
            f"turn {np.degrees(box['yaw']):.0f}° walls {np.round(box['walls'], 2).tolist()}")


def truth(tr, out):
    """For a simulation: compare with the true room. The solve's frame is matched to the truth
    by the best fit of the speakers, mirror image allowed: distances can't tell the two apart."""
    room, spk = np.array(tr['room']), np.array(tr['speakers'])
    path = np.array(tr['path'])
    A = np.array(out['sources'])
    B = spk[: len(A)]
    a0, b0 = A.mean(0), B.mean(0)
    U, _, Vt = np.linalg.svd((A - a0).T @ (B - b0))
    true_pos = np.stack([np.interp(out['t'], path[:, 0], path[:, i]) for i in (1, 2, 3)], 1)
    fits = []
    # speakers all in one plane fit as well flipped across it, so try that too
    for R in (U @ Vt, U @ np.diag([1, 1, -1]) @ Vt):
        spk_err = np.linalg.norm((A - a0) @ R + b0 - B, axis=1)
        mic_err = np.linalg.norm((np.array(out['pos']) - a0) @ R + b0 - true_pos, axis=1)
        fits.append((round(spk_err.max(), 2), np.median(mic_err), R, spk_err))
    _, _, R, spk_err = min(fits, key=lambda f: f[:2])
    print(f'speaker positions off by {np.round(spk_err * 100, 1).tolist()} cm'
          + (' (the mirror image)' if np.linalg.det(R) < 0 else ''))
    pos = (np.array(out['pos']) - a0) @ R + b0
    L = spk[0]
    print(f'true: floor {L[2]:.2f} ceiling {room[2] - L[2]:.2f}, walls '
          f'{sorted(np.round([L[0], room[0] - L[0], L[1], room[1] - L[1]], 2).tolist())}')
    up = np.array(out['frame_up']) @ R
    b = out['box']
    print(f"solved: floor {b['floor']:.2f} ceiling {b['ceiling']:.2f}, up off by "
          f'{np.degrees(np.arccos(min(1, abs(up[2])))):.0f}°' + (' (upside down)' if up[2] < 0 else '')
          + f", walls {sorted(np.round(b['walls'], 2).tolist())}")
    err = np.linalg.norm(pos - true_pos, axis=1)
    print(f'mic position error: median {np.median(err) * 100:.1f} cm, 90th pct {np.percentile(err, 90) * 100:.1f} cm')
