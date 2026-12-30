// Draws the scarf stitch by stitch from pattern.js. Each stitch is a few tubes
// of yarn (yarn.js) bent along with the fabric (surface.js). Light comes from a
// window and the room: every pass lights the scene from one random direction
// with real shadows, and the passes are averaged.
import * as THREE from 'three';
import {chart, stitches, fringe, WIDTH, GAUGE} from './pattern.js';
import {tubes, fibers, stitchCurves, stitchTypes} from './yarn.js';
import {scenes, hookGeometry} from './working.js';
import {STEP, makeGrid, frameAt, formGeometry, drape} from './surface.js';

const params = new URLSearchParams(location.search);
const number = (name, or) => +(params.get(name) ?? or);
const view = params.get('view') ?? 'flat';
const canvasWidth = number('w', 1200);
const canvasHeight = number('h', 800);
const passes = number('passes', 64);
const pairs = number('pairs', chart.length); // how much has been crocheted
const stop = number('stop', 0); // the last row is worked up to this stitch
const from = number('from', 0); // draw only the pairs of rows from here
const to = number('to', Infinity); // to here
const video = params.has('video'); // video.js draws the frames
const finished = pairs === chart.length && !params.has('unfinished');

const seededRandom = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
let random = seededRandom(12345);

const stitchWidth = 1 / GAUGE.stitches;
const rowHeight = 1 / GAUGE.rows;
const width = WIDTH * stitchWidth;
const length = chart.length * 2 * rowHeight;
const BORDER = 0.18; // height of one border round
const YARN_RADIUS = 0.056;

const yarnColors = {
  cream: '#e6d8bb',
  rust: '#8f3a1c',
  mustard: '#bf8420',
  olive: '#5a5f2c',
};
const linear = Object.fromEntries(
  Object.entries(yarnColors).map(([k, v]) => [k, new THREE.Color(v)]),
);

// Every stitch: where its bottom left corner is on the fabric, which way is up
// for it, whether it was made from the wrong side, and its yarn.
const placed = Object.fromEntries(stitchTypes.map((t) => [t, []]));
const place = (type, u, v, up, flip, color, order) =>
  placed[type].push({u, v, up, flip, color: linear[color], order});

// `order` counts the stitches in the order they're made, starting with the
// chain. Right-side rows go from right to left.
chart.slice(0, pairs).forEach(({color}, i) => {
  if (i < from || i >= to) return;
  for (const wrongSide of [0, 1]) {
    if (wrongSide && i === pairs - 1 && params.has('halfPair')) continue;
    const lastRow =
      i === pairs - 1 && (wrongSide || params.has('halfPair')) && stop;
    for (let x = 0; x < WIDTH; x++) {
      // right-side rows go from right to left
      if (lastRow && (wrongSide ? x + 1 > stop : x + 1 < stop)) continue;
      const type = stitches[i][x];
      place(
        type === 'mdc' && wrongSide ? 'sc' : type,
        x * stitchWidth - width / 2,
        (2 * i + wrongSide) * rowHeight - length / 2,
        [0, 1],
        wrongSide,
        color,
        WIDTH * (1 + 2 * i + wrongSide) + (wrongSide ? x : WIDTH - 1 - x),
      );
    }
  }
});

// the starting chain, under the first row
for (let x = 0; x < WIDTH; x++) {
  const u = x * stitchWidth - width / 2;
  place(
    'ch',
    u,
    -length / 2 - 0.85 * rowHeight,
    [0, 1],
    0,
    'cream',
    from ? Infinity : x,
  );
}

