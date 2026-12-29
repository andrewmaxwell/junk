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
