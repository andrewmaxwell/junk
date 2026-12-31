// The rules and physics of Penguin Popper, with no drawing, input or sound in here.
//
// Nothing chases the ninja. In fact the ninja pushes penguins away, but new ones keep squeezing in
// from the edges and shoving the others, until the crowd is packed tightly enough to trample him.

// 16:9 with the status bar, and the same area as the original's 800 by 580, so it takes just as many
// penguins to fill it.
export const WIDTH = 928;
export const HEIGHT = 502;
export const RADIUS = 25; // of penguins, stars and bombs
export const NINJA = {x: WIDTH / 2, y: HEIGHT / 2};
export const COLORS = 4;

// The original ran at 50 frames a second at best, and shoving happens once a frame, so stepping at
// exactly that rate gives the same feel on any screen.
export const STEP = 1 / 50;

export const MAX_HEALTH = 100;
const TRAMPLE_DAMAGE = 50; // health per second, for each penguin touching the ninja
const TOUCHING = 2 * RADIUS;

const NINJA_REPULSION = 1e6;
const FRICTION = 0.5;
const MAX_SPEED = 312.5;
const BOUNCE = 0.5;

const SPAWN_RATE = 1; // penguins per second at the start
const SPAWN_GROWTH = 0.03; // and how much that goes up every second
export const MISS_PENALTY = 12; // penguins that show up when a star hits nothing of its color

// How many penguins have shown up by some time, not counting the ones that misses bring. So this is
// also the most points anyone could have.
export const penguinsBy = (time) =>
  SPAWN_RATE * time + (SPAWN_GROWTH * time ** 2) / 2;

const ENTRY_MARGIN = 2 * RADIUS; // new penguins start behind walls this far outside the real ones
const ENTRY_SPEED = 30; // how fast those walls close in, and how hard they nudge

const WADDLE_SPEED = 0.75;
const WADDLE_ANGLE = 0.1;
const STANDING_STILL = 5; // penguins moving slower than this don't waddle

const THROW_SPEED = 600;
const THROW_LIFE = 0.8; // seconds a star or bomb flies before giving up
const SPIN_SPEED = 20;
const ARM_SPEED = 25;
export const HAND_DISTANCE = 1.5 * RADIUS;

const POP_DELAY = 0.1; // between a penguin being hit and popping, which makes chains ripple
const POP_REACH = 2.5 * RADIUS; // how close same-colored penguins have to be to join a chain
const BLAST_RADIUS = 10 * RADIUS;

const START_BOMBS = 3;
const COMBO_POPS = 10; // popping this many within COMBO_TIME earns a bomb
const COMBO_TIME = 1;
const BOMB_DROP_TIME = 0.5; // how long a new bomb takes to fall into the status bar

const MAX_PARTICLES = 500;
const PARTICLE_RADIUS = 8;
const PARTICLE_SPEED = 500;
const PARTICLE_GRAVITY = 1000;
const PARTICLE_SHRINK = 1.2;

const randomColor = () => Math.floor(Math.random() * COLORS);

const makeBody = (type, color, x, y, vx = 0, vy = 0) => ({
  type, // 'penguin', 'star' or 'bomb'
  color,
  x,
  y,
  vx,
  vy,
  angle: 0,
  previous: {x, y, angle: 0}, // a step ago, to draw smooth motion between steps
  margin: 0, // how far outside the walls it may be
  waddle: 1, // which way it's leaning
  life: THROW_LIFE, // seconds left, once it's thrown or popping
  popping: false,
  chain: null, // the chain it's popping in, or for a star, the one it starts
  dead: false,
});

export class Game {
  // playSound is called with 'swoosh', 'pop' or 'explode'
  constructor(playSound) {
    this.playSound = playSound;
    this.bodies = [];
    this.particles = [];
    this.health = MAX_HEALTH;
    this.time = 0;
    this.bombs = START_BOMBS;
    this.bombReady = false; // whether the next throw is a bomb
    this.bombDrop = 0; // seconds until the newest bomb lands in the status bar
    this.starColor = randomColor();
    this.aim = 0;
    this.throwing = false;
    this.armAngle = 0;
    this.spawnDue = 0;
    this.recentPops = []; // when each one happened
    this.popped = 0; // the score
    this.biggestChain = 0;
    this.hits = 0; // stars that popped something
    this.misses = []; // where and when each of the others gave up
  }

  get over() {
    return this.health <= 0;
  }

  // from 0 to 1, or NaN if no star has landed yet
  get accuracy() {
    return this.hits / (this.hits + this.misses.length);
  }

  throw() {
    this.throwing = true;
  }

  toggleBomb() {
    this.bombReady = !this.bombReady && this.bombs > 0;
  }