export const ROWS_DONE = WIDTH * (1 + 2 * chart.length);
export const BORDER_ROUNDS = [566, 574];
if (finished) {
  // Where a border stitch comes in its round: from the top right corner to the
  // left, then down, along the bottom and back up
  const around = (u, v, round) => {
    const w = width / 2 + BORDER;
    const l = length / 2 + BORDER;
    const [along, side] =
      Math.abs(v) / l > 1 - 0.1 / l && Math.abs(v) - l > Math.abs(u) - w
        ? v > 0
          ? [(w - u) / (2 * w), 0]
          : [(u + w) / (2 * w), 2]
        : u < 0
          ? [(l - v) / (2 * l), 1]
          : [(v + l) / (2 * l), 3];
    return ROWS_DONE + round * 566 + 141.5 * (side + Math.min(along, 0.999));
  };
  ['cream', 'rust'].forEach((color, round) => {
    const out = round * BORDER;
    const placeEdge = (u, v, up) =>
      place('sc', u, v, up, 0, color, around(u, v, round));
    const edge = (count, from, to, up) => {
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        // the stitch's corner is half a stitch back from its middle
        placeEdge(
          from[0] + (to[0] - from[0]) * t - (up[1] * stitchWidth) / 2,
          from[1] + (to[1] - from[1]) * t + (up[0] * stitchWidth) / 2,
          up,
        );
      }
    };
    const U = width / 2 + out - 0.02;
    const V = length / 2 + out - 0.02;
    edge(242, [U, V - out], [U, -V + out], [1, 0]);
    edge(242, [-U, -V + out], [-U, V - out], [-1, 0]);
    edge(WIDTH, [-U + out, V], [U - out, V], [0, 1]);
    edge(WIDTH, [U - out, -V], [-U + out, -V], [0, -1]);
    for (const su of [-1, 1]) {
      for (const sv of [-1, 1]) {
        for (let i = 0; i < 3 + round * 2; i++) {
          const a = ((i + 0.5) / (3 + round * 2)) * (Math.PI / 2);
          const up = [su * Math.cos(a), sv * Math.sin(a)];
          placeEdge(
            su * (width / 2 - 0.02) + up[0] * out - (up[1] * stitchWidth) / 2,
            sv * (length / 2 - 0.02) + up[1] * out + (up[0] * stitchWidth) / 2,
            up,
          );
        }
      }
    }
  });
}

const fabricWidth = width + (finished ? 4 * BORDER : 0);
const fabricLength = length + (finished ? 4 * BORDER : 0);
const grid =
  view === 'worn'
    ? drape(fabricWidth, 58)
    : makeGrid(fabricWidth, fabricLength, (u, v) => [
        u + 0.05 * Math.sin(v * 0.9) + 0.03 * Math.sin(v * 2.3 + 1),
        v + 0.03 * Math.sin(u * 1.1),
        0.1 +
          0.05 * Math.sin(u * 0.8 + v * 0.35) * Math.sin(v * 0.55) +
          0.03 * Math.sin(v * 1.7 - u),
      ]);

const renderer = new THREE.WebGLRenderer({preserveDrawingBuffer: true});
renderer.setPixelRatio(1);
renderer.setSize(canvasWidth, canvasHeight);
renderer.autoClear = false;
document.body.append(renderer.domElement);

const gridTexture = new THREE.DataTexture(
  grid.points,
  grid.nu,
  grid.nv,
  THREE.RGBAFormat,
  THREE.FloatType,
);
gridTexture.needsUpdate = true;

const shared = {
  uGrid: {value: gridTexture},
  uGridSize: {value: new THREE.Vector2(grid.nu, grid.nv)},
  uStep: {value: STEP},
  uRadius: {value: YARN_RADIUS},
  uStitch: {value: stitchWidth},
  uLightMatrix: {value: new THREE.Matrix4()},
  uLight: {value: new THREE.Vector3()},
  uLightColor: {value: new THREE.Color()},
  uShadow: {value: null},
  uPass: {value: 0},
  uSky: {value: view === 'worn' ? 1 : 0},
};

