// The Gray-Scott model, shared by both views. Two chemicals, A and B, spread and react:
//   dA/dt = Da ∇²A - A B² + F (1 - A)       A is fed in at rate F
//   dB/dt = Db ∇²B + A B² - (F + k) B       B turns A into more B, and is removed at rate F + k
// Diffusion rates, grid spacing and time step are Pearson's (Science, 1993): Da = 2e-5,
// Db = 1e-5, a 2.5-unit square split into 256 cells, dt = 1. In cell units that's
// Da = 2e-5 / (2.5/256)² ≈ 0.21 and Db half that, so the F and k of his map (and of
// Munafo's Xmorphia catalog built on it) give the same patterns here.
export const DA = 0.2097152;
export const DB = 0.1048576;
// The part of F and k the maps cover: Pearson's figure, minus its left quarter (k < 0.04),
// which is all one smooth blend of A and B.
export const MAP = {kMin: 0.04, kMax: 0.07, fMin: 0, fMax: 0.08};

// The part of it that the map of bodies covers: closer in, since bodies outside it are all plain
// balls. bodies.webp is a picture of this range, so rerun bakeBodies.js after changing it.
export const BODY_MAP = {kMin: 0.045, kMax: 0.067, fMin: 0.005, fMax: 0.08};
