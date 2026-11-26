// One creature's world: terrain, body, senses and brain. The evolution
// workers and the live display both use this, each passing in its own RAPIER.

export const DT = 1 / 60;
export const EPISODE_SECONDS = 15;
export const EPISODE_STEPS = Math.round(EPISODE_SECONDS / DT);

// Collision groups: creature parts touch the ground but not each other or
// other creatures.
const GROUND = 1;
const CREATURE = 2;
const groundGroups = (GROUND << 16) | CREATURE;
const creatureGroups = (CREATURE << 16) | GROUND;

const TORSO_DENSITY = 150;
const LEG_DENSITY = 400;
const SOLVER_ITERATIONS = 6;
const MOTOR_STIFFNESS = 300;
const MOTOR_DAMPING = 15;
const MOTOR_MAX_TORQUE = 40;

// Seeded random numbers, so a terrain or a population can be rebuilt exactly.
export const makeRandom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const gaussian = (random) =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

// ---------- Terrain ----------

// A strip of ground running along +x. Level 0 is flat; each level raises the
// tallest bumps by about 2cm (level 5: bumps up to 11cm, legs are 60cm). The first few meters and the edges stay flat, so
// creatures start level and the strip blends into the flat ground around it.
export const TERRAIN = {x0: -5, x1: 45, z0: -4, z1: 4, cell: 0.2};

export const makeTerrain = (level, seed) => {
  const {x0, x1, z0, z1, cell} = TERRAIN;
  const nx = Math.round((x1 - x0) / cell);
  const nz = Math.round((z1 - z0) / cell);
  const random = makeRandom(seed);
  const waves = Array.from({length: 16}, () => {
    const angle = random() * Math.PI * 2;
    const wavelength = 1 + random() * 3.5;
    const k = (2 * Math.PI) / wavelength;
    return {
      kx: Math.cos(angle) * k,
      kz: Math.sin(angle) * k,
      phase: random() * Math.PI * 2,
      amp: wavelength,
    };
  });
  const norm = Math.sqrt(waves.reduce((sum, w) => sum + w.amp * w.amp, 0));
  const heights = new Float32Array((nx + 1) * (nz + 1));
  for (let i = 0; i <= nx; i++) {
    const x = x0 + i * cell;
    const fade = Math.min(1, Math.max(0, (x - 1) / 4));
    for (let j = 0; j <= nz; j++) {
      const z = z0 + j * cell;
      // Flatten toward the sides so the strip meets the flat world around it.
      const edge = Math.min(1, Math.max(0, (z1 - Math.abs(z)) / 0.8));
      let h = 0;
      for (const w of waves)
        h += w.amp * Math.sin(w.kx * x + w.kz * z + w.phase);
      heights[i * (nz + 1) + j] = (0.008 * level * fade * edge * h) / norm;
    }
  }
  return {level, seed, nx, nz, heights};
};

// Height of the ground under (x, z), interpolated between grid points.
export const groundHeight = (terrain, x, z) => {
  const {x0, z0, cell} = TERRAIN;
  const {nx, nz, heights} = terrain;
  const fx = Math.min(nx - 1e-6, Math.max(0, (x - x0) / cell));
  const fz = Math.min(nz - 1e-6, Math.max(0, (z - z0) / cell));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const h = (a, b) => heights[a * (nz + 1) + b];
  return (
    (h(i, j) * (1 - v) + h(i, j + 1) * v) * (1 - u) +
    (h(i + 1, j) * (1 - v) + h(i + 1, j + 1) * v) * u
  );
};

export const createWorld = (RAPIER, terrain) => {
  const world = new RAPIER.World({x: 0, y: -9.81, z: 0});
  world.timestep = DT;
  world.numSolverIterations = SOLVER_ITERATIONS;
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
  return world;
};

// ---------- Genome ----------

// The body plan is fixed: a box torso and four legs, each with a hip and a
// knee that swing forward and back. Evolution tunes a few body
// proportions, the brain's clock speed, and the brain's weights.
export const LEGS = [
  {name: 'front left', front: 1, side: 1},
  {name: 'front right', front: 1, side: -1},
  {name: 'back left', front: -1, side: 1},
  {name: 'back right', front: -1, side: -1},
];
const JOINT_TYPES = [
  {
    name: 'hip',
    axis: {x: 0, y: 0, z: 1},
    min: -1.2,
    max: 1.2,
    rest: 0,
    swing: 1,
  },
  {
    name: 'knee',
    axis: {x: 0, y: 0, z: 1},
    min: -2.2,
    max: 0.2,
    rest: -0.4,
    swing: 1,
  },
];
export const NUM_JOINTS = LEGS.length * JOINT_TYPES.length;

// senses: joint angles, foot contacts, gravity, velocity and spin in the
// torso's frame, a two-part clock, and a constant
const NUM_INPUTS = NUM_JOINTS + LEGS.length + 3 + 3 + 3 + 2 + 1;
const NUM_HIDDEN = 16;
const NUM_OUTPUTS = NUM_JOINTS;

