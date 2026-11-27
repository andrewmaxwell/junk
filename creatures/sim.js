// One creature's world: terrain, body, senses and brain. The evolution
// workers and the live display both use this, each passing in its own RAPIER.

import {BODY_SENSES, HIDDEN} from './genome.js';
import {makeRandom} from './random.js';

export const DT = 1 / 60;
export const EPISODE_SECONDS = 15;
export const EPISODE_STEPS = Math.round(EPISODE_SECONDS / DT);

// Collision groups: creature parts touch the ground but not each other or
// other creatures.
const GROUND = 1;
const CREATURE = 2;
const groundGroups = (GROUND << 16) | CREATURE;
const creatureGroups = (CREATURE << 16) | GROUND;

// The torso weighs as much as all its limbs together (set once they're
// built). With a fixed density, an 8-legged creature's 3kg torso carried 14kg
// of legs and Rapier's joint solver blew up: legs flailed at 50m/s and flung
// it 50m down the course. Making the torso as dense as the legs instead
// overloaded the knees past their limits.
const TORSO_DENSITY = 150;
const LEG_DENSITY = 400;
const SOLVER_ITERATIONS = 6;
const MOTOR_STIFFNESS = 300;
const MOTOR_DAMPING = 15;
const MOTOR_MAX_TORQUE = 40;
// The motor settings above suit this load, in kilograms per leg (the first
// four-legged body, which had a lighter torso). Every body scales its motors
// by its own load, so a plain quadruped now has motors about twice as strong.
const BASE_LOAD = 10.6 / 4;

// ---------- Terrain ----------

// The ground is the same for every creature and every generation: flat for
// the first few meters, then bumpier and less predictable the farther it
// goes. Gentle rolling hills come first, then shorter, choppier bumps join in,
// so getting farther is also getting harder. The strip's sides and far end
// fade back to flat, where it meets the flat ground all around it.
//
// Sideways, the ground repeats exactly every `period` meters. The live race
// replays each runner in a world of its own and draws it a whole number of
// periods over, so it's drawn on exactly the ground it walks on, however far
// it strays sideways (champions stray 1-5m in 15 seconds). The strip is wide
// so that straying never reaches its flat edges.
export const TERRAIN = {
  x0: -5,
  x1: 60,
  z0: -12,
  z1: 12,
  cell: 0.2,
  period: 1.6,
  seed: 7,
};

// Each kind of bump: its wavelengths in meters, where it starts, and how much
// taller (rms, in meters) it gets per meter beyond that.
const BUMPS = [
  {shortest: 2.5, longest: 5, start: 3, growth: 0.008},
  {shortest: 1.2, longest: 2, start: 6, growth: 0.006},
  {shortest: 0.8, longest: 1.1, start: 10, growth: 0.004},
];

export const makeTerrain = () => {
  const {x0, x1, z0, z1, cell, period, seed} = TERRAIN;
  const nx = Math.round((x1 - x0) / cell);
  const nz = Math.round((z1 - z0) / cell);
  const random = makeRandom(seed);
  // Sideways frequencies are whole multiples of this, so the ground repeats.
  const kzStep = (2 * Math.PI) / period;
  const kinds = BUMPS.map((kind) => ({
    ...kind,
    waves: Array.from({length: 8}, () => {
      const angle = random() * Math.PI * 2;
      const wavelength =
        kind.shortest + random() * (kind.longest - kind.shortest);
      const k = (2 * Math.PI) / wavelength;
      return {
        kx: Math.cos(angle) * k,
        kz: Math.round((Math.sin(angle) * k) / kzStep) * kzStep,
        phase: random() * Math.PI * 2,
      };
    }),
  }));
  // The bumps at (x, z), before the edges fade to flat. Repeats every period
  // sideways.
  const at = (x, z) => {
    let h = 0;
    for (const kind of kinds) {
      const rms = Math.max(0, x - kind.start) * kind.growth;
      if (!rms) continue;
      let sum = 0;
      for (const w of kind.waves)
        sum += Math.sin(w.kx * x + w.kz * z + w.phase);
      // 8 unit sine waves have an rms of 2.
      h += (rms * sum) / 2;
    }
    return h * Math.min(1, Math.max(0, (x1 - x) / 1.5));
  };
  const heights = new Float32Array((nx + 1) * (nz + 1));
  for (let i = 0; i <= nx; i++) {
    const x = x0 + i * cell;
    for (let j = 0; j <= nz; j++) {
      const z = z0 + j * cell;
      const side = Math.min(1, Math.max(0, (z1 - Math.abs(z)) / 1));
      heights[i * (nz + 1) + j] = at(x, z) * side;
    }
  }
  return {nx, nz, heights, at};
};

