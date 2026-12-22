"""Bakes the sea floor for the page's water: data/sea.webp.

Red is the depth, on a square-root scale from 0 to DEEPEST m (so the shallow
shelves, where color changes most, get most of the steps), and green its relief
lit from the northwest, with 128 for flat ground. Both fade to a plain deep sea
at the map's edge, since the page's sea goes on past it. From ETOPO 2022 (see
layers.py for the file), on the same Equal Earth grid as the maps, coarser.

  build/.venv/bin/python build/sea.py
"""
import os

import numpy as np
from PIL import Image

from export import inverse
from layers import HERE, Bins, Grid, bands, etopo

WIDTH = 3600
DEEPEST = 7000
PLAIN = 4300  # m, the depth past the edge
FADE = 0.035  # how far in from the edge it blends, as a share of the width


def blur(a, r):
    """About a Gaussian of deviation r: three box blurs each way, edges repeated."""
    n = max(1, round(r))
    for axis in (0, 1) * 3:
        a = np.moveaxis(a, axis, 0)
        padded = np.concatenate([np.repeat(a[:1], n + 1, 0), a, np.repeat(a[-1:], n, 0)])
        total = np.cumsum(padded, 0, dtype=np.float64)
        a = np.moveaxis((total[2 * n + 1:] - total[:-2 * n - 1]) / (2 * n + 1), 0, axis)
    return a


grid = Grid(WIDTH)
z, lat, lon = etopo()
bins = Bins(grid)
for s in bands(len(lat)):
    bins.add(lat[s], lon, z[s], np.ones(z[s].shape, bool))
seen = bins.shaped(bins.count) > 0
height = bins.shaped(np.where(bins.count > 0, bins.sum / np.maximum(bins.count, 1), -PLAIN))
depth = np.clip(-height, 0, DEEPEST)

# 1 well inside the map, 0 at its edge and beyond.
pad = int(WIDTH * FADE) * 2
xs = -grid.x_max + (np.arange(WIDTH) + 0.5) * grid.cell
ys = grid.y_max - (np.arange(grid.height) + 0.5) * grid.cell
inside = np.abs(inverse(*np.meshgrid(xs, ys))[0]) <= 180
near = blur(np.pad(inside.astype(np.float32), pad), WIDTH * FADE / 2)[pad:-pad, pad:-pad]
t = np.clip((near - 0.5) * 2.1, 0, 1)
t = t * t * (3 - 2 * t)

# Slopes in m per km, softened so the noise of ship tracks doesn't show.
km = grid.cell * 6371
soft = blur(np.where(seen, -depth, -PLAIN), 1.2)
dy, dx = np.gradient(soft, km)
relief = np.tanh((dx + dy) * 0.012)  # rising to the southeast faces the light

out = np.zeros((grid.height, WIDTH, 3), np.uint8)
out[..., 0] = np.round(np.sqrt((depth * t + PLAIN * (1 - t)) / DEEPEST) * 255)
out[..., 1] = np.round(128 + 127 * relief * t)
path = os.path.join(HERE, '..', 'data', 'sea.webp')
Image.fromarray(out).save(path, quality=88, method=6)
print(out.shape, os.path.getsize(path) // 1024, 'KB', 'slope p99', np.percentile(np.abs(dx + dy), 99))
