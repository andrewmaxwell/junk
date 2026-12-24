// One creature's world: terrain, body, senses and brain. The evolution
// workers and the live display both use this, each passing in its own RAPIER.

import {BODY_SENSES, HIDDEN, RING_SENSES, randomGenome} from './genome.js';
import {
  DENSITY,
  add,
  buildPlan,
  qConj,
  qMul,
  reach,
  rotate,
  sub,
  unrotate,
} from './body.js';
import {makeRandom} from './random.js';

export const DT = 1 / 60;
export const EPISODE_SECONDS = 15;
export const EPISODE_STEPS = Math.round(EPISODE_SECONDS / DT);

// Collision groups: creature parts touch the ground and each other.
const GROUND = 1;
const CREATURE = 2;
const groundGroups = (GROUND << 16) | CREATURE;
const creatureGroups = (CREATURE << 16) | GROUND | CREATURE;

// Long chains of light parts sag through their joint limits with fewer
// solver iterations, and parts squeezed together creep along the ground with
// fewer internal (PGS) passes per iteration. 6 x 6 costs the same as 12 x 1
// and holds both better (see CLAUDE.md).
const SOLVER_ITERATIONS = 6;
const PGS_ITERATIONS = 6;
// A muscle is a spring toward the angle the brain picks. It reaches its
// strongest torque this many radians away, unless that would make it swing
// what it moves faster than MUSCLE_HZ, which the 60 Hz physics can't follow:
// short, thick parts are strong but light, and with stiffer muscles they
// overshot their joints' limits within a fraction of a second. Damping makes
// it settle without bouncing.
const MUSCLE_RADIANS = 0.13;
const MUSCLE_HZ = 5;
// Muscles take time to switch on and off, so a muscle's pull follows the
// brain's command with this time constant instead of jumping each step.
// Without it brains flipped their commands about 30 times a second and
// joints shook at about 12 Hz, a gait that only worked at a 60 Hz step.
const ACTIVATION_SECONDS = 0.03;
const ACTIVATION = 1 - Math.exp(-DT / ACTIVATION_SECONDS);

// ---------- Terrain ----------

// The ground is the same for every creature and every generation: a square
// field with a flat pad in the middle, where creatures start, and rolling
// hills with shorter, choppier bumps on them everywhere else. The field's
// edges fade back to flat, where it meets the flat ground all around it.
export const TERRAIN = {
  x0: -40,
  x1: 40,
  z0: -40,
  z1: 40,
  cell: 0.25,
  seed: 7,
  pad: 4, // m, the flat middle's radius
  ramp: 6, // m beyond that over which the bumps grow to full height
};

// Each kind of bump: its wavelengths in meters and its full height (rms, in
// meters).
const BUMPS = [
  {shortest: 2.5, longest: 5, rms: 0.07},
  {shortest: 1.2, longest: 2, rms: 0.035},
  {shortest: 0.8, longest: 1.1, rms: 0.015},
];

export const makeTerrain = () => {
  const {x0, x1, z0, z1, cell, seed, pad, ramp} = TERRAIN;
  const nx = Math.round((x1 - x0) / cell);
  const nz = Math.round((z1 - z0) / cell);
  const random = makeRandom(seed);
  const kinds = BUMPS.map((kind) => ({
    ...kind,
    waves: Array.from({length: 8}, () => {
      const angle = random() * Math.PI * 2;
      const wavelength =
        kind.shortest + random() * (kind.longest - kind.shortest);
      const k = (2 * Math.PI) / wavelength;
      return {
        kx: Math.cos(angle) * k,
        kz: Math.sin(angle) * k,
        phase: random() * Math.PI * 2,
      };
    }),
  }));
  const smooth = (u) => {
    const v = Math.min(1, Math.max(0, u));
    return v * v * (3 - 2 * v);
  };
  // The ground's height at (x, z).
  const at = (x, z) => {
    let h = 0;
    for (const kind of kinds) {
      let sum = 0;
      for (const w of kind.waves)
        sum += Math.sin(w.kx * x + w.kz * z + w.phase);
      // 8 unit sine waves have an rms of 2.
      h += (kind.rms * sum) / 2;
    }
    const middle = smooth((Math.hypot(x, z) - pad) / ramp);
    const edge = smooth(Math.min(x - x0, x1 - x, z - z0, z1 - z) / 1.5);
    return h * middle * edge;
  };
  const heights = new Float32Array((nx + 1) * (nz + 1));
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      heights[i * (nz + 1) + j] = at(x0 + i * cell, z0 + j * cell);
    }
  }
  return {nx, nz, heights, at};
};