const BODY_GENES = 6; // torso length, front thigh/shin, back thigh/shin, clock
const W1 = BODY_GENES;
const W2 = W1 + NUM_HIDDEN * NUM_INPUTS;
export const GENOME_LENGTH = W2 + NUM_OUTPUTS * (NUM_HIDDEN + 1);

// Names and genome layout, for drawing the brain.
const JOINT_NAMES = LEGS.flatMap((leg) =>
  JOINT_TYPES.map((t) => `${leg.name} ${t.name}`),
);
export const BRAIN = {
  inputs: NUM_INPUTS,
  hidden: NUM_HIDDEN,
  outputs: NUM_OUTPUTS,
  w1: W1,
  w2: W2,
  inputNames: [
    ...JOINT_NAMES.map((n) => `${n} angle`),
    ...LEGS.map((leg) => `${leg.name} foot on ground`),
    'down (forward)',
    'down (up)',
    'down (sideways)',
    'speed forward',
    'speed up',
    'speed sideways',
    'roll',
    'yaw',
    'pitch',
    'clock sin',
    'clock cos',
    'constant',
  ],
  outputNames: JOINT_NAMES.map((n) => `${n} target`),
};

export const randomGenome = (random) => {
  const genome = new Float32Array(GENOME_LENGTH);
  for (let i = 0; i < NUM_HIDDEN * NUM_INPUTS; i++) {
    genome[W1 + i] = gaussian(random) / Math.sqrt(NUM_INPUTS);
  }
  for (let i = 0; i < NUM_OUTPUTS * (NUM_HIDDEN + 1); i++) {
    genome[W2 + i] = (0.3 * gaussian(random)) / Math.sqrt(NUM_HIDDEN + 1);
  }
  return genome;
};

const gene = (genome, i) => Math.max(-1, Math.min(1, genome[i]));

export const bodyPlan = (genome) => ({
  torso: {hx: 0.35 * (1 + 0.4 * gene(genome, 0)), hy: 0.07, hz: 0.16},
  thigh: [0.3 * (1 + 0.4 * gene(genome, 1)), 0.3 * (1 + 0.4 * gene(genome, 3))],
  shin: [0.3 * (1 + 0.4 * gene(genome, 2)), 0.3 * (1 + 0.4 * gene(genome, 4))],
  clockHz: 1.5 * 2 ** gene(genome, 5),
  thighRadius: 0.045,
  shinRadius: 0.035,
});

// ---------- Quaternions ----------

const qMul = (a, b) => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
const qConj = (q) => ({w: q.w, x: -q.x, y: -q.y, z: -q.z});
// rotate v by q, or by q's inverse
const rotate = (q, v) => qMul(qMul(q, {w: 0, ...v}), qConj(q));
const unrotate = (q, v) => qMul(qMul(qConj(q), {w: 0, ...v}), q);

// ---------- Creature ----------

