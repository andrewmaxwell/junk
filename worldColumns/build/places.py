"""Writes ../data/places.json, the places the page can search for and what each
map says about them:

    .venv/bin/python places.py

Every town of at least 15,000 people in GeoNames (as in cities.py), largest
first, with its value on each map, read as the page's labels read them: the
place's own cell or, by the sea, the nearest on land; on the spiky night-lights
and population maps, the highest within about 15 km. Earthquakes are instead
the number within 60 miles, straight from the catalog, since one cell's count
says little. Run after the maps are built.

{"maps": [key, ...], "countries": [name, ...], "places": [[name, country's
index, US state or "", lat, lon, value on each map (null for none), ...]]}
"""

import json
import os
import re

import numpy as np
from PIL import Image

from cities import SOURCES
from export import DATA_DIR
from layers import NO_DATA, Grid
from quakes import quakes

OUT = os.path.join(DATA_DIR, 'places.json')
MAPS = ['lights', 'windows', 'elevation', 'population', 'travel', 'rain', 'household']
PEAK = {'lights', 'population'}  # as `peak` in main.js
REACH = 3  # cells
EMPTY = {'household': 1}  # values up to this say why there's no number
MILES = 60
DISTRICT = re.compile(r'(Paris|Lyon|Marseille) \d')  # listed as towns of their own


def cells(key):
    if key == 'windows':
        red = np.asarray(Image.open(os.path.join(DATA_DIR, 'all.png')).convert('RGB'))[..., 0].astype(int)
        return np.where(red == 255, -1, red)
    rgb = np.asarray(Image.open(os.path.join(DATA_DIR, f'{key}.png')).convert('RGB')).astype(int)
    v = rgb[..., 0] << 8 | rgb[..., 1]
    return np.where(v == NO_DATA, -1, v)


def value_at(values, y, x, peak, reach):
    around = values[max(y - reach, 0):y + reach + 1, max(x - reach, 0):x + reach + 1]
    dy, dx = np.indices(around.shape)
    far = (dy - min(y, reach)) ** 2 + (dx - min(x, reach)) ** 2
    ok = around >= 0
    if peak:
        ok &= far <= reach * reach
    if not ok.any():
        return None
    return int(around[ok].max() if peak else around[ok][far[ok].argmin()])


def main():
    names = {}
    with open(os.path.join(SOURCES, 'countryInfo.txt'), encoding='utf-8') as f:
        for line in f:
            if not line.startswith('#'):
                cols = line.split('\t')
                names[cols[0]] = cols[4]
    places = []
    with open(os.path.join(SOURCES, 'cities15000.txt'), encoding='utf-8') as f:
        for line in f:
            c = line.rstrip('\n').split('\t')
            if c[7] == 'PPLX' or int(c[14] or 0) < 15000 or DISTRICT.match(c[1]):
                continue
            places.append((int(c[14]), c[1], names.get(c[8], c[8]), c[10] if c[8] == 'US' else '',
                           float(c[4]), float(c[5])))
    places.sort(key=lambda p: -p[0])
    lat, lon = np.array([p[4:6] for p in places]).T

    columns = []
    for key in MAPS:
        values = cells(key)
        grid = Grid(values.shape[1])
        reach = REACH * values.shape[1] // 3600 if key not in PEAK else REACH
        column = []
        for a, o in zip(lat, lon):
            cell = grid.cells(np.array([a]), np.array([o]))[0, 0]
            v = None if cell < 0 else value_at(values, *divmod(int(cell), grid.width), key in PEAK, reach)
            column.append(None if v is None or v <= EMPTY.get(key, -1) else v)
        columns.append(column)
        print(key, sum(v is None for v in column), 'without')

    q = np.radians(quakes()[:, :2])
    xyz = lambda a, o: np.stack([np.cos(a) * np.cos(o), np.cos(a) * np.sin(o), np.sin(a)], -1)
    shaken = xyz(q[:, 0], q[:, 1]).astype(np.float32)
    here = xyz(np.radians(lat), np.radians(lon)).astype(np.float32)
    near = np.float32(np.cos(MILES * 1.609344 / 6371))
    columns.append([int(n) for i in range(0, len(here), 500) for n in (here[i:i + 500] @ shaken.T > near).sum(1)])

    countries = sorted({p[2] for p in places})
    index = {c: i for i, c in enumerate(countries)}
    rows = [[p[1], index[p[2]], p[3], round(p[4], 2), round(p[5], 2), *(c[i] for c in columns)]
            for i, p in enumerate(places)]
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump({'maps': MAPS + ['quakes'], 'countries': countries, 'places': rows}, f,
                  ensure_ascii=False, separators=(',', ':'))
    print(len(rows), 'places,', os.path.getsize(OUT) // 1000, 'KB')


if __name__ == '__main__':
    main()
