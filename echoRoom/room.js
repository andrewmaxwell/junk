import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.21/+esm';

// The room solve.py found, and the mic's path through it.
// solve.py's frame: left tweeter at the origin, right tweeter on +x, z up. The room is a level
// box turned by box.yaw. The echoes can't tell the room from its upside-down mirror image, so
// which of the two horizontal planes is the floor is a guess: the one nearer 1 m below the
// tweeters (a desk's height). "swap floor and ceiling" flips it.

const info = document.querySelector('#info');
const names = await (await fetch('runs/solved.json')).json(); // runs solve.py has been run on
const params = {run: names.at(-1), swap: false, play: true, speed: 4};

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(devicePixelRatio);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111111);
const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(2, 5, 3);
scene.add(sun);

let group = null;
let solved = null;
let mic = null;
let path = [];
let clock = 0;

const gui = new GUI();
gui.add(params, 'run', names).onChange(load);
const swapCtl = gui
  .add(params, 'swap')
  .name('swap floor and ceiling')
  .onChange(build);
gui.add(params, 'play');
gui.add(params, 'speed', 1, 20, 1).name('playback speed');

async function load() {
  solved = await (await fetch(`runs/${params.run}.solve.json`)).json();
  const {floor, ceiling} = solved.box;
  params.swap = Math.abs(ceiling - 1) < Math.abs(floor - 1);
  swapCtl.updateDisplay();
  build();
}

function build() {
  if (group) scene.remove(group);
  group = new THREE.Group();
  scene.add(group);
  const box = solved.box;
  const s = params.swap ? -1 : 1; // mirror top for bottom
  const floor = params.swap ? box.ceiling : box.floor;
  const ceiling = params.swap ? box.floor : box.ceiling;
  // solve frame (x, y, z up) to three.js (x, up, z): a proper rotation, so nothing is mirrored
  const toWorld = ([x, y, z]) => new THREE.Vector3(x, s * z, -y);

  // the room: axes along the walls' normals
  const w = box.walls;
  const n0 = [Math.cos(box.yaw), Math.sin(box.yaw), 0];
  const n1 = [-Math.sin(box.yaw), Math.cos(box.yaw), 0];
  const along = (n, a) => n.map((v) => v * a);
  const add = (...vs) => vs.reduce((a, b) => a.map((v, i) => v + b[i]));
  const center = add(
    along(n0, (w[0] - w[2]) / 2),
    along(n1, (w[1] - w[3]) / 2),
    [0, 0, (box.ceiling - box.floor) / 2],
  );
  const basis = new THREE.Matrix4().makeBasis(
    toWorld(n0),
    toWorld([0, 0, 1]),
    toWorld(n1),
  );
  const geo = new THREE.BoxGeometry(
    w[0] + w[2],
    box.floor + box.ceiling,
    w[1] + w[3],
  );
  geo.applyMatrix4(basis);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({color: 0x88aacc}),
  );
  edges.position.copy(toWorld(center));
  group.add(edges);
  const floorGeo = new THREE.PlaneGeometry(w[0] + w[2], w[1] + w[3]);
  floorGeo.rotateX(Math.PI / 2);
  floorGeo.applyMatrix4(basis);
  const floorMesh = new THREE.Mesh(
    floorGeo,
    new THREE.MeshStandardMaterial({color: 0x334455, side: THREE.DoubleSide}),
  );
  floorMesh.position.copy(toWorld(center));
  floorMesh.position.y = -floor;
  group.add(floorMesh);

  // speakers
  for (const at of solved.sources || [
    [0, 0, 0],
    [solved.spacing, 0, 0],
  ]) {
    const spk = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.17, 0.1),
      new THREE.MeshStandardMaterial({color: 0xdddddd}),
    );
    spk.position.copy(toWorld(at));
    spk.position.y -= 0.03;
    group.add(spk);
  }

  // the mic's path, coloured from blue (start) to orange (end)
  path = solved.pos.map(toWorld);
  const line = new THREE.BufferGeometry().setFromPoints(path);
  const col = new Float32Array(path.length * 3);
  path.forEach((_, i) => {
    const c = new THREE.Color().setHSL(
      0.6 - (0.55 * i) / path.length,
      0.9,
      0.55,
    );
    col.set([c.r, c.g, c.b], i * 3);
  });
  line.setAttribute('color', new THREE.BufferAttribute(col, 3));
  group.add(
    new THREE.Line(line, new THREE.LineBasicMaterial({vertexColors: true})),
  );
  mic = new THREE.Mesh(
    new THREE.SphereGeometry(0.04),
    new THREE.MeshStandardMaterial({color: 0xffffff, emissive: 0x444444}),
  );
  group.add(mic);

  const m = (v) => `${v.toFixed(2)} m`;
  const str = Object.fromEntries(solved.walls.map((x) => [x.name, x.strength]));
  const sure = (name) => `(${str[name]}×)`;
  info.innerHTML =
    `${solved.name}: room about ${m(w[0] + w[2])} × ${m(w[1] + w[3])}, ${m(floor + ceiling)} high\n` +
    `floor ${m(floor)} below the tweeters ${sure(params.swap ? 'ceiling' : 'floor')}, ` +
    `ceiling ${m(ceiling)} above ${sure(params.swap ? 'floor' : 'ceiling')}\n` +
    `walls turned ${((box.yaw * 180) / Math.PI).toFixed(0)}° from the speaker line, ` +
    `${w.map((v, k) => `${m(v)} ${sure(`wall ${k + 1}`)}`).join(', ')} away\n` +
    `(× = how much better than a typical distance the echoes fit; under 2 is shaky)\n` +
    `<a href="./">echo tracks</a>`;

  const c = toWorld(center);
  controls.target.copy(c);
  camera.position.set(c.x + 4, c.y + 3.5, c.z + 4);
  controls.update();
  clock = 0;
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = (now - last) / 1000;
  last = now;
  if (mic && path.length) {
    if (params.play) clock += dt * params.speed;
    const t0 = solved.t[0];
    const span = solved.t.at(-1) - t0;
    const t = t0 + (clock % span);
    const i = Math.max(
      0,
      solved.t.findIndex((v) => v >= t),
    );
    mic.position.copy(path[i]);
  }
  controls.update();
  renderer.render(scene, camera);
});

load();
