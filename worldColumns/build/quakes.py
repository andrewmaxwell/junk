"""Makes the earthquake map:

    .venv/bin/python quakes.py

Every earthquake of magnitude 4.5 or more from 1976 to 2025 in the US
Geological Survey's ComCat catalog (public domain), downloaded a year at a
time into cache/sources/quakes/ and counted on the open-window map's grid
(3600 cells across, about 10 km, about as well as most are located).

Becomes ../data/quakes.png: the count, high byte in R and low byte in G (0 on
land without any, 65535 at sea without any), and in B the median depth in
units of 3 km; and an entry in ../data/layers.json.
"""

import csv
import json
import os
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


def quakes():
    """[lat, lon, depth in km, magnitude] of each."""
    os.makedirs(FOLDER, exist_ok=True)
    out = []
    for year in range(FIRST, LAST + 1):
        path = os.path.join(FOLDER, f'{year}.csv')
        if not os.path.exists(path):
            urllib.request.urlretrieve(URL.format(year, year + 1, MAGNITUDE), path)
        with open(path, encoding='utf-8') as f:
            for r in csv.DictReader(f):
                out.append([float(r[k] or 0) for k in ('latitude', 'longitude', 'depth', 'mag')])
    return np.array(out)


def land(grid):
    """Where at least half of the elevation map's four cells are land."""
    rgb = np.asarray(Image.open(os.path.join(DATA_DIR, 'elevation.png')).convert('RGB')).astype(int)
    fine = (rgb[..., 0] << 8 | rgb[..., 1]) != NO_DATA
    fine = fine[:grid.height * 2, :grid.width * 2]
    return fine.reshape(grid.height, 2, grid.width, 2).sum((1, 3)) >= 2


def main():
    grid = Grid(WIDTH)
    q = quakes()
    # `cells` takes a grid of latitudes and longitudes, so one row per quake.
    cell = np.array([grid.cells(np.array([lat]), np.array([lon]))[0, 0] for lat, lon in q[:, :2]])
    on_map = cell >= 0
    print(f'{len(q)} earthquakes, {np.sum(~on_map)} south of the map')
    cell, depth = cell[on_map], np.maximum(q[on_map, 2], 0)

    order = np.lexsort((depth, cell))
    cell, depth = cell[order], depth[order]
    where, first, count = np.unique(cell, return_index=True, return_counts=True)
    median = depth[first + count // 2]

    values = np.where(land(grid), 0, NO_DATA).ravel()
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
    }
    with open(info_path, 'w') as f:
        json.dump(info, f, indent=2)


if __name__ == '__main__':
    main()