const vertexShader = /* glsl */ `
  precision highp float;
  in vec3 aCenter, aDir;
  in vec4 aCoord;
  #ifdef ON_FABRIC
    in vec4 iPlace; // u, v, and which way is up
    in vec3 iColor;
    in vec2 iFlipSeed;
    uniform sampler2D uGrid;
    uniform vec2 uGridSize;
    uniform float uStep, uStitch;
  #else
    in vec3 aColor;
  #endif
  uniform float uRadius;
  uniform mat4 uLightMatrix;
  out vec3 vNormal, vColor, vWorld, vAlong;
  out vec4 vCoord, vShadow;
  out float vSeed;

  #ifdef ON_FABRIC
    vec4 weights(float f) {
      float g = 1. - f;
      return vec4(g * g * g, 3. * f * f * f - 6. * f * f + 4.,
        3. * g * g * g - 6. * g * g + 4., f * f * f) / 6.;
    }
    vec4 slopes(float f) {
      float g = 1. - f;
      return vec4(-g * g, 3. * f * f - 4. * f, -3. * g * g + 4. * g, f * f) / 2.;
    }
    vec3 surface(vec2 uv, out vec3 tu, out vec3 tv) {
      vec2 p = uv / uStep + (uGridSize - 1.) / 2.;
      vec2 cell = clamp(floor(p), vec2(1), uGridSize - 3.);
      vec2 f = p - cell;
      vec4 wu = weights(f.x), wv = weights(f.y);
      vec4 su = slopes(f.x), sv = slopes(f.y);
      vec3 sum = vec3(0);
      tu = tv = vec3(0);
      for (int b = 0; b < 4; b++) {
        for (int a = 0; a < 4; a++) {
          vec3 q = texelFetch(uGrid, ivec2(cell) + ivec2(a - 1, b - 1), 0).xyz;
          sum += q * wu[a] * wv[b];
          tu += q * su[a] * wv[b];
          tv += q * wu[a] * sv[b];
        }
      }
      return sum;
    }
  #endif

  void main() {
    #ifdef ON_FABRIC
      vec3 c = aCenter, d = aDir;
      float seed = iFlipSeed.y;
      if (iFlipSeed.x > .5) {
        c = vec3(uStitch - c.x, c.y, -c.z);
        d = vec3(-d.x, d.y, -d.z);
      }
      // nobody's tension is perfect
      float tilt = (seed - .5) * .1;
      c.xy += tilt * vec2(-c.y, c.x - uStitch / 2.);
      c.z *= .92 + .16 * fract(seed * 7.);
      vec2 up = iPlace.zw, right = vec2(up.y, -up.x);
      vec3 tu, tv;
      vec3 base = surface(iPlace.xy + right * c.x + up * c.y, tu, tv);
      vec3 n = normalize(cross(tu, tv));
      tu = normalize(tu);
      tv = normalize(tv - tu * dot(tu, tv));
      vec2 dUV = right * d.x + up * d.y;
      vec3 center = base + n * c.z;
      vNormal = tu * dUV.x + tv * dUV.y + n * d.z;
      vColor = iColor;
      vSeed = seed;
    #else
      vec3 center = aCenter;
      vNormal = aDir;
      vColor = aColor;
      vSeed = fract(aCoord.z * .37);
    #endif
    vCoord = aCoord;
    float r = uRadius;
    #ifdef YARN
      // four plies twisted together
      r *= 1. + .07 * cos(4. * aCoord.y + aCoord.x * 26. + vSeed * 6.);
      r *= mix(.6, 1., smoothstep(0., .12, aCoord.w));
    #endif
    #ifdef SOLID
      r = 0.;
    #endif
    vWorld = center + vNormal * r;
    vShadow = uLightMatrix * vec4(vWorld + normalize(vNormal) * .012, 1.);
    #ifdef DEPTH
      gl_Position = uLightMatrix * vec4(vWorld, 1.);
    #else
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
    #endif
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  in vec3 vNormal, vColor, vWorld;
  in vec4 vCoord, vShadow;
  in float vSeed;
  uniform sampler2D uShadow;
  uniform vec3 uLight, uLightColor;
  uniform float uPass, uSky;
  out vec4 outColor;

  float hash(vec3 p) {
    p = fract(p * vec3(.1031, .1030, .0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    vec2 e = vec2(0, 1);
    return mix(
      mix(mix(hash(i), hash(i + e.yxx), f.x),
        mix(hash(i + e.xyx), hash(i + e.yyx), f.x), f.y),
      mix(mix(hash(i + e.xxy), hash(i + e.yxy), f.x),
        mix(hash(i + e.xyy), hash(i + e.yyy), f.x), f.y), f.z);
  }

  void main() {
    #ifdef DEPTH
      outColor = vec4(gl_FragCoord.z);
    #else
      vec3 n = normalize(vNormal);
      vec3 toEye = normalize(cameraPosition - vWorld);
      vec3 color = vColor;
      float wrap = 0.;
      #ifdef YARN
        float twist = 4. * vCoord.y + vCoord.x * 26. + vSeed * 6.;
        float groove = .5 + .5 * cos(twist);
        // fine fibers running along each ply
        float fuzz = .6 * noise(vec3(vCoord.y * 14. + vCoord.x * 90., vCoord.x * 26., vSeed * 90.))
          + .4 * noise(vWorld * 150.);
        color *= mix(.7, 1.05, smoothstep(0., .6, groove)) * (.7 + .6 * fuzz);
        color *= .94 + .12 * vSeed;
        n = normalize(n + 1.1 * (vec3(fuzz, noise(vWorld * 130. + 9.), noise(vWorld * 130. + 40.)) - .5));
        wrap = .45;
      #endif
      #ifdef FIBER
        if (hash(vec3(gl_FragCoord.xy, uPass + vCoord.w * 50.)) > .3) discard;
        n = normalize(n + uLight * .6);
        color = mix(color, vec3(1), .04);
        wrap = .5;
      #endif
      #ifdef SOLID
        #ifdef METAL
          vec3 h = normalize(uLight + toEye);
          color = color * .75 + vec3(.5) * pow(max(0., dot(n, h)), 40.);
        #elif defined(FORM)
          float weave = noise(vWorld * vec3(38, 30, 38)) + noise(vWorld * 90.);
          color *= .9 + .1 * weave;
        #else
          color *= .97 + .03 * noise(vWorld * 1.5) + .02 * noise(vWorld * 60.);
        #endif
      #endif
      float lit = max(0., (dot(n, uLight) + wrap) / (1. + wrap));
      vec3 s = vShadow.xyz * .5 + .5;
      float open = 0.;
      if (all(greaterThan(s, vec3(0))) && all(lessThan(s, vec3(1)))) {
        open = texture(uShadow, s.xy).r > s.z - .0004 ? 1. : 0.;
      } else open = 1.;
      vec3 light = uLightColor * lit * open;
      #ifdef YARN
        // the soft bright rim wool gets from its halo
        light *= 1. + .8 * pow(1. - max(0., dot(n, toEye)), 3.);
      #endif
      // a little light that has bounced around
      outColor = vec4(color * (light + .05), 1);
    #endif
  }
`;

