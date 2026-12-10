// Pulls building footprints and park/landuse shapes around the cities into
// data/buildings.json and data/landuse.json. Run from the repo root.
import {DuckDBInstance} from '@duckdb/node-api';
import {writeFileSync} from 'fs';

const release = '2026-11-18.0';
const [xmin, ymin, xmax, ymax] = [-90.46, 38.75, -90.27, 38.84];
const base = `s3://overturemaps-us-west-2/release/${release}`;
const inBox = `bbox.xmin BETWEEN ${xmin} AND ${xmax} AND bbox.ymin BETWEEN ${ymin} AND ${ymax}`;

const db = await DuckDBInstance.create();
const c = await db.connect();
await c.run(
  "INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';",
);

const buildings = (
  await c.runAndReadAll(`
    SELECT id, ST_AsGeoJSON(ST_ReducePrecision(geometry, 0.000001)) AS geom
    FROM read_parquet('${base}/theme=buildings/type=building/*', hive_partitioning=1)
    WHERE ${inBox}`)
).getRowObjectsJson();
writeFileSync('neighborhood/data/buildings.json', JSON.stringify(buildings));
console.log(buildings.length, 'buildings');

const landuse = (
  await c.runAndReadAll(`
    SELECT names.primary AS name, subtype, class, ST_AsGeoJSON(ST_ReducePrecision(geometry, 0.000001)) AS geom
    FROM read_parquet('${base}/theme=base/type=land_use/*', hive_partitioning=1)
    WHERE ${inBox} AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')`)
).getRowObjectsJson();
writeFileSync('neighborhood/data/landuse.json', JSON.stringify(landuse));
console.log(landuse.length, 'land use areas');
const n = {};
for (const l of landuse)
  n[l.subtype + '/' + l.class] = (n[l.subtype + '/' + l.class] || 0) + 1;
console.log(n);
