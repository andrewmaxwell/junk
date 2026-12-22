"""Makes the earthquake map:

    .venv/bin/python quakes.py

Every earthquake of magnitude 4.5 or more from 1976 to 2025 in the US
Geological Survey's ComCat catalog (public domain), downloaded a year at a
time into cache/sources/quakes/ and counted on the open-window map's grid
(3600 cells across, about 10 km, about as well as most are located).

Becomes ../data/quakes.png: the count, high byte in R and low byte in G (0 on
land without any, 65535 at sea without any), and in B the median depth in
units of 3 km; and an entry in ../data/layers.json, with each year's count and
largest quake.

../data/quakes-dated.bin says when they struck, for playing the years: each
quake on the map as its cell times 2, plus 1 on land, in order within its year
and less the one before it (so each year starts afresh), as 24 bits: all the
low bytes, then the middle ones, then the high. Gzipped, since GitHub Pages
wouldn't.
"""

import csv
import gzip
import json
import os
import re
import urllib.request

import numpy as np
from PIL import Image

from export import DATA_DIR
from layers import NO_DATA, SOURCES, Grid

FIRST, LAST = 1976, 2025
MAGNITUDE = 4.5  # about the smallest that's been caught nearly everywhere all along
WIDTH = 3600
DEPTH_KM = 3
FOLDER = os.path.join(SOURCES, 'quakes')
URL = ('https://earthquake.usgs.gov/fdsnws/event/1/query?format=csv&starttime={}-01-01&endtime={}-01-01'
       '&minmagnitude={}&eventtype=earthquake&orderby=time-asc')


# Where the catalog's name for a year's largest is too long or too vague.
NAMES = {1981: 'Tonga', 1987: 'Gulf of Alaska', 1993: 'Guam', 1994: 'Hokkaido, Japan', 1997: 'Tonga',
         1999: 'Taiwan', 2000: 'New Ireland, Papua New Guinea', 2003: 'Hokkaido, Japan', 2004: 'Sumatra, Indonesia',
         2005: 'Nias, Indonesia', 2007: 'Bengkulu, Indonesia', 2008: 'Sichuan, China', 2011: 'Tohoku, Japan',
         2012: 'off Sumatra, Indonesia', 2023: 'Kahramanmaraş, Türkiye', 2025: 'Kamchatka, Russia'}


def short(name):
    """'2010 Maule, Chile Earthquake' as 'Maule, Chile', and '78 km E of X' as 'X'."""
    name = re.sub(r'^(\d{4} )?(Great )?| Earthquake\b| Islands region$', '', name)
    return re.sub(r'^\d+ km [NSEW]+ of ', '', name)


def quakes():
    """[lat, lon, depth in km, magnitude, year] of each, and their places' names."""
    os.makedirs(FOLDER, exist_ok=True)
    out, names = [], []
    for year in range(FIRST, LAST + 1):
        path = os.path.join(FOLDER, f'{year}.csv')
        if not os.path.exists(path):
            urllib.request.urlretrieve(URL.format(year, year + 1, MAGNITUDE), path)
        with open(path, encoding='utf-8') as f:
            for r in csv.DictReader(f):
                out.append([float(r[k] or 0) for k in ('latitude', 'longitude', 'depth', 'mag')] + [year])
                names.append(r['place'])
    return np.array(out), names


def land(grid):
    """Where at least half of the elevation map's four cells are land."""
    rgb = np.asarray(Image.open(os.path.join(DATA_DIR, 'elevation.png')).convert('RGB')).astype(int)
    fine = (rgb[..., 0] << 8 | rgb[..., 1]) != NO_DATA
    fine = fine[:grid.height * 2, :grid.width * 2]
    return fine.reshape(grid.height, 2, grid.width, 2).sum((1, 3)) >= 2


def dated(q, names, cell, on_land):
    """Writes when each struck; returns each year's count and largest."""
    key = cell * 2 + on_land.ravel()[np.maximum(cell, 0)]
    years = range(FIRST, LAST + 1)
    deltas, counts, largest = [], [], []
    for year in years:
        here = np.flatnonzero((q[:, 4] == year) & (cell >= 0))
        deltas.append(np.diff(np.sort(key[here]), prepend=0))
        counts.append(len(here))
        top = here[np.argmax(q[here, 3])]
        largest.append({'magnitude': round(float(q[top, 3]), 1), 'place': NAMES.get(year) or short(names[top]),
                        'at': [round(float(v), 2) for v in q[top, :2]]})
        print(year, len(here), largest[-1]['magnitude'], largest[-1]['place'])
    d = np.concatenate(deltas)
    planes = np.concatenate([d & 255, d >> 8 & 255, d >> 16]).astype(np.uint8)
    path = os.path.join(DATA_DIR, 'quakes-dated.bin')
    with open(path, 'wb') as f:
        f.write(gzip.compress(planes.tobytes(), 9, mtime=0))
    print(f'dated: {os.path.getsize(path) / 1e3:.0f} KB')
    return counts, largest


def main():
    grid = Grid(WIDTH)
    q, names = quakes()
    # `cells` takes a grid of latitudes and longitudes, so one row per quake.
    cell = np.array([grid.cells(np.array([lat]), np.array([lon]))[0, 0] for lat, lon in q[:, :2]])
    on_map = cell >= 0
    print(f'{len(q)} earthquakes, {np.sum(~on_map)} south of the map')
    on_land = land(grid)
    counts, largest = dated(q, names, cell, on_land)
    cell, depth = cell[on_map], np.maximum(q[on_map, 2], 0)

    order = np.lexsort((depth, cell))
    cell, depth = cell[order], depth[order]
    where, first, count = np.unique(cell, return_index=True, return_counts=True)
    median = depth[first + count // 2]

    values = np.where(on_land, 0, NO_DATA).ravel()
    blue = np.zeros(values.shape, np.uint8)
    values[where] = count
    blue[where] = np.clip(np.round(median / DEPTH_KM), 0, 255)
    rgb = np.stack([values >> 8, values & 255, blue], -1).astype(np.uint8).reshape(grid.height, grid.width, 3)
    path = os.path.join(DATA_DIR, 'quakes.png')
    Image.fromarray(rgb).save(path, optimize=True)
    print(f'{len(where)} cells with any, 90th {np.percentile(count, 90):.0f}, 99th {np.percentile(count, 99):.0f}, '
          f'max {count.max()}, {os.path.getsize(path) / 1e3:.0f} KB')

    info_path = os.path.join(DATA_DIR, 'layers.json')
    info = json.load(open(info_path))
    info['layers']['quakes'] = {
        'width': grid.width, 'height': grid.height, 'unit': 'earthquakes',
        'note': f'magnitude {MAGNITUDE}+, {FIRST}-{LAST}; blue: median depth, in units of {DEPTH_KM} km',
        'max': int(count.max()), 'first': FIRST, 'last': LAST, 'magnitude': MAGNITUDE, 'tintUnit': DEPTH_KM,
        'counts': counts, 'largest': largest,
    }
    with open(info_path, 'w') as f:
        json.dump(info, f, indent=2)


if __name__ == '__main__':
    main()