// ---------- The target ----------

// A glowing ball that wanders the field at a steady walking pace, turning
// this way and that, and that creatures chase. It starts a few meters from
// the creature in some direction, heading roughly away, so standing still
// loses. Each seed gives a different path; evolution tries every creature on
// several, so only creatures that really steer toward it do well.
export const TARGET_SPEED = 0.7; // m/s
const TARGET_START = 3; // m from the creature
const TARGET_RANGE = 28; // m from the middle, beyond which it turns back

export class Target {
  // `angle` is which way from the creature it starts, random if not given.
  constructor(seed, from = {x: 0, z: 0}, angle) {
    const random = makeRandom(seed);
    angle ??= random() * Math.PI * 2;
    random();
    this.x = from.x + Math.cos(angle) * TARGET_START;
    this.z = from.z + Math.sin(angle) * TARGET_START;
    this.heading = angle + (random() - 0.5) * Math.PI;
    // How fast it turns: a mix of slow and quicker swings, rad/s.
    this.turns = [0.15, 0.5].map((rate) => ({
      amount: 0.4 + random() * 0.6,
      rate: rate * (0.7 + random() * 0.6),
      phase: random() * Math.PI * 2,
    }));
    this.time = 0;
  }

  step(dt = DT) {
    this.time += dt;
    let turn = 0;
    for (const {amount, rate, phase} of this.turns) {
      turn += amount * Math.sin(2 * Math.PI * rate * this.time + phase);
    }
    // Far out, turn back toward the middle.
    if (Math.hypot(this.x, this.z) > TARGET_RANGE) {
      const home = Math.atan2(-this.z, -this.x);
      turn += 2 * Math.sin(home - this.heading);
    }
    this.heading += turn * dt;
    this.x += Math.cos(this.heading) * TARGET_SPEED * dt;
    this.z += Math.sin(this.heading) * TARGET_SPEED * dt;
  }
}

// Height of the ground under (x, z). Each grid cell is two flat triangles
// split along the same diagonal Rapier uses, so the creatures feel exactly the
// ground the physics has. (Blending the four corners smoothly was up to 9cm
// off on the sharper bumps.)
export const groundHeight = (terrain, x, z) => {
  if (!terrain) return 0;
  const {x0, x1, z0, z1, cell} = TERRAIN;
  if (x <= x0 || x >= x1 || z <= z0 || z >= z1) return 0;
  const {nz, heights} = terrain;
  const fx = (x - x0) / cell;
  const fz = (z - z0) / cell;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const h = (a, b) => heights[a * (nz + 1) + b];
  return u + v < 1
    ? h(i, j) + u * (h(i + 1, j) - h(i, j)) + v * (h(i, j + 1) - h(i, j))
    : h(i + 1, j + 1) +
        (1 - u) * (h(i, j + 1) - h(i + 1, j + 1)) +
        (1 - v) * (h(i + 1, j) - h(i + 1, j + 1));
};

// Without a terrain the ground is one flat slab, which is a third quicker.
export const createWorld = (RAPIER, terrain) => {
  const world = new RAPIER.World({x: 0, y: -9.81, z: 0});
  world.timestep = DT;
  world.numSolverIterations = SOLVER_ITERATIONS;
  world.integrationParameters.numInternalPgsIterations = PGS_ITERATIONS;
  if (!terrain) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(40, 1, 40)
        .setTranslation(0, -1, 0)
        .setFriction(1)
        .setCollisionGroups(groundGroups),
    );
    return world;
  }
  const {x0, x1, z0, z1} = TERRAIN;
  const {nx, nz, heights} = terrain;
  // Rapier's heightfield has rows along z and columns along x, stored column
  // by column, which is the layout makeTerrain uses.
  world.createCollider(
    RAPIER.ColliderDesc.heightfield(nz, nx, heights, {
      x: x1 - x0,
      y: 1,
      z: z1 - z0,
    })
      .setTranslation((x0 + x1) / 2, 0, (z0 + z1) / 2)
      .setFriction(1)
      .setCollisionGroups(groundGroups),
  );
  // Flat ground all around the field, so nothing falls forever.
  const flat = (cx, cz, hx, hz) =>
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, 1, hz)
        .setTranslation(cx, -1, cz)
        .setFriction(1)
        .setCollisionGroups(groundGroups),
    );
  const far = 500;
  flat((x0 + x1) / 2, z1 + far, far, far); // left side, all along
  flat((x0 + x1) / 2, z0 - far, far, far); // right side
  flat(x1 + far, (z0 + z1) / 2, far, (z1 - z0) / 2); // past the far end
  flat(x0 - far, (z0 + z1) / 2, far, (z1 - z0) / 2); // behind the start
  return world;
};

