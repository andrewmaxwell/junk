// The original artwork, converted from the strings in orig/shoot.java. Each shape is a list of filled
// polygons, bottom one first. Coordinates are relative to the point the shape turns around, and a
// length of UNIT is drawn as long as the size passed to drawShape. Polygons without a color take
// the one passed in, which is how one penguin comes in four colors.
const UNIT = 285;

export const penguin = [
  {
    color: '#ffba00',
    path: new Path2D('M61 62L84 66L103 77L74 86L43 87L23 68Z'),
  },
  {
    color: '#ffba00',
    path: new Path2D('M-51 62L-74 66L-93 77L-64 86L-33 87L-13 68Z'),
  },
  {
    color: '#000000',
    path: new Path2D(
      'M-3 -195L-31 -187L-54 -168L-70 -133L-80 -104L-101 -69L-112 -17L-110 -7L-98 -8L-90 -24L-91 16L-85 40L-70 57L-49 68L-24 73L2 74L30 74L58 70L72 63L83 55L93 34L95 17L92 -31L101 -16L111 -18L116 -24L98 -71L73 -107L64 -138L48 -170L25 -189Z',
    ),
  },
  {
    path: new Path2D(
      'M4 65L-19 63L-39 57L-55 49L-67 39L-75 24L-78 9L-77 -21L-67 -65L-55 -100L-58 -116L-57 -133L-51 -150L-43 -163L-34 -167L-26 -166L-15 -151L-7 -121L10 -120L14 -150L21 -166L31 -168L38 -165L47 -151L53 -139L53 -122L51 -107L70 -60L81 -18L83 17L72 40L62 51L50 58L25 63Z',
    ),
  },
  {
    color: '#ffba00',
    path: new Path2D('M-28 -121L1 -125L31 -123L26 -115L3 -105L-17 -113Z'),
  },
  {color: '#000000', path: new Path2D('M21 -129L34 -129L27 -139Z')},
  {color: '#000000', path: new Path2D('M-31 -129L-18 -129L-25 -139Z')},
];

export const star = [
  {
    color: '#000000',
    path: new Path2D(
      'M9 -138L-19 -60L-15 8L-152 13L-73 39L-6 32L5 166L26 97L18 20L152 15L77 -9L9 -2Z',
    ),
  },
  {
    path: new Path2D(
      'M9 -138L-11 -59L-5 10L-93 -6L-179 -12L-152 13L-70 26L-5 20L-15 107L-12 189L5 166L15 94L7 18L87 31L175 40L152 15L78 -1L6 9L23 -66L33 -162Z',
    ),
  },
  {
    color: '#dedede',
    path: new Path2D('M7 -32L-4 9L-48 10L-6 20L-3 59L7 18L47 16L8 6Z'),
  },
];

export const ninja = [
  {
    color: '#000000',
    path: new Path2D(
      'M-12 -48L-6 -64L12 -67L26 -54L33 -16L46 -7L58 6L115 39L177 2L152 20L115 65L63 40L68 59L91 78L132 121L161 130L216 165L248 187L248 197L242 206L208 178L143 158L133 150L104 143L66 113L-23 118L-14 178L-10 187L-13 194L-67 194L-73 184L-32 177L-51 120L-54 102L-50 93L-38 87L22 78L1 31L-3 8L-6 -25Z',
    ),
  },
  {
    color: '#3e3e3e',
    path: new Path2D(
      'M-12 -48L-6 -64L12 -67L26 -54L19 -43L1 -34L4 -27L25 -33L24 -18L15 -10L0 -18L7 8L25 -1L35 -12L58 6L115 39L144 9L142 -7L147 -15L150 -2L169 -23L177 2L161 18L150 24L114 58L46 28L31 38L19 40L39 46L59 64L90 84L132 121L162 134L216 165L248 187L248 197L242 206L208 178L148 155L135 147L107 138L66 102L-30 114L-14 178L-10 187L-13 194L-37 189L-66 193L-73 184L-25 174L-47 118L-47 103L-38 87L30 80L5 30L-5 -6L-6 -25Z',
    ),
  },
  {color: '#ffffff', path: new Path2D('M16 -39L23 -43L23 -35Z')},
  {color: '#ffffff', path: new Path2D('M0 -35L7 -39L7 -31Z')},
];