const scene = new THREE.Scene();
const materials = {};
const material = (defines) =>
  (materials[Object.keys(defines)] ??= new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: vertexShader.replace('precision highp float;', ''),
    fragmentShader: fragmentShader.replace('precision highp float;', ''),
    uniforms: shared,
    defines,
    side: THREE.DoubleSide,
  }));
const addMesh = (geometry, defines, lines = false) => {
  const mesh = new (lines ? THREE.LineSegments : THREE.Mesh)(geometry);
  mesh.frustumCulled = false;
  mesh.userData = {
    color: material(defines),
    depth: material({...defines, DEPTH: 1}),
    lines,
  };
  scene.add(mesh);
  return mesh;
};

const baseGeometry = ({center, dir, coord, index}, geometry) => {
  const set = (name, data, size) =>
    geometry.setAttribute(
      name,
      new THREE.BufferAttribute(new Float32Array(data), size),
    );
  set('position', center, 3);
  set('aCenter', center, 3);
  set('aDir', dir, 3);
  set('aCoord', coord, 4);
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  return geometry;
};

const close = number('detail', 1);
for (const type of stitchTypes) {
  const list = placed[type];
  if (video) list.sort((a, b) => a.order - b.order);
  if (!list.length) continue;
  const paths = stitchCurves(type, stitchWidth, rowHeight);
  const shapes = [
    [
      tubes(paths, {
        segments: Math.round(10 * close),
        sides: Math.round(8 * close),
      }),
      {YARN: 1},
      false,
    ],
    [fibers(paths, 45 * close, random), {FIBER: 1}, true],
  ];
  const seeds = list.map(random);
  for (const [shape, defines, lines] of shapes) {
    const geometry = baseGeometry(shape, new THREE.InstancedBufferGeometry());
    geometry.instanceCount = list.length;
    const set = (name, size, f) =>
      geometry.setAttribute(
        name,
        new THREE.InstancedBufferAttribute(
          new Float32Array(list.flatMap(f)),
          size,
        ),
      );
    set('iPlace', 4, (s) => [s.u, s.v, ...s.up]);
    set('iColor', 3, (s) => s.color.toArray());
    set('iFlipSeed', 2, (s, i) => [s.flip, seeds[i]]);
    addMesh(geometry, {...defines, ON_FABRIC: 1}, lines).userData.list = list;
  }
}

