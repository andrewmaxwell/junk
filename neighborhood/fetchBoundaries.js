// Pulls city boundaries from Overture's divisions theme into data/cities.json.
// Run from the repo root: node neighborhood/fetchBoundaries.js
import {DuckDBInstance} from '@duckdb/node-api';
import {writeFileSync} from 'fs';

const release = '2026-11-18.0';
const cities = ['Hazelwood', 'Florissant'];

const db = await DuckDBInstance.create();
const c = await db.connect();
await c.run(
  "INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';",
);
const reader = await c.runAndReadAll(`
  SELECT names.primary AS name, subtype, region, ST_AsGeoJSON(geometry) AS geom
  FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=divisions/type=division_area/*', hive_partitioning=1)
  WHERE bbox.xmin > -90.6 AND bbox.xmax < -90.1 AND bbox.ymin > 38.6 AND bbox.ymax < 39.0
    AND names.primary IN (${cities.map((n) => `'${n}'`).join(',')})`);
const rows = reader.getRowObjectsJson();
for (const r of rows) console.log(r.name, r.subtype, r.region, r.geom.length);
const features = rows
  .filter((r) => r.subtype === 'locality' && r.region === 'US-MO')
  .map((r) => ({
    type: 'Feature',
    properties: {name: r.name},
    geometry: JSON.parse(r.geom),
  }));
writeFileSync(
  'neighborhood/data/cities.json',
  JSON.stringify({type: 'FeatureCollection', features}),
);
