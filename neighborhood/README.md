Neighborhood - Every business, church, park, school and public building in Hazelwood and Florissant, MO, colored by type. Pick out the chains, the mom-and-pop places, or one kind of place.

Each dot is a place from [Overture Maps](https://overturemaps.org/) (merged Meta, Microsoft and OpenStreetMap data), and the building it's in is shaded the same color. Parks, school grounds and church grounds from Overture's land use layer are tinted lightly. Black-ringed dots are chains.

- **Show** narrows to chains or independents. A place is a chain if Overture tags it with a brand, or its name shows up at 5 or more places around the St. Louis metro, or it starts with a branded name that does ("Dairy Queen Grill & Chill").
- **Category** shows one group, or open **Categories** to mix them.
- **Density** swaps dots for a heatmap, which makes strips like the auto shops on Lindbergh stand out.
- **Min confidence** hides places Overture isn't sure still exist. Closed places are already left out, but some stale ones remain, and home businesses registered at a house show up in residential streets.

## Updating the data

From the repo root:

```bash
node neighborhood/fetchOverture.js   # metro places, ~50MB into neighborhood/data/
node neighborhood/fetchBoundaries.js # city outlines
node neighborhood/fetchShapes.js     # buildings and land use
node neighborhood/buildData.js       # writes neighborhood/places.json
```

The fetch scripts read Overture's GeoParquet straight from S3 with DuckDB. Change `release` in each to a newer one from `https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`. The category groups live in `groups.js`, shared by the build and the page.