  // Penguins and particles keep going after the game is over, as the backdrop for the final score.
  step() {
    this.moveBodies();
    this.collide();
    for (const body of this.bodies) this.age(body);
    for (const body of this.bodies) this.hitWalls(body);
    this.bodies = this.bodies.filter((b) => !b.dead);
    this.moveParticles();
    if (this.over) return;
    this.time += STEP;
    this.bombDrop = Math.max(0, this.bombDrop - STEP);
    this.swingArm();
    this.trample();
    this.spawn();
  }

  moveBodies() {
    for (const body of this.bodies) {
      const {x, y, angle} = body;
      body.previous = {x, y, angle};
      body.x += body.vx * STEP;
      body.y += body.vy * STEP;
      if (body.type === 'penguin') this.pushFromNinja(body);
      else body.angle += SPIN_SPEED * STEP;
    }
  }

  pushFromNinja(penguin) {
    const speed = Math.hypot(penguin.vx, penguin.vy);
    if (speed > STANDING_STILL) {
      penguin.angle += penguin.waddle * WADDLE_SPEED * STEP;
      if (Math.abs(penguin.angle) > WADDLE_ANGLE) {
        penguin.angle = penguin.waddle * WADDLE_ANGLE;
        penguin.waddle *= -1;
      }
    } else {
      const lean = Math.abs(penguin.angle) - WADDLE_SPEED * STEP;
      penguin.angle = Math.sign(penguin.angle) * Math.max(0, lean);
    }

    const dx = penguin.x - NINJA.x;
    const dy = penguin.y - NINJA.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const push = (NINJA_REPULSION * STEP) / distance ** 3;
    penguin.vx = penguin.vx * (1 - FRICTION * STEP) + dx * push;
    penguin.vy = penguin.vy * (1 - FRICTION * STEP) + dy * push;

    const tooFast = Math.hypot(penguin.vx, penguin.vy) / MAX_SPEED;
    if (tooFast > 1) {
      penguin.vx /= tooFast;
      penguin.vy /= tooFast;
    }
  }

  // Every pair gets shoved apart twice a step, once from each side, which keeps the crowd firm.
  collide() {
    for (const a of this.bodies) {
      for (const b of this.bodies) {
        if (a === b || b.type === 'bomb' || a.dead) continue;
        // where they're about to be
        const distance = Math.hypot(
          a.x - b.x + (a.vx - b.vx) * STEP,
          a.y - b.y + (a.vy - b.vy) * STEP,
        );
        if (distance >= POP_REACH) continue;
        const touching = distance < TOUCHING;
        const thrown = a.type !== 'penguin' || b.type !== 'penguin';
        const matching = a.type !== 'bomb' && a.color === b.color;

        if (matching && ((thrown && touching) || a.popping || b.popping)) {
          const chain = a.chain ?? b.chain;
          this.startPopping(a, chain);
          this.startPopping(b, chain);
        }
        if (!touching) continue;
        // a star goes straight through penguins of its own color
        if (!(matching && thrown)) this.shove(a, b, distance);
        if (a.type === 'bomb') this.explode(a);
      }
    }
  }

  shove(a, b, distance) {
    if (!distance) return;
    const amount = (RADIUS / distance - 0.5) / 2;
    const dx = (a.x - b.x) * amount;
    const dy = (a.y - b.y) * amount;
    a.x += dx;
    a.y += dy;
    a.vx += dx / STEP;
    a.vy += dy / STEP;
    b.x -= dx;
    b.y -= dy;
    b.vx -= dx / STEP;
    b.vy -= dy / STEP;
  }

  startPopping(body, chain) {
    if (body.popping) return;
    body.popping = true;
    body.chain = chain;
    body.life = POP_DELAY;
  }

  explode(bomb) {
    bomb.dead = true;
    this.playSound('explode');
    this.burst(bomb, 1 / 4);
    for (const body of this.bodies) {
      if (body.type !== 'penguin' || body.dead) continue;
      if (Math.hypot(body.x - bomb.x, body.y - bomb.y) < BLAST_RADIUS)
        this.pop(body);
    }
  }

  pop(penguin) {
    penguin.dead = true;
    if (penguin.counts) this.popped++;
    this.playSound('pop');
    this.burst(penguin, 1 / 11);
  }

  // Counts down whatever is flying or popping.
  age(body) {
    if (body.dead || (body.type === 'penguin' && !body.popping)) return;
    if (body.life > 0) {
      body.life -= STEP;
    } else if (body.type === 'penguin') {
      this.pop(body);
      this.countChain(body.chain);
      this.countCombo();
    } else {
      body.dead = true;
      if (body.type !== 'star') return;
      if (body.popping) this.hits++;
      else this.miss(body);
    }
  }

  miss({x, y}) {
    this.misses.push({x, y, time: this.time});
    for (let i = 0; i < MISS_PENALTY; i++) this.addPenguin(false);
  }