// ---------- Creature ----------

const UP = {x: 0, y: 1, z: 0};
const START_CLEARANCE = 0.02; // m between the lowest part and the ground
const TOUCH_DISTANCE = 0.03; // m, within which a part feels the ground

// The physics guard: anything a real body couldn't do means the simulation
// has gone wrong, and a creature that sets it off scores nothing, so
// evolution can't win by breaking the physics.
const GUARD_EVERY = 6; // steps
const MAX_SPEED = 20; // m/s, for any part
const MAX_JOINT_GAP = 0.05; // m, between the two halves of a joint
const MAX_OVERBEND = 0.35; // radians past a joint's limits
// rad/s between how fast a part's velocity says it turns and how fast it
// really turned, averaged over about a second. When the solver fights itself
// (a joint jammed against its limit, a light part squeezed between heavy
// ones) it keeps spin the part never makes, and contacts push on that phantom
// spin. Creatures that held up at finer physics stayed under 4; ones that
// only worked at 60 Hz reached 9-24. Random bodies peak at 4.8.
const MAX_PHANTOM_SPIN = 5;
// m from the field's edges, where the hills fade to flat.
const EDGE = 1.5;
// J/kg that a creature's energy (motion plus height) may rise between checks
// beyond the most its muscles could have done: each joint's strongest torque
// times how far it turned. Honest creatures never come near it (random bodies
// at most 0.01, champions never above 0), but a light part squeezed between
// a heavy one and the ground can be launched by the solver: one landing
// gained 21 J/kg in a single step.
export const MAX_FREE_ENERGY = 1;
// Part of the saved-progress fingerprint, since a new or changed limit leaves
// most scores alone but can disqualify a saved champion. List new limits here.
export const GUARD_LIMITS = [
  MAX_SPEED,
  MAX_JOINT_GAP,
  MAX_OVERBEND,
  MAX_PHANTOM_SPIN,
  EDGE,
  MAX_FREE_ENERGY,
].join(' ');
// Settling: at least half a second (so nothing still hanging mid-air counts
// as resting), at most 4 s, until every part moves slower than these.
const SETTLE_MIN_STEPS = 30;
const SETTLE_MAX_STEPS = 240;
const REST_SPEED = 0.05; // m/s
const REST_SPIN = 0.2; // rad/s
const PHANTOM_AVERAGING = 0.1; // of each new sample, ~1 s at one per 6 steps

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The angular velocity (world frame) that turns rotation a into b in one step.
const turnRate = (a, b) => {
  let d = qMul(b, qConj(a));
  if (d.w < 0) d = {w: -d.w, x: -d.x, y: -d.y, z: -d.z};
  const s = Math.hypot(d.x, d.y, d.z);
  if (s < 1e-12) return {x: 0, y: 0, z: 0};
  const f = (2 * Math.atan2(s, d.w)) / s / DT;
  return {x: d.x * f, y: d.y * f, z: d.z * f};
};

const shapeDesc = (RAPIER, shape) => {
  switch (shape.kind) {
    case 'box':
      return RAPIER.ColliderDesc.cuboid(shape.hx, shape.hy, shape.hz);
    case 'capsule':
      return RAPIER.ColliderDesc.capsule(shape.half, shape.radius);
    case 'cylinder':
      return RAPIER.ColliderDesc.cylinder(shape.half, shape.radius);
    default:
      return RAPIER.ColliderDesc.ball(shape.radius);
  }
};

const rapierShape = (RAPIER, shape) => {
  switch (shape.kind) {
    case 'box':
      return new RAPIER.Cuboid(shape.hx, shape.hy, shape.hz);
    case 'capsule':
      return new RAPIER.Capsule(shape.half, shape.radius);
    case 'cylinder':
      return new RAPIER.Cylinder(shape.half, shape.radius);
    default:
      return new RAPIER.Ball(shape.radius);
  }
};

