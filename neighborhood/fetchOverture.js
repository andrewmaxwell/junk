// Pulls Overture places for the St. Louis metro into data/overture-metro.json.
// The metro-wide set is used to count how often each name appears (chain detection);
// the map itself only shows places inside the city boundaries.
// Run from the repo root: node neighborhood/fetchOverture.js
import {DuckDBInstance} from '@duckdb/node-api';
import {writeFileSync} from 'fs';

const release = '2026-11-18.0';
const [xmin, ymin, xmax, ymax] = [-91.2, 38.3, -89.7, 39.1];

const db = await DuckDBInstance.create();
const c = await db.connect();
await c.run(
  "INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';",
);
const reader = await c.runAndReadAll(`
  SELECT id, names.primary AS name, basic_category AS cat, taxonomy.hierarchy AS hier,
    brand.names.primary AS brand, brand.wikidata AS brandWikidata, confidence,
    operating_status AS status, addresses[1].freeform AS address, addresses[1].locality AS city,
    websites[1] AS website, ST_X(geometry) AS lon, ST_Y(geometry) AS lat
  FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*', hive_partitioning=1)
  WHERE bbox.xmin BETWEEN ${xmin} AND ${xmax} AND bbox.ymin BETWEEN ${ymin} AND ${ymax}`);
const rows = reader.getRowObjectsJson();
writeFileSync('neighborhood/data/overture-metro.json', JSON.stringify(rows));
console.log(rows.length, 'places');