export class Creature {
  constructor(RAPIER, world, genome, terrain, z = 0) {
    this.world = world;
    this.terrain = terrain;
    this.genome = genome;
    const plan = (this.plan = bodyPlan(genome));
    const {torso} = plan;
    const legLength = Math.max(
      plan.thigh[0] + plan.shin[0],
      plan.thigh[1] + plan.shin[1],
    );
    const torsoY =
      groundHeight(terrain, 0, z) +
      legLength +
      plan.shinRadius +
      torso.hy +
      0.03;

    const addBody = (x, y, bz, collider, density = LEG_DENSITY) => {
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, bz),
      );
      world.createCollider(
        collider
          .setDensity(density)
          .setFriction(1)
          .setCollisionGroups(creatureGroups),
        body,
      );
      return body;
    };
    const addJoint = (parent, child, pivot, type) => {
      const p = parent.translation();
      const c = child.translation();
      const joint = world.createImpulseJoint(
        RAPIER.JointData.revolute(
          {x: pivot.x - p.x, y: pivot.y - p.y, z: pivot.z - p.z},
          {x: pivot.x - c.x, y: pivot.y - c.y, z: pivot.z - c.z},
          type.axis,
        ),
        parent,
        child,
        true,
      );
      joint.setLimits(type.min, type.max);
      joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      joint.setMotorMaxForce(MOTOR_MAX_TORQUE);
      joint.configureMotorPosition(type.rest, MOTOR_STIFFNESS, MOTOR_DAMPING);
      return {
        joint,
        parent: this.bodies.indexOf(parent),
        child: this.bodies.indexOf(child),
        ...type,
      };
    };

    this.torso = addBody(
      0,
      torsoY,
      z,
      RAPIER.ColliderDesc.cuboid(torso.hx, torso.hy, torso.hz),
      TORSO_DENSITY,
    );
    this.bodies = [this.torso];
    this.joints = [];
    this.feet = [];
    this.legs = LEGS.map((leg) => {
      const pair = leg.front > 0 ? 0 : 1;
      const thighLength = plan.thigh[pair];
      const shinLength = plan.shin[pair];
      const hip = {
        x: leg.front * torso.hx * 0.8,
        y: torsoY - torso.hy,
        z: z + leg.side * torso.hz,
      };
      const knee = {...hip, y: hip.y - thighLength};
      const thigh = addBody(
        hip.x,
        hip.y - thighLength / 2,
        hip.z,
        RAPIER.ColliderDesc.capsule(thighLength / 2, plan.thighRadius),
      );
      const shin = addBody(
        knee.x,
        knee.y - shinLength / 2,
        knee.z,
        RAPIER.ColliderDesc.capsule(shinLength / 2, plan.shinRadius),
      );
      this.bodies.push(thigh, shin);
      this.joints.push(
        addJoint(this.torso, thigh, hip, JOINT_TYPES[0]),
        addJoint(thigh, shin, knee, JOINT_TYPES[1]),
      );
      this.feet.push({
        shin: this.bodies.indexOf(shin),
        offset: {x: 0, y: -shinLength / 2, z: 0},
      });
      return {thigh, shin, thighLength, shinLength};
    });

    this.startX = this.torso.translation().x;
    this.steps = 0;
    this.fallen = false;
    this.inputs = new Float32Array(NUM_INPUTS);
    this.hidden = new Float32Array(NUM_HIDDEN);
    this.outputs = new Float32Array(NUM_OUTPUTS);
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

  footClearance(foot) {
    const {p, q} = this.poses[foot.shin];
    const o = rotate(q, foot.offset);
    const x = p.x + o.x;
    const z = p.z + o.z;
    return p.y + o.y - this.plan.shinRadius - groundHeight(this.terrain, x, z);
  }

  sense() {
    const {inputs, torso} = this;
    this.readPoses();
    let k = 0;
    for (const j of this.joints) {
      const mid = (j.min + j.max) / 2;
      inputs[k++] = (this.jointAngle(j) - mid) / ((j.max - j.min) / 2);
    }
    for (const foot of this.feet) {
      inputs[k++] = Math.max(0, 1 - this.footClearance(foot) / 0.05);
    }
    const {p, q} = this.poses[0];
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
    const phase = 2 * Math.PI * this.plan.clockHz * this.steps * DT;
    inputs[k++] = Math.sin(phase);
    inputs[k++] = Math.cos(phase);
    inputs[k++] = 1;
    this.up = -down.y;
    this.x = p.x;
    this.torsoClearance = p.y - groundHeight(this.terrain, p.x, p.z);
  }

  // Run the brain and point each joint's motor at the angle it chooses.
  think() {
    const {genome, inputs, hidden} = this;
    for (let h = 0; h < NUM_HIDDEN; h++) {
      let sum = 0;
      const row = W1 + h * NUM_INPUTS;
      for (let i = 0; i < NUM_INPUTS; i++) sum += genome[row + i] * inputs[i];
      hidden[h] = Math.tanh(sum);
    }
    for (let o = 0; o < NUM_OUTPUTS; o++) {
      const row = W2 + o * (NUM_HIDDEN + 1);
      let sum = genome[row + NUM_HIDDEN];
      for (let h = 0; h < NUM_HIDDEN; h++) sum += genome[row + h] * hidden[h];
      const j = this.joints[o];
      this.outputs[o] = Math.tanh(sum);
      const target = j.rest + j.swing * this.outputs[o];
      j.joint.configureMotorPosition(target, MOTOR_STIFFNESS, MOTOR_DAMPING);
    }
  }

  // Sense and act; call before each world.step(). A creature that tips more
  // than 60° or drops its belly on the ground goes limp and stops scoring.
  act() {
    if (this.fallen) return;
    this.sense();
    if (this.up < 0.5 || this.torsoClearance < this.plan.torso.hy) {
      this.fallen = true;
      this.fallDistance = this.x - this.startX;
      for (const j of this.joints) j.joint.configureMotorPosition(0, 0, 1);
      return;
    }
    this.think();
    this.steps++;
  }

  // How far it walked forward, frozen at the moment it fell.
  distance() {
    return this.fallen
      ? this.fallDistance
      : this.torso.translation().x - this.startX;
  }

  remove() {
    for (const body of this.bodies) this.world.removeRigidBody(body);
  }
}

// Run one creature through a whole episode. Fitness is how far it walked,
// plus a little for each second it stayed up, so that standing still beats
// lunging forward and falling on its face.
export const UPRIGHT_BONUS = 0.05; // meters per second

export const fitness = (creature) =>
  creature.distance() + UPRIGHT_BONUS * creature.steps * DT;

export const evaluate = (RAPIER, world, terrain, genome) => {
  const creature = new Creature(RAPIER, world, genome, terrain);
  for (let i = 0; i < EPISODE_STEPS && !creature.fallen; i++) {
    creature.act();
    world.step();
  }
  const score = fitness(creature);
  creature.remove();
  return {fitness: score, seconds: creature.steps * DT};
};