// Why a genome's body can't be built, or null if it can: too many parts, too
// big, a joint between very unequal weights, or two parts that overlap where
// they aren't joined.
export const bodyProblem = (RAPIER, genome) => {
  const {parts, problem} = buildPlan(genome);
  if (problem) return problem;
  const shapes = parts.map((p) => rapierShape(RAPIER, p.shape));
  for (let a = 0; a < parts.length; a++) {
    for (let b = a + 1; b < parts.length; b++) {
      const [p, q] = [parts[a], parts[b]];
      const joined =
        p.body === q.body ||
        (q.joint && parts[q.parent].body === p.body) ||
        (p.joint && parts[p.parent].body === q.body);
      if (joined) continue;
      if (
        shapes[a].intersectsShape(
          p.center,
          p.rotation,
          shapes[b],
          q.center,
          q.rotation,
        )
      ) {
        return 'parts overlap';
      }
    }
  }
  return null;
};

export class Creature {
  // `at` is where on the flat middle it starts, `facing` the way its root's
  // front (+x) points, in radians from +x toward +z, and `target` what it
  // chases: anything with x and z, usually a Target. `ringRadius` is the size
  // of the sumo ring around the middle, for wrestlers. An opponent can shove
  // a wrestler, giving it energy, so match.js checks the pair's together.
  constructor(
    RAPIER,
    world,
    genome,
    terrain,
    {
      plan = buildPlan(genome),
      at = {x: 0, z: 0},
      facing = 0,
      target = {x: 0, z: 0},
      ringRadius = 1,
      wrestling = false,
    } = {},
  ) {
    this.world = world;
    this.target = target;
    this.ringRadius = ringRadius;
    this.wrestling = wrestling;
    this.gained = 0; // J beyond what its muscles could do, at the last check
    this.terrain = terrain;
    this.genome = genome;
    this.plan = plan;
    this.clockHz = 1.5 * 2 ** clamp(genome.clock, -1, 1);
    const {parts} = plan;

    // Start just above the ground, which is flat around the start line.
    const lowest = Math.min(
      ...parts.map(
        (p) => p.center.y - reach(p.shape, unrotate(p.rotation, UP)),
      ),
    );
    const lift = {x: 0, y: START_CLEARANCE - lowest, z: 0};
    // The whole creature is turned to face `facing`. Its bodies' shapes,
    // anchors and hinge axes are all in their own frames, so joint angles
    // still start at zero.
    const yaw = {
      w: Math.cos(-facing / 2),
      x: 0,
      y: Math.sin(-facing / 2),
      z: 0,
    };
    const place = (p) => add(rotate(yaw, p), {x: at.x, y: 0, z: at.z});

    // One rigid body per jointed part, holding its own shape and any parts
    // fused to it. Every body starts unrotated, with its shapes turned
    // instead, so joint angles start at zero.
    this.bodies = [];
    const origins = [];
    this.sensors = parts.map((part, k) => {
      if (part.body === k) {
        const origin = add(part.center, lift);
        origins[k] = origin;
        const p = place(origin);
        this.bodies[k] = world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(p.x, p.y, p.z)
            .setRotation(yaw),
        );
      }
      const offset = sub(add(part.center, lift), origins[part.body]);
      world.createCollider(
        shapeDesc(RAPIER, part.shape)
          .setTranslation(offset.x, offset.y, offset.z)
          .setRotation(part.rotation)
          .setDensity(DENSITY)
          .setFriction(1)
          .setCollisionGroups(creatureGroups),
        this.bodies[part.body],
      );
      // Each part feels the ground.
      return {part, body: part.body, offset, wiring: part.wiring.touch};
    });
    // Bodies by index, packed in order, for drawing and reading.
    this.bodyIndex = new Map();
    this.bodies = this.bodies.filter((b, k) => {
      if (b) this.bodyIndex.set(k, this.bodyIndex.size);
      return b;
    });
    for (const s of this.sensors) s.body = this.bodyIndex.get(s.body);
    this.torso = this.bodies[0];