// Yarn that isn't part of a stitch
const addYarn = (paths, colors, seeded = random) =>
  [
    [tubes(paths, {segments: 60, sides: 12}), {YARN: 1}, false],
    [fibers(paths, 60, seeded), {FIBER: 1}, true],
  ].map(([shape, defines, lines]) => {
    const geometry = baseGeometry(shape, new THREE.BufferGeometry());
    const color = [];
    for (let i = 2; i < shape.coord.length; i += 4)
      color.push(...colors[shape.coord[i]].toArray());
    geometry.setAttribute(
      'aColor',
      new THREE.BufferAttribute(new Float32Array(color), 3),
    );
    return addMesh(geometry, defines, lines);
  });

// Fringe: four strands each, folded through the edge.
const fringes = [];
if (finished) {
  let paths = [];
  let colors = [];
  const down = new THREE.Vector3(0, -1, 0);
  for (const end of [-1, 1]) {
    for (let i = 0; i < fringe.length; i++) {
      const u = (i / (fringe.length - 1) - 0.5) * (width + 3 * BORDER);
      const v = end * (length / 2 + 2 * BORDER);
      const {p, across, along, out} = frameAt(grid, u, v);
      const away = along.multiplyScalar(end);
      const at = (a, b, c) =>
        p
          .clone()
          .addScaledVector(across, a)
          .addScaledVector(away, b)
          .addScaledVector(out, c);
      const color = linear[fringe[i]];
      // the knot: a bar across, holding down the strands
      for (const [b, c] of [
        [0.05, 0.13],
        [0.13, 0.13],
      ]) {
        paths.push([
          at(-0.13, b - 0.02, -0.02),
          at(-0.09, b, c * 0.8),
          at(0, b + 0.01, c + 0.03),
          at(0.09, b, c * 0.8),
          at(0.13, b - 0.02, -0.02),
        ]);
        colors.push(color);
      }
      const lean = (random() - 0.5) * 0.12;
      for (let s = 0; s < 4; s++) {
        const side = (s - 1.5) * 0.055;
        const path = [
          at(side * 0.7, -0.22, 0.02),
          at(side * 0.9, -0.12, 0.13),
          at(side, 0.1, 0.09),
        ];
        const spread = side * 2.2 + lean;
        const wave = random() * 6;
        for (let k = 1; k <= 10; k++) {
          const t = (k / 10) * (4.75 + 0.3 * (s % 2) + 0.15 * random());
          const wobble = 0.05 * Math.sin(t * 2.2 + wave);
          const q = at(
            side + spread * Math.sqrt(t) * 0.6 + wobble,
            0.12 + (view === 'worn' ? 0 : t),
            view === 'worn' ? 0.05 : 0.05 - Math.min(t, 1) * 0.02,
          );
          if (view === 'worn') {
            q.addScaledVector(down, t);
            q.z += 0.03 * Math.sin(t * 1.7 + wave * 2) + (s % 2) * 0.05;
          } else q.z = Math.max(q.z, 0.06 + (s % 2) * 0.02);
          path.push(q);
        }
        paths.push(path);
        colors.push(color);
      }
      if (video) {
        fringes.push(addYarn(paths, colors));
        paths = [];
        colors = [];
      }
    }
  }
  if (!video) addYarn(paths, colors);
}

const addSolid = ({position, index}, color, defines = {}) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(position), 3),
  );
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.setAttribute('aCenter', geometry.attributes.position);
  geometry.setAttribute('aDir', geometry.attributes.normal);
  const n = position.length / 3;
  geometry.setAttribute(
    'aCoord',
    new THREE.BufferAttribute(new Float32Array(n * 4), 4),
  );
  const c = new THREE.Color(color);
  geometry.setAttribute(
    'aColor',
    new THREE.BufferAttribute(
      new Float32Array(Array(n).fill(c.toArray()).flat()),
      3,
    ),
  );
  return addMesh(geometry, {SOLID: 1, ...defines});
};