// Height of the ground under (x, z). Each grid cell is two flat triangles
// split along the same diagonal Rapier uses, so the creatures feel exactly the
// ground the physics has. (Blending the four corners smoothly was up to 9cm
// off on the sharper bumps.)
export const groundHeight = (terrain, x, z) => {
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
  // Flat ground all around the strip. Without it, creatures that wandered
  // off the strip's edge fell forever.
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

// ---------- Body plan ----------

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// A gene of about -1..1 mapped onto lo..hi.
const span = (lo, hi, gene) => lo + ((hi - lo) * (clamp(gene, -1, 1) + 1)) / 2;

// Turn genes into sizes in meters.
export const bodyPlan = (genome) => {
  const torso = {
    hx: span(0.2, 0.55, genome.torso.length),
    hy: span(0.05, 0.1, genome.torso.height),
    hz: span(0.1, 0.22, genome.torso.width),
  };
  const segment = (s) => ({
    length: span(0.12, 0.4, s.length),
    radius: span(0.028, 0.06, s.thickness),
    bend: s.bend >= 0 ? 1 : -1,
  });
  return {
    torso,
    clockHz: 1.5 * 2 ** clamp(genome.clock, -1, 1),
    pairs: genome.pairs.map((pair) => ({
      x: clamp(pair.at, -1, 1) * torso.hx * 0.9,
      segments: pair.segments.map(segment),
      wiring: pair,
    })),
    tail: genome.tail && {
      segments: genome.tail.segments.map(segment),
      wiring: genome.tail,
    },
  };
};

// Every joint is a hinge that swings forward and back (about z). A leg's top
// joint is a hip; the ones below are knees, which bend one way or the other.
// Brain outputs are centered on a standing pose with knees slightly bent.
const AXIS = {x: 0, y: 0, z: 1};
const HIP = {min: -1.2, max: 1.2, rest: 0, swing: 1};
const KNEE_BACK = {min: -2.2, max: 0.2, rest: -0.4, swing: 1};
const KNEE_FORWARD = {min: -0.2, max: 2.2, rest: 0.4, swing: 1};
const TAIL = {min: -1, max: 1, rest: 0, swing: 0.8};
const SEGMENT_NAMES = ['hip', 'knee', 'ankle'];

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
    const legLength = (pair) =>
      pair.segments.reduce((sum, s) => sum + s.length, 0) +
      pair.segments.at(-1).radius;
    const longest = Math.max(0, ...plan.pairs.map(legLength));
    const torsoY = groundHeight(terrain, 0, z) + longest + torso.hy + 0.03;

    this.bodies = [];
    this.colliders = [];
    this.shapes = []; // for drawing: {kind: 'box', hx, hy, hz} or a capsule
    this.joints = [];
    this.feet = [];

    const addBody = (x, y, bz, shape, density) => {
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, bz),
      );
      const collider =
        shape.kind === 'box'
          ? RAPIER.ColliderDesc.cuboid(shape.hx, shape.hy, shape.hz)
          : RAPIER.ColliderDesc.capsule(shape.half, shape.radius);
      // Tail segments lie along x. Turning the collider, not the body, keeps
      // every body's frame lined up with the torso's, so joint angles start
      // at zero.
      if (shape.horizontal) {
        collider.setRotation({w: Math.SQRT1_2, x: 0, y: 0, z: Math.SQRT1_2});
      }
      const created = world.createCollider(
        collider
          .setDensity(density)
          .setFriction(1)
          .setCollisionGroups(creatureGroups),
        body,
      );
      this.colliders.push(created);
      this.bodies.push(body);
      this.shapes.push(shape);
      return body;
    };
    const addJoint = (parent, child, pivot, type, wiring, name) => {
      const p = parent.translation();
      const c = child.translation();
      const joint = world.createImpulseJoint(
        RAPIER.JointData.revolute(
          {x: pivot.x - p.x, y: pivot.y - p.y, z: pivot.z - p.z},
          {x: pivot.x - c.x, y: pivot.y - c.y, z: pivot.z - c.z},
          AXIS,
        ),
        parent,
        child,
        true,
      );
      joint.setLimits(type.min, type.max);
      this.joints.push({
        joint,
        parent: this.bodies.indexOf(parent),
        child: this.bodies.indexOf(child),
        axis: AXIS,
        wiring,
        name,
        ...type,
      });
    };

    this.torso = addBody(0, torsoY, z, {kind: 'box', ...torso}, TORSO_DENSITY);
    plan.pairs.forEach((pair, p) => {
      for (const [side, label] of [
        [1, 'L'],
        [-1, 'R'],
      ]) {
        const wiring = side > 0 ? pair.wiring.left : pair.wiring.right;
        let parent = this.torso;
        let pivot = {x: pair.x, y: torsoY - torso.hy, z: z + side * torso.hz};
        pair.segments.forEach((seg, k) => {
          const body = addBody(
            pivot.x,
            pivot.y - seg.length / 2,
            pivot.z,
            {kind: 'capsule', half: seg.length / 2, radius: seg.radius},
            LEG_DENSITY,
          );
          const type = k ? (seg.bend < 0 ? KNEE_BACK : KNEE_FORWARD) : HIP;
          addJoint(
            parent,
            body,
            pivot,
            type,
            wiring.joints[k],
            `${p + 1}${label} ${SEGMENT_NAMES[k]}`,
          );
          parent = body;
          pivot = {...pivot, y: pivot.y - seg.length};
        });
        const last = pair.segments.at(-1);
        this.feet.push({
          body: this.bodies.indexOf(parent),
          offset: {x: 0, y: -last.length / 2, z: 0},
          radius: last.radius,
          wiring: wiring.foot,
          name: `${p + 1}${label} foot`,
        });
      }
    });
    if (plan.tail) {
      let parent = this.torso;
      let pivot = {x: -torso.hx, y: torsoY, z};
      plan.tail.segments.forEach((seg, k) => {
        const body = addBody(
          pivot.x - seg.length / 2,
          pivot.y,
          pivot.z,
          {
            kind: 'capsule',
            half: seg.length / 2,
            radius: seg.radius,
            horizontal: true,
          },
          LEG_DENSITY,
        );
        addJoint(
          parent,
          body,
          pivot,
          TAIL,
          plan.tail.wiring.joints[k],
          `tail ${k + 1}`,
        );
        parent = body;
        pivot = {...pivot, x: pivot.x - seg.length};
      });
    }

    const limbs = this.bodies.slice(1).reduce((s, b) => s + b.mass(), 0);
    this.colliders[0].setMass(Math.max(limbs, 2));

    // Motors are stronger for heavier bodies on fewer legs, so a stubby
    // biped and a big octopod can both hold themselves up.
    const mass = (this.mass = this.bodies.reduce((s, b) => s + b.mass(), 0));
    const legs = Math.max(2, plan.pairs.length * 2);
    this.strength = clamp(mass / legs / BASE_LOAD, 0.5, 5);
    for (const j of this.joints) {
      j.joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      j.joint.setMotorMaxForce(MOTOR_MAX_TORQUE * this.strength);
      j.joint.configureMotorPosition(
        j.rest,
        MOTOR_STIFFNESS * this.strength,
        MOTOR_DAMPING * this.strength,
      );
    }

    // The brain's input weights, gathered from each leg's wiring into one
    // matrix: one row per hidden neuron, one column per sense.
    const J = this.joints.length;
    const F = this.feet.length;
    const inputs = J + F + BODY_SENSES;
    this.numInputs = inputs;
    this.weightsIn = new Float32Array(HIDDEN * inputs);
    for (let h = 0; h < HIDDEN; h++) {
      const row = h * inputs;
      this.joints.forEach((j, c) => (this.weightsIn[row + c] = j.wiring.in[h]));
      this.feet.forEach((f, c) => (this.weightsIn[row + J + c] = f.wiring[h]));
      for (let k = 0; k < BODY_SENSES; k++) {
        this.weightsIn[row + J + F + k] = genome.body[h * BODY_SENSES + k];
      }
    }
    this.memory = genome.memory;

    this.startX = this.torso.translation().x;
    this.steps = 0;
    this.uprightSteps = 0;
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

  footClearance(foot) {
    const {p, q} = this.poses[foot.body];
    const o = rotate(q, foot.offset);
    const x = p.x + o.x;
    const z = p.z + o.z;
    return p.y + o.y - foot.radius - groundHeight(this.terrain, x, z);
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
  }

  // Run the brain and point each joint's motor at the angle it chooses. The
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
    const {strength} = this;
    this.joints.forEach((j, o) => {
      const w = j.wiring.out;
      let sum = w[HIDDEN];
      for (let h = 0; h < HIDDEN; h++) sum += w[h] * hidden[h];
      this.outputs[o] = Math.tanh(sum);
      j.joint.configureMotorPosition(
        j.rest + j.swing * this.outputs[o],
        MOTOR_STIFFNESS * strength,
        MOTOR_DAMPING * strength,
      );
    });
  }

  // Sense and think; call before each world.step(). Nothing ends early: a
  // creature that falls over keeps trying, and may get back up or find a
  // way to scoot along on the ground.
  act() {
    this.sense();
    this.think();
    this.steps++;
    if (!this.down) this.uprightSteps++;
  }

  // Tipped more than 60°.
  get down() {
    return this.up < 0.5;
  }

  // How far forward it has gotten, in meters.
  distance() {
    return this.torso.translation().x - this.startX;
  }

  remove() {
    for (const body of this.bodies) this.world.removeRigidBody(body);
  }
}

// A creature's score is how far forward it got, however it got there, plus
// a bonus for each second it spent upright. Falling never ends a run, so a
// creature can get back up and carry on. Without the bonus, flipping over and
// scooting along on its back won every time (champions upright about 6% of
// the time, 5.7-5.9m after 100 generations); with it they walk (upright
// 99-100%, 4.8-9.4m). A bonus of 0.1 wasn't enough, and counting only distance
// gained while upright didn't help either.
export const UPRIGHT_BONUS = 0.3; // per second upright

export const score = (creature) =>
  creature.distance() + UPRIGHT_BONUS * creature.uprightSteps * DT;

// Run one creature for a whole episode. Each try gets a fresh world (about 0.14ms to build),
// which makes scores exactly repeatable; reusing one world let runs differ by
// up to a centimeter.
export const evaluate = (RAPIER, terrain, genome) => {
  const world = createWorld(RAPIER, terrain);
  const creature = new Creature(RAPIER, world, genome, terrain);
  for (let i = 0; i < EPISODE_STEPS; i++) {
    creature.act();
    world.step();
  }
  const fitness = score(creature);
  world.free();
  return {fitness, seconds: EPISODE_STEPS * DT};
};
