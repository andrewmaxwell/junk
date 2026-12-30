// The hook and loose yarn in the lesson pictures: a stitch caught halfway.
// Each scene gets `at(stitch, row, z)`, a spot on the fabric, where row 2 is
// the top edge of the second row and z is inches toward the viewer, and
// `turn(x, y, z)`, a direction as the viewer sees it. It returns strands of
// yarn, and where the hook's tip is and which way its handle goes.

const HOOK_RADIUS = 0.098; // a 5 mm hook
const AROUND = HOOK_RADIUS + 0.056; // the middle of yarn wrapped on the hook

// Points around the shaft, `along` inches from the tip. 0 degrees faces the
// viewer and 90 is to one side.
const wrap = (hook, along, angles, slant = 0.05) => {
  const {side, front} = axes(hook);
  return angles.map((degrees, i) => {
    const a = degrees * (Math.PI / 180);
    return hook.tip
      .clone()
      .addScaledVector(hook.handle, along + slant * (i / angles.length - 0.5))
      .addScaledVector(side, AROUND * Math.sin(a))
      .addScaledVector(front, AROUND * Math.cos(a));
  });
};
const axes = ({handle, viewer}) => {
  const side = handle.clone().cross(viewer).normalize();
  return {side, front: side.clone().cross(handle).normalize()};
};

const over = [-125, -80, -40, 0, 40, 80, 125];

export const scenes = {
  // about to pick up the skipped stitch, with the yarn already over
  insert: ({at, turn}) => {
    const handle = turn(0.42, 0.78, 0.48).normalize();
    const hook = {
      handle,
      viewer: turn(0, 0, 1),
      tip: at(15, 1.72, 0.06).addScaledVector(handle, -0.26),
    };
    return {
      hook,
      strands: [
        // the top of the skipped stitch, stretched around the hook
        [
          'cream',
          [
            at(14.2, 1.95, 0.0),
            at(14.6, 2.05, 0.2),
            at(15.15, 2.15, 0.31),
            at(15.72, 2.05, 0.2),
            at(15.9, 1.95, 0.0),
          ],
        ],
        [
          'cream',
          [
            at(15.75, 4.95, 0.0),
            ...wrap(hook, 1.13, over),
            at(15.95, 5.0, -0.02),
          ],
        ],
        [
          'cream',
          [
            at(15.9, 4.9, -0.1),
            ...wrap(hook, 0.97, [170, 120, 80, 40, 0, -40, -80, -120]),
            at(13.6, 5.6, 0.12),
            at(11.6, 5.7, 0.1),
            at(8, 5.2, 0.1),
          ],
        ],
      ],
    };
  },
  // the loop pulled up in front of the chains
  pull: ({at, turn}) => {
    const handle = turn(0.86, 0.42, 0.28).normalize();
    const hook = {
      handle,
      viewer: turn(0, 0, 1),
      tip: at(13.9, 4.75, 0.26),
    };
    return {
      hook,
      strands: [
        [
          'cream',
          [
            at(14.85, 1.75, -0.03),
            at(14.75, 2.3, 0.12),
            at(14.7, 3.6, 0.14),
            ...wrap(hook, 0.42, over),
            at(15.25, 3.6, 0.13),
            at(15.2, 2.3, 0.12),
            at(15.1, 1.75, -0.03),
          ],
        ],
        [
          'cream',
          [
            at(15.7, 4.85, -0.06),
            ...wrap(hook, 0.58, over),
            at(15.85, 4.8, -0.06),
          ],
        ],
        [
          'cream',
          [
            at(15.75, 4.95, 0.0),
            ...wrap(hook, 0.73, over),
            at(15.95, 5.0, -0.02),
          ],
        ],
      ],
    };
  },
  // the last sc of a wrong-side row, seen from the wrong side
  change: ({at, turn}) => {
    const handle = turn(0.88, 0.36, 0.3).normalize();
    const hook = {
      handle,
      viewer: turn(0, 0, 1),
      tip: at(37.9, 2.05, 0.2),
    };
    return {
      hook,
      strands: [
        [
          'cream',
          [
            at(37.15, 0.85, -0.03),
            at(37.2, 1.2, 0.1),
            ...wrap(hook, 0.42, over),
            at(36.85, 1.2, 0.1),
            at(36.9, 0.85, -0.03),
          ],
        ],
        [
          'cream',
          [
            at(36.6, 1.95, 0.0),
            ...wrap(hook, 0.57, over),
            at(36.4, 1.95, -0.02),
          ],
        ],
        [
          'cream',
          [
            at(37.2, 0.95, -0.08),
            at(37.75, 0.9, -0.04),
            at(38.3, 0.2, 0),
            at(38.5, -1.2, 0),
            at(38.3, -4, 0),
          ],
        ],
        [
          'rust',
          [
            at(39.6, -4, 0.05),
            at(39.5, -0.5, 0.05),
            at(39.1, 1.2, 0.05),
            ...wrap(hook, 0.2, [-120, -80, -40, 0, 40, 80, 120]),
            at(37.9, 0.9, 0.2),
            at(37.4, -0.6, 0.15),
            at(37.5, -4, 0.05),
          ],
        ],
      ],
    };
  },
  // the color that's resting, climbing the edge
  carry: ({at}) => {
    const climb = (row) => [
      at(37.1, row - 0.3, 0.0),
      at(37.6, row - 0.1, 0.06),
      at(37.98, row + 0.45, 0.08),
      at(38.0, row + 1.4, 0.08),
      at(37.7, row + 2.05, 0.06),
      at(37.1, row + 2.3, 0.0),
    ];
    return {
      strands: [
        ['cream', climb(2)],
        ['rust', climb(4)],
        ['cream', climb(6)],
        [
          'rust',
          [
            at(37.1, 7.7, 0.0),
            at(37.6, 7.9, 0.08),
            at(38.3, 7.6, 0.08),
            at(39.1, 6.2, 0.0),
            at(39.5, 3.5, 0.0),
            at(39.3, -3, 0.0),
          ],
        ],
        [
          'cream',
          [
            at(37.1, 9.7, 0.0),
            at(37.6, 9.95, 0.08),
            at(38.7, 9.8, 0.08),
            at(40.0, 8.2, 0.0),
            at(40.6, 5, 0.0),
            at(40.4, -3, 0.0),
          ],
        ],
      ],
    };
  },
};