    this.joints = [];
    parts.forEach((part) => {
      if (!part.joint) return;
      const {pivot, axis, min, max, rest, range, torque} = part.joint;
      const parent = parts[part.parent].body;
      const p = add(pivot, lift);
      const anchor1 = sub(p, origins[parent]);
      const anchor2 = sub(p, origins[part.body]);
      const joint = world.createImpulseJoint(
        RAPIER.JointData.revolute(anchor1, anchor2, axis),
        this.bodies[this.bodyIndex.get(parent)],
        this.bodies[this.bodyIndex.get(part.body)],
        true,
      );
      joint.setContactsEnabled(false);
      joint.setLimits(min, max);
      joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      joint.setMotorMaxForce(torque);
      // The moment of inertia it swings: the parts of its own body about
      // the pivot, each roughly as a rod as long as it is.
      let inertia = 0;
      for (const q of parts) {
        if (q.body !== part.body) continue;
        const d = sub(q.center, pivot);
        const size = reach(q.shape, UP);
        inertia +=
          q.mass * (d.x * d.x + d.y * d.y + d.z * d.z + (size * size) / 3);
      }
      const omega = 2 * Math.PI * MUSCLE_HZ;
      const stiffness = Math.min(
        torque / MUSCLE_RADIANS,
        inertia * omega * omega,
      );
      const damping = 2 * Math.sqrt(stiffness * inertia);
      joint.configureMotorPosition(rest, stiffness, damping);
      this.joints.push({
        joint,
        parent: this.bodyIndex.get(parent),
        child: this.bodyIndex.get(part.body),
        anchor1,
        anchor2,
        axis,
        min,
        max,
        rest,
        range,
        torque,
        stiffness,
        damping,
        wiring: part.wiring,
        name: part.name,
      });
    });
    this.mass = this.bodies.reduce((sum, b) => sum + b.mass(), 0);
    // For the energy check. Copied, since Rapier's getters return views that
    // the next getter can overwrite.
    this.inertia = this.bodies.map((b) => {
      const {x, y, z} = b.principalInertia();
      const f = b.principalInertiaLocalFrame();
      return {
        m: b.mass(),
        I: {x, y, z},
        frame: {w: f.w, x: f.x, y: f.y, z: f.z},
      };
    });
    this.angles = new Float64Array(this.joints.length);
    this.muscleWork = 0; // J, the most the muscles could have done since the last check
    this.energyBefore = this.energy();

    // The brain's input weights, gathered from every part's wiring into one
    // matrix: one row per hidden neuron, one column per sense.
    const J = this.joints.length;
    const T = this.sensors.length;
    const ringSenses = genome.ring ? RING_SENSES : 0;
    const inputs = J + T + BODY_SENSES + ringSenses;
    this.numInputs = inputs;
    this.weightsIn = new Float32Array(HIDDEN * inputs);
    for (let h = 0; h < HIDDEN; h++) {
      const row = h * inputs;
      this.joints.forEach(
        (j, c) => (this.weightsIn[row + c] = j.wiring.angle[h]),
      );
      this.sensors.forEach(
        (s, c) => (this.weightsIn[row + J + c] = s.wiring[h]),
      );
      for (let k = 0; k < BODY_SENSES; k++) {
        this.weightsIn[row + J + T + k] = genome.body[h * BODY_SENSES + k];
      }
      for (let k = 0; k < ringSenses; k++) {
        this.weightsIn[row + J + T + BODY_SENSES + k] =
          genome.ring[h * RING_SENSES + k];
      }
    }
    this.memory = Float32Array.from(genome.memory);
    this.weightsOut = this.joints.map((j) => Float32Array.from(j.wiring.out));