  countChain(chain) {
    chain.size++;
    this.biggestChain = Math.max(this.biggestChain, chain.size);
  }

  // Only pops from stars count. Otherwise one bomb would pay for the next.
  countCombo() {
    this.recentPops = this.recentPops.filter((t) => t > this.time - COMBO_TIME);
    this.recentPops.push(this.time);
    if (this.recentPops.length < COMBO_POPS) return;
    this.recentPops = [];
    this.bombs++;
    this.bombDrop = BOMB_DROP_TIME;
  }

  hitWalls(body) {
    const {margin} = body;
    const minX = RADIUS - margin;
    const maxX = WIDTH - RADIUS + margin;
    const minY = RADIUS - margin;
    const maxY = HEIGHT - RADIUS + margin;
    const wallX = Math.min(maxX, Math.max(minX, body.x));
    const wallY = Math.min(maxY, Math.max(minY, body.y));
    if (body.x !== wallX) {
      body.vx = margin
        ? body.vx + Math.sign(wallX - body.x) * ENTRY_SPEED
        : body.vx * -BOUNCE;
      body.x = wallX;
      if (body.type !== 'penguin') body.life = 0;
    }
    if (body.y !== wallY) {
      body.vy = margin
        ? body.vy + Math.sign(wallY - body.y) * ENTRY_SPEED
        : body.vy * -BOUNCE;
      body.y = wallY;
      if (body.type !== 'penguin') body.life = 0;
    }
    body.margin = Math.max(0, margin - ENTRY_SPEED * STEP);
  }

  swingArm() {
    if (!this.throwing) return;
    this.armAngle += ARM_SPEED * STEP;
    if (this.armAngle < Math.PI) return;
    this.armAngle = 0;
    this.throwing = false;
    this.release();
  }

  release() {
    const x = Math.cos(this.aim);
    const y = Math.sin(this.aim);
    this.bodies.push({
      ...makeBody(
        this.bombReady ? 'bomb' : 'star',
        this.starColor,
        NINJA.x + x * HAND_DISTANCE,
        NINJA.y + y * HAND_DISTANCE,
        x * THROW_SPEED,
        y * THROW_SPEED,
      ),
      chain: {size: 0},
    });
    if (this.bombReady) this.bombs--;
    else this.playSound('swoosh');
    this.bombReady = false;
    // never the same color twice in a row
    this.starColor =
      (this.starColor + 1 + Math.floor(Math.random() * (COLORS - 1))) % COLORS;
  }

  trample() {
    const touching = this.bodies.filter(
      (b) =>
        b.type === 'penguin' &&
        Math.hypot(b.x - NINJA.x, b.y - NINJA.y) < TOUCHING,
    );
    this.health -= touching.length * TRAMPLE_DAMAGE * STEP;
  }

  spawn() {
    this.spawnDue += (SPAWN_RATE + SPAWN_GROWTH * this.time) * STEP;
    for (; this.spawnDue > 0; this.spawnDue--) this.addPenguin();
  }

  // Just outside a random edge. The ones a miss brings don't count toward the score, or else missing
  // on purpose would be the best way to play.
  addPenguin(counts = true) {
    const color = randomColor();
    const edge = Math.floor(Math.random() * 4);
    const along = Math.random();
    const [x, y] = [
      [-RADIUS, along * HEIGHT],
      [WIDTH + RADIUS, along * HEIGHT],
      [along * WIDTH, -RADIUS],
      [along * WIDTH, HEIGHT + RADIUS],
    ][edge];
    this.bodies.push({
      ...makeBody('penguin', color, x, y),
      margin: ENTRY_MARGIN,
      counts,
    });
  }

  // Each burst takes a share of the particles that are left, so a big chain can't run out.
  burst({type, color, x, y}, share) {
    const isBomb = type === 'bomb';
    const count = (MAX_PARTICLES - this.particles.length) * share;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * 2 * Math.PI;
      const speed = Math.random() * PARTICLE_SPEED * (isBomb ? 2 : 1);
      this.particles.push({
        color: isBomb ? 'bomb' : color,
        x,
        y,
        vx: speed * Math.cos(angle),
        vy: speed * Math.sin(angle),
        radius: PARTICLE_RADIUS,
      });
    }
  }

  moveParticles() {
    for (const p of this.particles) {
      p.radius *= 1 - PARTICLE_SHRINK * STEP;
      p.vy += PARTICLE_GRAVITY * STEP;
      p.x += p.vx * STEP;
      p.y += p.vy * STEP;
    }
    this.particles = this.particles.filter(
      ({x, y, radius}) =>
        radius > 0.5 && x > 0 && x < WIDTH && y > 0 && y < HEIGHT,
    );
  }
}
