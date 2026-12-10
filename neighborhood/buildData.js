// Turns the raw Overture downloads in data/ into places.json, which the page loads.
// Run from the repo root after the fetch scripts: node neighborhood/buildData.js
import {readFileSync, writeFileSync} from 'fs';
import {inGeometry} from './geo.js';
import {groups} from './groups.js';

const read = (f) => JSON.parse(readFileSync(`neighborhood/data/${f}`));
const cities = read('cities.json').features;
const metro = read('overture-metro.json');

// Names that show up at this many places around the metro count as chains.
const chainCount = 5;

const norm = (n) =>
  (n || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ'’.]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9&]+/g, ' ')
    .replace(/ (inc|llc|co|corp|restaurant)$/, '')
    .trim();

const nameCounts = {};
for (const p of metro)
  nameCounts[norm(p.name)] = (nameCounts[norm(p.name)] || 0) + 1;
const brandedNames = new Set(
  metro.filter((p) => p.brandWikidata).map((p) => norm(p.name)),
);
// Longer chain names, so "Dairy Queen Grill & Chill" or "DQ - Florissant" style variants can match by prefix.
const chainPrefixes = [...brandedNames].filter(
  (n) => nameCounts[n] >= 10 && n.length >= 3,
);
// Common names that aren't one company.
const genericNames = new Set([
  'car wash',
  'hope church',
  'atm',
  'parking',
  'playground',
  'park',
  'church',
  'auto repair',
]);

const isChain = (p) => {
  const n = norm(p.name);
  if (genericNames.has(n)) return false;
  if (p.brandWikidata || brandedNames.has(n) || nameCounts[n] >= chainCount)
    return true;
  return chainPrefixes.some((c) => n.startsWith(c + ' '));
};

const metersApart = (a, b) => {
  const dy = (a.lat - b.lat) * 111320;
  const dx = (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

let places = metro
  .filter(
    (p) => p.name && p.status !== 'permanently_closed' && p.confidence >= 0.3,
  )
  .map((p) => ({
    ...p,
    cityName: cities.find((c) => inGeometry(p.lon, p.lat, c.geometry))
      ?.properties.name,
  }))
  .filter((p) => p.cityName);

// Drop duplicates: the same name within 100 m, keeping the most confident one.
places.sort((a, b) => b.confidence - a.confidence);
const kept = [];
for (const p of places) {
  const n = norm(p.name);
  if (!kept.some((k) => norm(k.name) === n && metersApart(k, p) < 100))
    kept.push(p);
}
places = kept;

// Building footprints, bucketed on a grid so each place only checks nearby ones.
const cell = 0.002;
const grid = new Map();
for (const b of read('buildings.json')) {
  const geometry = JSON.parse(b.geom);
  const ring =
    geometry.type === 'Polygon'
      ? geometry.coordinates[0]
      : geometry.coordinates[0][0];
  const xs = ring.map((c) => c[0]);
  const ys = ring.map((c) => c[1]);
  const bld = {
    id: b.id,
    geometry,
    minx: Math.min(...xs),
    maxx: Math.max(...xs),
    miny: Math.min(...ys),
    maxy: Math.max(...ys),
  };
  for (
    let x = Math.floor(bld.minx / cell);
    x <= Math.floor(bld.maxx / cell);
    x++
  )
    for (
      let y = Math.floor(bld.miny / cell);
      y <= Math.floor(bld.maxy / cell);
      y++
    ) {
      const k = `${x},${y}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(bld);
    }
}

// Meters from a point to the outline of a building (0 if inside).
const distToBuilding = (p, b) => {
  if (inGeometry(p.lon, p.lat, b.geometry)) return 0;
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 111320;
  const rings =
    b.geometry.type === 'Polygon'
      ? b.geometry.coordinates
      : b.geometry.coordinates.flat();
  let best = Infinity;
  for (const ring of rings)
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - p.lon) * kx;
      const ay = (ring[i - 1][1] - p.lat) * ky;
      const bx = (ring[i][0] - p.lon) * kx;
      const by = (ring[i][1] - p.lat) * ky;
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1e-9;
      const t = Math.max(
        0,
        Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len2),
      );
      best = Math.min(best, Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)));
    }
  return best;
};

// The building a place is in, or else the nearest one within 40 m.
const buildingFor = (p) => {
  const cx = Math.floor(p.lon / cell);
  const cy = Math.floor(p.lat / cell);
  let best = null;
  let bestD = 40;
  for (let x = cx - 1; x <= cx + 1; x++)
    for (let y = cy - 1; y <= cy + 1; y++)
      for (const b of grid.get(`${x},${y}`) || []) {
        const d = distToBuilding(p, b);
        if (d < bestD) [best, bestD] = [b, d];
      }
  return best;
};

const usedBuildings = new Map();
const out = places.map((p) => {
  const hier = p.hier || [];
  const t = [hier[0], hier[1], p.cat || ''];
  const group = groups.find((g) => g.test(t)).id;
  const b = buildingFor(p);
  if (b) {
    if (!usedBuildings.has(b.id))
      usedBuildings.set(b.id, {geometry: b.geometry, groups: {}});
    const u = usedBuildings.get(b.id);
    u.groups[group] = (u.groups[group] || 0) + 1;
  }
  return {
    name: p.name,
    group,
    kind: (hier[hier.length - 1] || p.cat || '').replace(/_/g, ' '),
    chain: isChain(p),
    conf: Math.round(p.confidence * 100) / 100,
    address: p.address,
    city: p.cityName,
    web: p.website,
    lon: Math.round(p.lon * 1e6) / 1e6,
    lat: Math.round(p.lat * 1e6) / 1e6,
  };
});

// Each building takes the group most of its places belong to.
const buildingFeatures = [...usedBuildings.values()].map((u) => ({
  type: 'Feature',
  properties: {
    group: Object.entries(u.groups).sort((a, b) => b[1] - a[1])[0][0],
  },
  geometry: u.geometry,
}));

const areaGroups = {
  park: 'park',
  golf: 'park',
  protected: 'park',
  cemetery: 'park',
  recreation: 'park',
  religious: 'worship',
  education: 'school',
};
const areas = read('landuse.json')
  .filter(
    (l) =>
      areaGroups[l.subtype] &&
      ![
        'tee',
        'green',
        'fairway',
        'bunker',
        'water_hazard',
        'pitch',
        'track',
      ].includes(l.class),
  )
  .map((l) => ({
    type: 'Feature',
    properties: {group: areaGroups[l.subtype], name: l.name},
    geometry: JSON.parse(l.geom),
  }));

writeFileSync(
  'neighborhood/places.json',
  JSON.stringify({
    cities: {type: 'FeatureCollection', features: cities},
    buildings: {type: 'FeatureCollection', features: buildingFeatures},
    areas: {type: 'FeatureCollection', features: areas},
    places: out,
  }),
);

const counts = {};
for (const p of out) counts[p.group] = (counts[p.group] || 0) + 1;
console.log(
  out.length,
  'places,',
  out.filter((p) => p.chain).length,
  'chains,',
  buildingFeatures.length,
  'buildings,',
  areas.length,
  'areas',
);
console.log(counts);