export const arm = [
  {color: '#000000', path: new Path2D('M-4 9L4 17L62 24L141 8L149.3 11.9Z')},
  {
    color: '#3e3e3e',
    path: new Path2D(
      'M-6 -5.8L-14 -3L-13 8L-7 13L5.3 16L49.6 17.8L64.2 20.7L123.8 13.3L151 12L156.1 -7.6L129.4 -0.2L130.9 -8.8L119.6 2.5L68.4 0.2L57.8 2.8L45.9 -0.8Z',
    ),
  },
];

export const bomb1 = [
  {
    color: '#6a6a6a',
    path: new Path2D(
      'M-32 -158L-25 -166L-7 -172L11 -170L24 -167L29 -161L17 -147L-21 -146Z',
    ),
  },
  {
    color: '#414141',
    path: new Path2D(
      'M-36 -131L-78 -114L-116 -84L-141 -39L-151 24L-138 79L-103 126L-54 157L5 167L59 155L107 125L129 98L145 61L150 23L149 -3L143 -30L119 -80L81 -112L35 -131L30 -161L15 -154L-17 -153L-33 -158Z',
    ),
  },
  {
    color: '#6a6a6a',
    path: new Path2D(
      'M-129 62L-138 14L-133 -36L-121 -60L-108 -78L-87 -96L-64 -111L-46 -117L-32 -119L-12 -113L11 -115L-3 -91L-37 -78L-65 -56L-88 -29L-111 14L-115 52L-104 108Z',
    ),
  },
  {
    color: '#6a6a6a',
    path: new Path2D('M12 154L56 144L98 115L128 74L139 25L111 70L70 117Z'),
  },
  {
    color: '#e7d1af',
    path: new Path2D('M-11 -161L3 -159L13 -163L9 -192L-9 -191Z'),
  },
  {
    color: '#fcff9b',
    path: new Path2D(
      'M0 -190L-49 -172L-13 -197L-66 -204L-12 -209L-52 -250L-4 -214L14 -264L9 -211L57 -213L13 -198L52 -173Z',
    ),
  },
];

export const bomb2 = [
  {
    color: '#6a6a6a',
    path: new Path2D(
      'M-32 -158L-25 -166L-7 -172L11 -170L24 -167L29 -161L17 -147L-21 -146Z',
    ),
  },
  {
    color: '#414141',
    path: new Path2D(
      'M-36 -131L-78 -114L-116 -84L-141 -39L-151 24L-138 79L-103 126L-54 157L5 167L59 155L107 125L129 98L145 61L150 23L149 -3L143 -30L119 -80L81 -112L35 -131L30 -161L15 -154L-17 -153L-33 -158Z',
    ),
  },
  {
    color: '#6a6a6a',
    path: new Path2D(
      'M-129 62L-138 14L-133 -36L-121 -60L-108 -78L-87 -96L-64 -111L-46 -117L-32 -119L-12 -113L11 -115L-3 -91L-37 -78L-65 -56L-88 -29L-111 14L-115 52L-104 108Z',
    ),
  },
  {
    color: '#6a6a6a',
    path: new Path2D('M12 154L56 144L98 115L128 74L139 25L111 70L70 117Z'),
  },
  {
    color: '#e7d1af',
    path: new Path2D('M-11 -161L3 -159L13 -163L9 -192L-9 -191Z'),
  },
  {
    color: '#fcff9b',
    path: new Path2D(
      'M1 -187L-34 -161L-12 -194L-65 -186L-13 -203L-64 -236L-7 -211L-12 -262L7 -211L54 -236L11 -201L65 -194L17 -192L44 -165Z',
    ),
  },
];

export const surface = [
  {
    color: '#b3caed',
    path: new Path2D(
      'M41.1 -6.4L51.6 -91L5.9 -177.6L17.3 -275.5L10.7 -440.1L36.4 -510.5L38.3 -406.8L83 -346.9L78.2 -215.6L134.3 -87.2L204.7 -50.1L517.6 -19.7L375.9 -0.7L261.8 -7.3L157.2 6Z',
    ),
  },
];

export const drawShape = (ctx, shape, x, y, size, angle = 0, color) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size / UNIT, size / UNIT);
  for (const polygon of shape) {
    ctx.fillStyle = polygon.color ?? color;
    ctx.fill(polygon.path, 'evenodd'); // the rule Java fills polygons with
  }
  ctx.restore();
};