    // How far it's been from the target, summed at every guard check.
    this.awaySum = 0;
    this.awayChecks = 0;
    this.steps = 0;
    this.broken = null; // what set off the physics guard, if anything
    this.phantomSpin = 0; // running average, rad/s
    this.inputs = new Float32Array(inputs);
    this.hidden = new Float32Array(HIDDEN);
    this.previous = new Float32Array(HIDDEN);
    this.outputs = new Float32Array(J);
  }

  // Read every body's pose once per step; each read crosses into WASM.
  readPoses() {
    this.poses = this.bodies.map((b) => ({
      p: b.translation(),
      q: b.rotation(),
    }));
  }

  jointAngle({parent, child, axis}) {
    const rel = qMul(qConj(this.poses[parent].q), this.poses[child].q);
    const s = rel.x * axis.x + rel.y * axis.y + rel.z * axis.z;
    return 2 * Math.atan2(s, rel.w);
  }

  // How far a part's lowest point is above the ground beneath it.
  clearance({part, body, offset}) {
    const {p, q} = this.poses[body];
    const c = rotate(q, offset);
    const x = p.x + c.x;
    const z = p.z + c.z;
    const rotation = qMul(q, part.rotation);
    const low = p.y + c.y - reach(part.shape, unrotate(rotation, UP));
    return low - groundHeight(this.terrain, x, z);
  }

  sense() {
    const {inputs, torso} = this;
    this.readPoses();
    let k = 0;
    for (const j of this.joints) {
      const angle = this.jointAngle(j);
      if (this.steps)
        this.muscleWork += j.torque * Math.abs(angle - this.angles[k]);
      this.angles[k] = angle;
      inputs[k++] = (angle - j.rest) / j.range;
    }
    for (const s of this.sensors) {
      inputs[k++] = Math.max(0, 1 - this.clearance(s) / TOUCH_DISTANCE);
    }
    const {q} = this.poses[0];
    const down = unrotate(q, {x: 0, y: -1, z: 0});
    const vel = unrotate(q, torso.linvel());
    const spin = unrotate(q, torso.angvel());
    inputs[k++] = down.x;
    inputs[k++] = down.y;
    inputs[k++] = down.z;
    inputs[k++] = vel.x * 0.5;
    inputs[k++] = vel.y * 0.5;
    inputs[k++] = vel.z * 0.5;
    inputs[k++] = spin.x * 0.3;
    inputs[k++] = spin.y * 0.3;
    inputs[k++] = spin.z * 0.3;
    // Which way the target is, in the root's own frame, and how far.
    const toward = unrotate(q, {
      x: this.target.x - this.poses[0].p.x,
      y: 0,
      z: this.target.z - this.poses[0].p.z,
    });
    const away = Math.hypot(toward.x, toward.z) || 1;
    inputs[k++] = toward.x / away;
    inputs[k++] = toward.y / away;
    inputs[k++] = toward.z / away;
    inputs[k++] = Math.min(away / 5, 2);
    const phase = 2 * Math.PI * this.clockHz * this.steps * DT;
    inputs[k++] = Math.sin(phase);
    inputs[k++] = Math.cos(phase);
    inputs[k++] = 1;
    if (this.genome.ring) {
      // The way back to the middle of the ring, 1 long at the edge.
      const {x, z} = this.poses[0].p;
      const home = unrotate(q, {
        x: -x / this.ringRadius,
        y: 0,
        z: -z / this.ringRadius,
      });
      inputs[k++] = home.x;
      inputs[k++] = home.y;
      inputs[k++] = home.z;
    }
    this.up = -down.y;
  }

  // Run the brain and point each joint's muscle at the angle it chooses. The
  // hidden neurons also hear what they were all doing a step ago, which
  // gives the brain a short memory.
  think() {
    const {weightsIn, memory, inputs, hidden, previous, numInputs} = this;
    previous.set(hidden);
    for (let h = 0; h < HIDDEN; h++) {
      let sum = 0;
      const row = h * numInputs;
      for (let i = 0; i < numInputs; i++) sum += weightsIn[row + i] * inputs[i];
      const back = h * HIDDEN;
      for (let k = 0; k < HIDDEN; k++) sum += memory[back + k] * previous[k];
      hidden[h] = Math.tanh(sum);
    }
    this.joints.forEach((j, o) => {
      const w = this.weightsOut[o];
      let sum = w[HIDDEN];
      for (let h = 0; h < HIDDEN; h++) sum += w[h] * hidden[h];
      this.outputs[o] += (Math.tanh(sum) - this.outputs[o]) * ACTIVATION;
      j.joint.configureMotorPosition(
        j.rest + j.range * this.outputs[o],
        j.stiffness,
        j.damping,
      );
    });
  }

  // Sense and think; call before each world.step(). With `thinking` false
  // the brain is off and every muscle holds its joint at rest.
  act(thinking = true) {
    this.sense();
    // Keep the poses from the step before each guard check, to see how far
    // the parts really turn in that step.
    if (this.steps % GUARD_EVERY === GUARD_EVERY - 2) {
      this.turnedFrom = this.poses.map(({q}) => q);
    }
    if (thinking) this.think();
    this.steps++;
    if (this.steps % GUARD_EVERY === 0) this.guard();
  }

  // Let it drop onto the ground and come to rest with its brain off, before
  // anything counts. Without this, falling over was free: a 1.7 m tower with
  // no joints at all toppled toward the ball, rolled 3 m and beat creatures
  // that tried to walk. The guard watches the fall too.
  settle() {
    for (let s = 1; s <= SETTLE_MAX_STEPS && !this.broken; s++) {
      this.act(false);
      this.world.step();
      if (s % GUARD_EVERY === 0 && s >= SETTLE_MIN_STEPS && this.atRest()) {
        break;
      }
    }
    // The chase starts now: the clock, memory and score begin from here.
    this.steps = 0;
    this.awaySum = 0;
    this.awayChecks = 0;
    this.turnedFrom = undefined;
  }

  // Every part nearly still.
  atRest() {
    return this.bodies.every((b) => {
      const v = b.linvel();
      const w = b.angvel();
      return (
        Math.hypot(v.x, v.y, v.z) < REST_SPEED &&
        Math.hypot(w.x, w.y, w.z) < REST_SPIN
      );
    });
  }

  // Set this.broken if the body has done something no real body could.
  guard() {
    if (this.broken) return;
    for (const b of this.bodies) {
      const v = b.linvel();
      if (!(Math.hypot(v.x, v.y, v.z) < MAX_SPEED)) {
        this.broken = 'moved impossibly fast';
        return;
      }
    }
    for (const j of this.joints) {
      const a = this.poses[j.parent];
      const b = this.poses[j.child];
      const pa = rotate(a.q, j.anchor1);
      const pb = rotate(b.q, j.anchor2);
      const gap = Math.hypot(
        a.p.x + pa.x - b.p.x - pb.x,
        a.p.y + pa.y - b.p.y - pb.y,
        a.p.z + pa.z - b.p.z - pb.z,
      );
      if (gap > MAX_JOINT_GAP) {
        this.broken = 'a joint came apart';
        return;
      }
      const angle = this.jointAngle(j);
      if (angle < j.min - MAX_OVERBEND || angle > j.max + MAX_OVERBEND) {
        this.broken = 'a joint bent past its limit';
        return;
      }
    }
    const {x0, x1, z0, z1} = TERRAIN;
    for (const {p} of this.poses) {
      if (
        p.x < x0 + EDGE ||
        p.x > x1 - EDGE ||
        p.z < z0 + EDGE ||
        p.z > z1 - EDGE
      ) {
        this.broken = 'it left the field';
        return;
      }
    }
    if (this.turnedFrom) {
      let phantom = 0;
      this.bodies.forEach((b, k) => {
        const turned = turnRate(this.turnedFrom[k], this.poses[k].q);
        const w = b.angvel();
        phantom = Math.max(
          phantom,
          Math.hypot(w.x - turned.x, w.y - turned.y, w.z - turned.z),
        );
      });
      this.phantomSpin += (phantom - this.phantomSpin) * PHANTOM_AVERAGING;
      if (this.phantomSpin > MAX_PHANTOM_SPIN) {
        this.broken = 'the physics engine was fighting itself';
        return;
      }
    }
    const energy = this.energy();
    this.gained = energy - this.energyBefore - this.muscleWork;
    this.energyBefore = energy;
    this.muscleWork = 0;
    if (!this.wrestling && this.gained > MAX_FREE_ENERGY * this.mass) {
      this.broken = 'it gained energy from nowhere';
      return;
    }
    this.awaySum += this.away();
    this.awayChecks++;
  }

  // Motion plus height, in joules.
  energy() {
    let e = 0;
    this.bodies.forEach((b, k) => {
      const {m, I, frame} = this.inertia[k];
      const v = b.linvel();
      const w = unrotate(qMul(b.rotation(), frame), b.angvel());
      e += 0.5 * m * (v.x * v.x + v.y * v.y + v.z * v.z);
      e += 0.5 * (I.x * w.x * w.x + I.y * w.y * w.y + I.z * w.z * w.z);
      e += m * 9.81 * b.worldCom().y;
    });
    return e;
  }

  // Tipped more than 60° from how it was built.
  get down() {
    return this.up < 0.5;
  }

  // The center of mass.
  center() {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const b of this.bodies) {
      const c = b.worldCom();
      const m = b.mass();
      x += c.x * m;
      y += c.y * m;
      z += c.z * m;
    }
    return {x: x / this.mass, y: y / this.mass, z: z / this.mass};
  }

  // How far its center of mass is from the target, along the ground, in m.
  away() {
    const c = this.center();
    return Math.hypot(c.x - this.target.x, c.z - this.target.z);
  }

  // How far it has kept from the target on average, in m.
  meanAway() {
    return this.awayChecks ? this.awaySum / this.awayChecks : this.away();
  }
}

