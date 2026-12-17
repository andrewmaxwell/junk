// Stable numeric IDs are shared by URL edits, the object buffer and WGSL.
// Gloss is coat coverage. Roughness is GGX alpha, not perceptual roughness.
export const finishes = [
  {name: 'plain', gloss: 0, roughness: 0},
  {name: 'walnut', gloss: 0.95, roughness: 0.065},
  {name: 'oak', gloss: 0.75, roughness: 0.14},
  {name: 'plaster', gloss: 0, roughness: 0},
  {name: 'concrete', gloss: 0.7, roughness: 0.17},
  {name: 'marble', gloss: 1, roughness: 0.035},
  {name: 'linen', gloss: 0, roughness: 0},
  {name: 'leather', gloss: 0.75, roughness: 0.24},
  {name: 'porcelain', gloss: 1, roughness: 0.035},
  {name: 'velvet', gloss: 0, roughness: 0},
  {name: 'brushed', gloss: 0, roughness: 0.12},
  {name: 'scratched', gloss: 0, roughness: 0},
  {name: 'fractal', gloss: 1, roughness: 0.05},
];
export const finishId = Object.fromEntries(
  finishes.map(({name}, i) => [name, i]),
);