// A crochet hook: a rounded head, a throat cut into it, then the shaft.
export const hookGeometry = ({tip, handle, viewer}, long = 6) => {
  const {side, front} = axes({handle, viewer});
  // turn the throat partly to one side so its shape shows
  const open = side.clone().multiplyScalar(-0.75).addScaledVector(front, 0.66);
  const across = open.clone().cross(handle).normalize();
  const R = HOOK_RADIUS;
  const position = [];
  const index = [];
  const steps = [];
  for (let s = 0; s < 0.6; s += 0.006) steps.push(s);
  for (let s = 0.6; s <= long; s += 0.2) steps.push(s);
  const around = 40;
  const smooth = (a, b, x) => {
    const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
  };
  steps.forEach((s, i) => {
    const radius = s < 0.11 ? R * Math.sqrt(1 - (1 - s / 0.11) ** 2) : R;
    // how far out the hook goes on its open side
    const cut =
      R - 0.115 * smooth(0.125, 0.165, s) * (1 - smooth(0.2, 0.46, s));
    for (let j = 0; j < around; j++) {
      const a = (j / around) * 2 * Math.PI;
      const p = tip
        .clone()
        .addScaledVector(handle, s)
        .addScaledVector(open, Math.min(radius * Math.cos(a), cut))
        .addScaledVector(across, radius * Math.sin(a));
      position.push(p.x, p.y, p.z);
      if (i) {
        const b = i * around + j;
        const c = i * around + ((j + 1) % around);
        index.push(b - around, b, c - around, b, c, c - around);
      }
    }
  });
  return {position, index};
};

// How far t is from a to b, easing in and out.
export const ease = (a, b, t) => {
  const s = Math.min(Math.max((t - a) / (b - a), 0), 1);
  return s * s * (3 - 2 * s);
};
const mix = (a, b, t) => a + (b - a) * t;

// When each part of a stitch happens, from 0 to 1. `done` is when it looks
// finished.
const timing = {
  mdc: {over: [0.02, 0.14], down: [0.14, 0.32], up: [0.4, 0.56], done: 0.86},
  sc: {down: [0, 0.3], up: [0.38, 0.6], done: 0.8},
  ch: {done: 0.6},
};
export const isDone = (type, f) => f >= timing[type].done;