// The hook and loose yarn, as working.js describes them
const facing = params.has('wrongSide') ? -1 : 1;
export const spot = {
  // which way the work goes: 1 if the last stitch made is a higher number
  side: facing,
  turn: (x, y, z) => new THREE.Vector3(x * facing, y, z * facing),
  at: (stitch, row, z) => {
    const u = (stitch - (WIDTH + 1) / 2) * stitchWidth;
    const v = row * rowHeight - length / 2;
    const {p, out} = frameAt(grid, u, v);
    return p.addScaledVector(out, z * facing);
  },
};
let loose = [];
const setLoose = ({strands = [], hook}) => {
  for (const mesh of loose) {
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  loose = strands.length
    ? addYarn(
        strands.map(([, path]) => path),
        strands.map(([color]) => linear[color]),
        seededRandom(5),
      )
    : [];
  if (hook) loose.push(addSolid(hookGeometry(hook), '#5d7f86', {METAL: 1}));
};
if (params.has('scene')) setLoose(scenes[params.get('scene')](spot));

const backdrop = params.get('backdrop') ?? '#d9cfc0';
const quad = (corners) => ({
  position: corners.flat(),
  index: facing < 0 && video ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3],
});
const S = 400;
const deep = params.has('scene') || params.has('deep');
const floor = (deep ? -0.35 : -0.06) * (video ? facing : 1);
if (view === 'worn') {
  addSolid(formGeometry(), '#d8c8ac', {FORM: 1});
  addSolid(
    quad([
      [-S, -S, -16],
      [S, -S, -16],
      [S, S, -16],
      [-S, S, -16],
    ]),
    backdrop,
  );
} else {
  addSolid(
    quad([
      [-S, -S, floor],
      [S, -S, floor],
      [S, S, floor],
      [-S, S, floor],
    ]),
    backdrop,
  );
}

// Camera: aimed at (x, y) in inches, showing `tall` inches from top to bottom.
const fov = 14;
const target = new THREE.Vector3();
const camera = new THREE.PerspectiveCamera(fov, canvasWidth / canvasHeight);
const aim = ({x = 0, y = 0, tall = 10, tilt = 0, turn = 0}) => {
  const distance = tall / 2 / Math.tan((fov / 2) * (Math.PI / 180));
  const a = tilt * (Math.PI / 180);
  const b = turn * (Math.PI / 180);
  target.set(x, y, 0);
  camera.near = distance * 0.3;
  camera.far = distance * 4 + 100;
  camera.updateProjectionMatrix();
  camera.up.set(0, 1, 0);
  if (params.has('sideways')) camera.up.set(1, 0, 0);
  if (params.has('upsideDown')) camera.up.set(0, -1, 0);
  camera.position
    .set(
      Math.sin(b) * Math.cos(a),
      -Math.sin(a),
      Math.cos(b) * Math.cos(a) * facing,
    )
    .multiplyScalar(distance)
    .add(target);
  camera.lookAt(target);
};
const tall = number('tall', 10);
aim(
  Object.fromEntries(
    ['x', 'y', 'tall', 'tilt', 'turn']
      .filter((k) => params.has(k))
      .map((k) => [k, number(k)]),
  ),
);
if (params.has('wrongSide') && !video) scene.children.at(-1).visible = false;

const renderScene = (kind, cam) => {
  scene.traverse((o) => {
    if (o.userData[kind]) o.material = o.userData[kind];
    if (o.userData.lines && !o.userData.hidden)
      o.visible = kind === 'color' && !params.has('noFuzz');
  });
  renderer.render(scene, cam);
};

const floatTarget = (w, h, depthBuffer, options) =>
  new THREE.WebGLRenderTarget(w, h, {
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer,
    ...options,
  });
const SHADOW = number('shadow', 4096);
const shadowTarget = floatTarget(SHADOW, SHADOW, true, {
  format: THREE.RedFormat,
});
const passTarget = floatTarget(canvasWidth, canvasHeight, true);
const sumTarget = floatTarget(canvasWidth, canvasHeight, false);

const screen = (fragment, blending, uniforms) => {
  const material = new THREE.ShaderMaterial({
    vertexShader: 'void main() {gl_Position = vec4(position.xy, 0., 1.);}',
    fragmentShader: fragment,
    uniforms,
    blending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
  });
  const s = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  s.add(mesh);
  return s;
};
const addPass = screen(
  `uniform sampler2D t; void main() {gl_FragColor = texelFetch(t, ivec2(gl_FragCoord.xy), 0);}`,
  THREE.CustomBlending,
  {t: {value: passTarget.texture}},
);
const develop = screen(
  /* glsl */ `
    uniform sampler2D t;
    uniform float passes, exposure;
    void main() {
      vec3 c = texelFetch(t, ivec2(gl_FragCoord.xy), 0).rgb / passes * exposure;
      // bright parts ease toward white instead of clipping
      c = mix(c, 1. - exp(-(c - .6) / .4) * .4 , step(.6, c));
      c = clamp(c, 0., 1.);
      gl_FragColor = vec4(mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)), 1);
    }`,
  THREE.NoBlending,
  {
    t: {value: sumTarget.texture},
    passes: {value: passes},
    exposure: {value: number('exposure', 0.86)},
  },
);