// A creature's score on one try is how close it kept to the target, on
// average, as a negative distance (so higher is better), unless it broke the
// physics.
export const score = (creature) =>
  creature.broken ? -Infinity : -creature.meanAway();

// Every creature is tried on this many target paths, and its fitness is its
// average score. One try rewards luck: a gait is chaotic enough that a
// champion's brain weights off by a millionth could score half as much.
export const TRIALS = 3;

// One try, ready to run: a fresh world (about 0.2ms to build), which makes it
// exactly repeatable, and a target path from `seed`.
export const startTrial = (RAPIER, terrain, genome, seed, angle) => {
  const world = createWorld(RAPIER, terrain);
  const target = new Target(seed, undefined, angle);
  // It starts facing the ball, as an animal faces its prey, so walking
  // straight ahead pays off from the start and steering pays off on top.
  const facing = Math.atan2(target.z, target.x);
  const creature = new Creature(RAPIER, world, genome, terrain, {
    target,
    facing,
  });
  // The ball starts its 3 m from the creature's center of mass once it has
  // come to rest, so neither falling over nor carrying weight forward of the
  // root starts it closer.
  creature.settle();
  const c = creature.center();
  target.x += c.x;
  target.z += c.z;
  return {world, target, creature, steps: 0};
};

// Runs a try on for up to `steps` more steps, stopping if it breaks.
export const runTrial = (trial, steps) => {
  for (let i = 0; i < steps && !trial.creature.broken; i++) {
    trial.creature.act();
    trial.target.step();
    trial.world.step();
    trial.steps++;
  }
};

