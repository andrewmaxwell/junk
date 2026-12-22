"""Checks the rain map against rain gauges:

    .venv/bin/python check_rain.py

NOAA's GHCN-Monthly precipitation v4 (cache/sources/gauges/ghcn-m_v4*.tar.gz,
public domain): each station with at least 25 good values of every calendar
month in 1981-2010, their means added up to a year, against the map's cell it
stands in. Not wholly independent: CHELSA's monthly totals are corrected with
gauge maps that use many of the same stations. What it tests is what's between
and above them, and mistakes of ours.
"""

import glob
import os
import sys
import tarfile

import numpy as np
from PIL import Image

from export import DATA_DIR
from layers import NO_DATA, SOURCES, Grid

FOLDER = os.path.join(SOURCES, 'gauges')
FIRST, LAST, ENOUGH = 1981, 2010, 25


def normals():
    """[lat, lon, elevation, mm in each of 12 months], and names."""
    saved = os.path.join(FOLDER, f'normals_{FIRST}_{LAST}.npz')
    if os.path.exists(saved):
        z = np.load(saved)
        return z['rows'], z['names']
    rows, names = [], []
    with tarfile.open(glob.glob(os.path.join(FOLDER, '*.tar.gz'))[0], 'r|gz') as tar:
        for member in tar:
            if not member.isfile() or not member.name.endswith('.csv'):
                continue
            total, count = [0.0] * 12, [0] * 12
            where = None
            for line in tar.extractfile(member).read().decode('utf-8', 'replace').splitlines():
                f = line.split(',')
                if len(f) < 9 or not f[5].strip().isdigit():
                    continue
                when = f[5].strip()
                if not FIRST <= int(when[:4]) <= LAST or f[8].strip():
                    continue
                m = int(when[4:]) - 1
                total[m] += max(float(f[6]), 0) / 10
                count[m] += 1
                where = f
            if where and min(count) >= ENOUGH:
                rows.append([float(where[2]), float(where[3]), float(where[4]),
                             *(t / c for t, c in zip(total, count))])
                names.append(where[1].strip())
    rows, names = np.array(rows), np.array(names)
    np.savez_compressed(saved, rows=rows, names=names)
    return rows, names


def read(path):
    rgb = np.asarray(Image.open(path).convert('RGB')).astype(int)
    v = rgb[..., 0] << 8 | rgb[..., 1]
    return np.where(v == NO_DATA, np.nan, v)


def at(values, lat, lon):
    grid = Grid(values.shape[1])
    cell = np.array([grid.cells(np.array([a]), np.array([o]))[0, 0] for a, o in zip(lat, lon)])
    return np.where(cell >= 0, values.ravel()[np.maximum(cell, 0)], np.nan)


def score(label, got, real):
    ok = np.isfinite(got) & (real > 0)
    ratio = np.maximum(got[ok], 1) / np.maximum(real[ok], 1)
    print(f'{label:22} {ok.sum():6} gauges  median ratio {np.median(ratio):.2f}  within 10% {np.mean(abs(ratio - 1) < .1):.0%}'
          f'  25% {np.mean(abs(ratio - 1) < .25):.0%}  over double {np.mean(ratio > 2):.2%}  under half {np.mean(ratio < .5):.2%}')


def main():
    rows, names = normals()
    lat, lon, high = rows[:, :3].T
    year = rows[:, 3:].sum(1)
    for path in sys.argv[1:] or [os.path.join(DATA_DIR, 'rain.png')]:
        got = at(read(path), lat, lon)
        print(path)
        score('all', got, year)
        score('above 1,500 m', np.where(high > 1500, got, np.nan), year)
        score('tropics', np.where(abs(lat) < 23.5, got, np.nan), year)
        score('over 3 m a year', np.where(year > 3000, got, np.nan), year)
        # Each region counts the same, however many gauges it has.
        box = np.floor(lat / 10) * 100 + np.floor(lon / 10)
        ok = np.isfinite(got) & (year > 0)
        off = np.abs(np.log(np.maximum(got, 1) / np.maximum(year, 1)))
        typical = [np.median(off[ok & (box == b)]) for b in np.unique(box[ok])]
        print(f'typical error, averaging {len(typical)} 10-degree boxes: {np.expm1(np.mean(typical)):.0%}')
        for i in np.argsort(-year)[:8]:
            print(f'    {names[i][:28]:28} {lat[i]:6.2f} {lon[i]:7.2f} gauge {year[i]:6.0f}  map {got[i]:6.0f}')
    monthly = os.path.join(DATA_DIR, 'rain-01.png')
    if len(sys.argv) == 1 and os.path.exists(monthly):
        for m in range(12):
            score(f'month {m + 1}', at(read(monthly.replace('-01', f'-{m + 1:02d}')), lat, lon), rows[:, 3 + m])


if __name__ == '__main__':
    main()