// The part of the world that shadows have to cover.
const reach = number(
  'reach',
  view === 'worn' ? 28 : tall * 0.75 * Math.max(1, canvasWidth / canvasHeight),
);
const middle = view === 'worn' ? new THREE.Vector3(0, -12, 0) : target;
const lightCamera = new THREE.OrthographicCamera(
  -reach,
  reach,
  reach,
  -reach,
  0,
  200,
);

// The window: up and to the left, a little in front.
const windowDirection = (
  view === 'worn'
    ? new THREE.Vector3(-0.62, 0.55, 0.62)
    : new THREE.Vector3(-0.62, 0.45, 0.5)
).normalize();
if (params.has('wrongSide')) windowDirection.z *= -1;
if (params.has('sideways')) windowDirection.set(0.5, 0.6, 0.5).normalize();
const room =
  view === 'worn'
    ? new THREE.Vector3(0, 0.45, 0.9)
    : new THREE.Vector3(0, 0, params.has('wrongSide') ? -1 : 1);
room.normalize();

const onSphere = () => {
  const z = random() * 2 - 1;
  const a = random() * 2 * Math.PI;
  const r = Math.sqrt(1 - z * z);
  return new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), z);
};

const black = new THREE.Color(0);
const drawPass = (i) => {
  const fromWindow = i % 2 === 0;
  const direction = fromWindow
    ? windowDirection.clone().addScaledVector(onSphere(), 0.16).normalize()
    : room.clone().addScaledVector(onSphere(), 0.98).normalize();
  shared.uLight.value.copy(direction);
  // each light gets half the passes, so it's twice as bright in each
  shared.uLightColor.value
    .setRGB(...(fromWindow ? [1.0, 0.94, 0.85] : [0.92, 0.96, 1.0]))
    .multiplyScalar(2 * (fromWindow ? 1.05 : 0.62));
  shared.uPass.value = i;
  lightCamera.up.set(0.3, 1, 0.2);
  lightCamera.position.copy(middle).addScaledVector(direction, 100);
  lightCamera.lookAt(middle);
  lightCamera.updateMatrixWorld();
  shared.uLightMatrix.value.multiplyMatrices(
    lightCamera.projectionMatrix,
    lightCamera.matrixWorldInverse,
  );
  shared.uShadow.value = null;
  renderer.setRenderTarget(shadowTarget);
  renderer.setClearColor(0xffffff, 1);
  renderer.clear();
  renderScene('depth', camera);

  shared.uShadow.value = shadowTarget.texture;
  camera.setViewOffset(
    canvasWidth,
    canvasHeight,
    random(),
    random(),
    canvasWidth,
    canvasHeight,
  );
  renderer.setRenderTarget(passTarget);
  renderer.setClearColor(new THREE.Color(backdrop), 1);
  renderer.clear();
  renderScene('color', camera);

  renderer.setRenderTarget(sumTarget);
  if (i === 0) {
    renderer.setClearColor(black, 0);
    renderer.clear();
  }
  renderer.render(addPass, camera);
};

const show = (count) => {
  renderer.setRenderTarget(null);
  develop.children[0].material.uniforms.passes.value = count;
  renderer.render(develop, camera);
};
if (!video) {
  let pass = 0;
  const frame = () => {
    drawPass(pass++);
    if (pass % 16 === 0 || pass === passes) show(pass);
    if (pass < passes) requestAnimationFrame(frame);
    else window.done = true;
  };
  frame();
}

// One frame of a video: where the camera is, how many stitches and fringes have
// been made, and the hook and loose yarn. The light is the same every time, so
// nothing flickers.
export const canvas = renderer.domElement;
export const drawFrame = ({made = Infinity, fringed = Infinity, ...frame}) => {
  random = seededRandom(1);
  aim(frame);
  for (const {userData, geometry} of scene.children)
    if (userData.list) {
      const next = userData.list.findIndex((s) => s.order >= made);
      geometry.instanceCount = next < 0 ? userData.list.length : next;
    }
  fringes.forEach((meshes, i) =>
    meshes.forEach((m) => {
      m.userData.hidden = i >= fringed;
      m.visible = !m.userData.hidden;
    }),
  );
  setLoose(frame);
  for (let i = 0; i < passes; i++) drawPass(i);
  show(passes);
};