// The hook and yarn partway (f, from 0 to 1) through a stitch at x, whose top
// will be the top of `row`. The loop on the hook starts at the last stitch and
// ends at this one, so stitches run together.
export const makeStitch = ({at, turn, side}, {x, row, type, f}) => {
  const {over: yo, down, up} = timing[type];
  const long = type === 'mdc';
  const last = x + side; // the stitch before this one, to the viewer's right
  const wound = yo ? ease(...yo, f) : 0;
  const pulled = up ? ease(...up, f) : 0;
  const dive = down ? ease(...down, f) - pulled : 0;
  const first = long ? ease(0.6, 0.73, f) : 0; // through 2 loops
  const final = long
    ? ease(0.77, 0.9, f)
    : type === 'sc'
      ? ease(0.66, 0.84, f)
      : ease(0.25, 0.65, f);
  const move = long ? ease(0.8, 1, f) : ease(type === 'sc' ? 0.7 : 0.2, 1, f);

  const at0 = mix(last, x, move);
  const deep = long ? row - 3.25 : row - 1.25;
  const inside = turn(0.42, 0.78, 0.48).normalize();
  const handle = turn(0.86, 0.42, 0.28).normalize().lerp(inside, dive);
  handle.normalize();
  const tip = at(at0 - 1.5 * side, row - 0.2, 0.24)
    .lerp(at(x, deep, 0.06).addScaledVector(inside, -0.26), dive)
    // swing out in front of the fabric on the way, and tug on each pull
    .addScaledVector(turn(0, 0, 1), 0.6 * dive * (1 - dive))
    .addScaledVector(handle, 0.12 * Math.sin(Math.PI * first))
    .addScaledVector(handle, 0.12 * Math.sin(Math.PI * final));
  const hook = {tip, handle, viewer: turn(0, 0, 1)};

  const slide = dive * (long ? 0.62 : 0.2);
  const loop = (left, right, along, grip = 1, to) => [
    ...left,
    ...wrap(hook, along, over).map((p) => (to ? p.lerp(to, 1 - grip) : p)),
    ...right,
  ];
  const top = at(x, row, 0.05);
  const strands = [];
  if (!isDone(type, f)) {
    // the loop that was already on the hook
    strands.push(
      loop(
        [at(last - 0.25 * side, row - 0.05, 0)],
        [at(last - 0.05 * side, row, -0.02)],
        0.42 + slide + 0.15 * (wound + pulled - first),
        1 - final,
        top,
      ),
    );
    if (wound > 0 && first < 1)
      strands.push(
        loop(
          [at(last - 0.3 * side, row - 0.15, -0.08)],
          [at(last - 0.15 * side, row - 0.2, -0.08)],
          0.42 + slide + 0.15 * pulled,
          first ? 1 - first : wound,
          first ? at(x, row - 0.55, 0.13) : at(last - side, row + 0.3, -0.1),
        ),
      );
    // the loop pulled up from below
    if (pulled > 0) {
      const leg = (s) => {
        const u = x + 0.17 * s * side;
        return long
          ? [
              at(x + 0.08 * s * side, deep, -0.03),
              at(u, row - 2.7, 0.12),
              at(u, row - 1.4, 0.14),
            ]
          : [at(x + 0.08 * s * side, deep, -0.03), at(u, row - 0.8, 0.08)];
      };
      strands.push(
        loop(
          leg(-1),
          leg(1).reverse(),
          mix(0.18, 0.42, pulled),
          1 - (long ? first : final),
          long ? at(x, row - 0.55, 0.13) : top,
        ),
      );
    }
    if (first > 0)
      strands.push(
        loop(
          [at(x - 0.12 * side, row - 0.6, 0.1)],
          [at(x + 0.12 * side, row - 0.6, 0.1)],
          mix(0.18, 0.42, first),
          1 - final,
          top,
        ),
      );
  }
  // the new loop, pulled through the others
  if (final > 0)
    strands.push(
      loop(
        [at(x - 0.25 * side, row - 0.05, 0)],
        [at(x - 0.05 * side, row, -0.02)],
        mix(0.18, 0.42, ease(0, 1, final)),
      ),
    );
  // the yarn from the ball
  strands.push([
    at(at0 - 0.1 * side, row - 0.2, -0.12),
    at(at0 - 1.3 * side, row + 0.1, -0.1),
    at(at0 - 4 * side, row + 0.8, 0.04),
    at(at0 - 9 * side, row + 1, 0.06),
    at(at0 - 20 * side, row + 0.4, 0.06),
  ]);
  // the stitch it goes into, stretched around the hook
  const open = down ? ease(0.55, 1, dive) : 0;
  const arch = (s, up, z) => at(x + s * side, deep + up, z * open);
  const mouth = open > 0 && [
    arch(-0.85, 0.25, 0),
    arch(-0.42, 0.35, 0.2),
    arch(0.13, 0.45, 0.31),
    arch(0.68, 0.35, 0.2),
    arch(0.9, 0.25, 0),
  ];
  return {hook, strands, mouth};
};

// Changing color in the last sc of a wrong-side row, from 0 to 1
export const changeColor = (spot, t) => {
  const {hook, strands} = scenes.change(spot);
  const {at} = spot;
  const laid = ease(0.15, 0.4, t);
  const pulled = ease(0.55, 0.8, t);
  hook.tip.addScaledVector(hook.handle, 0.3 * pulled);
  const top = at(37, 2, 0.05);
  const [, , waiting, [, rust]] = strands;
  const wound = wrap(hook, mix(0.2, 0.42, pulled), over);
  const tail = rust.slice(-3);
  const ball = rust.slice(0, 3);
  // pulling through takes the two cream loops off the hook
  const cream = strands.slice(0, 2).map(([color, path]) => {
    const roots = path.length - over.length;
    const start = Math.floor(roots / 2);
    return [
      color,
      path.map((p, i) =>
        i < start || i >= start + over.length
          ? p
          : p
              .clone()
              .addScaledVector(hook.handle, 0.3 * pulled)
              .lerp(top, pulled),
      ),
    ];
  });
  return {
    hook,
    strands: [
      ...cream,
      waiting,
      [
        'rust',
        [
          ...ball,
          ...wound.map((p, i) =>
            p.lerp(at(38.6 - 0.1 * i, 0.4, 0.3), 1 - laid),
          ),
          ...(pulled > 0.5 ? [at(37.1, 1.9, 0.12)] : [tail[0]]),
          ...tail.slice(1),
        ],
      ],
    ],
  };
};