// Which way each of a set of paths starts from the creature: evenly around
// it, turned a different way for each set, so that a creature that can only
// walk one way can't get lucky.
export const pathAngles = (seeds) => {
  const turn = ((seeds[0] % 1000) / 1000) * Math.PI * 2;
  return seeds.map((_, k) => turn + (k / seeds.length) * Math.PI * 2);
};

// What a creature that never moves from where it starts would score, on
// average over many sets of paths: the bar that chasing has to beat.
export const standingStill = (sets = 300) => {
  let total = 0;
  for (let n = 0; n < sets; n++) {
    const seeds = Array.from(
      {length: TRIALS},
      (_, k) => 7919 * (n * TRIALS + k + 1),
    );
    const angles = pathAngles(seeds);
    for (const [k, seed] of seeds.entries()) {
      const target = new Target(seed, undefined, angles[k]);
      let sum = 0;
      for (let step = 1; step <= EPISODE_STEPS; step++) {
        // Measured at each guard check, before the target moves that step.
        if (step % GUARD_EVERY === 0) sum += Math.hypot(target.x, target.z);
        target.step();
      }
      total += sum / Math.floor(EPISODE_STEPS / GUARD_EVERY);
    }
  }
  return total / (sets * TRIALS);
};

// A creature's fitness over a set of target paths: its average score, or
// -Infinity if it broke the physics on any of them.
export const evaluate = (RAPIER, terrain, genome, seeds = [1, 2, 3]) => {
  const angles = pathAngles(seeds);
  let total = 0;
  let broken = null;
  for (const [k, seed] of seeds.entries()) {
    const trial = startTrial(RAPIER, terrain, genome, seed, angles[k]);
    runTrial(trial, EPISODE_STEPS);
    total += score(trial.creature);
    broken ??= trial.creature.broken;
    trial.world.free();
    if (broken) break;
  }
  return {fitness: broken ? -Infinity : total / seeds.length, broken};
};

// The exact score of one fixed random creature, plus the physics guard's
// limits. Any change to the physics, bodies or brains changes it, so saved
// progress and the shipped champions (champions.js) carry it, and are only
// used when it matches.
export const physicsFingerprint = (RAPIER, terrain) =>
  `${
    evaluate(
      RAPIER,
      terrain,
      randomGenome(makeRandom(1), (g) => !bodyProblem(RAPIER, g)),
    ).fitness
  } ${GUARD_LIMITS}`;
