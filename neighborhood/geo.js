// Point-in-polygon for GeoJSON Polygon / MultiPolygon geometries (ray casting).
const inRing = (x, y, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
};
const inPolygon = (x, y, rings) =>
  inRing(x, y, rings[0]) && !rings.slice(1).some((r) => inRing(x, y, r));
export const inGeometry = (x, y, g) =>
  g.type === 'Polygon'
    ? inPolygon(x, y, g.coordinates)
    : g.coordinates.some((p) => inPolygon(x, y, p));
