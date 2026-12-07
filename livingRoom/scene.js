import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

// A layout is stored in its own frame (screen wall at local y = 0); this maps a point into room coordinates.
export const toRoom = (L, x, y) => [
  L.F.O[0] + x * L.F.r[0] + y * L.F.b[0],
  L.F.O[1] + x * L.F.r[1] + y * L.F.b[1],
];

export function createRoomScene(R, selectedLayout) {
  let mode = 'orbit';
  const stage = document.getElementById('stage'),
    renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  stage.prepend(renderer.domElement);
  const scene = new THREE.Scene(),
    cam = new THREE.PerspectiveCamera(50, 1, 1, 3000),
    ctl = new OrbitControls(cam, renderer.domElement);
  ctl.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x303030, 0.75));
  const dl = new THREE.DirectionalLight(0xffffff, 0.55);
  dl.position.set(60, 200, 120);
  scene.add(dl);
  const V = (x, y, z) => new THREE.Vector3(x, z, y);
  let G = new THREE.Group(),
    GR = new THREE.Group(),
    lines = new THREE.Group(),
    reflG = new THREE.Group(),
    walls = [];
  function box(x0, y0, z0, x1, y1, z1, color, o = {}) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(
        Math.abs(x1 - x0) || 0.5,
        Math.abs(z1 - z0) || 0.5,
        Math.abs(y1 - y0) || 0.5,
      ),
      new THREE.MeshStandardMaterial({
        color,
        transparent: o.op != null,
        opacity: o.op ?? 1,
        emissive: o.em || 0,
        roughness: 0.85,
      }),
    );
    m.position.set((x0 + x1) / 2, (z0 + z1) / 2, (y0 + y1) / 2);
    (o.to || G).add(m);
    return m;
  }
  function line(pts, color, to, op = 1) {
    const l = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(
        pts.map((p) => V(p.x, p.y, p.z)),
      ),
      new THREE.LineBasicMaterial({color, transparent: true, opacity: op}),
    );
    (to || G).add(l);
  }
  function buildWalls() {
    const {w: W, d: D, h: H} = R.room,
      t = 3,
      col = 0x3a3d44,
      op = (id) => R.openings.find((o) => o.id === id),
      b = op('doorB'),
      c = op('doorC'),
      w = op('windowD');
    const wall = (side, segs) => {
      const g = new THREE.Group();
      g.userData.side = side;
      for (const s of segs) box(...s, col, {to: g, op: 0.92});
      scene.add(g);
      walls.push(g);
    };
    wall('A', [[0, -t, 0, W, 0, H]]);
    wall('B', [
      [W, 0, 0, W + t, b.from, H],
      [W, b.to, 0, W + t, D, H],
      [W, b.from, b.z1, W + t, b.to, H],
    ]);
    wall('C', [
      [0, D, 0, c.from, D + t, H],
      [c.to, D, 0, W, D + t, H],
      [c.from, D, c.z1, c.to, D + t, H],
    ]);
    wall('D', [
      [-t, 0, 0, 0, w.from, H],
      [-t, w.to, 0, 0, D, H],
      [-t, w.from, 0, 0, w.to, w.z0],
      [-t, w.from, w.z1, 0, w.to, H],
    ]);
    box(-t, w.from, w.z0, -t + 1, w.to, w.z1, 0x2a2430, {to: scene, op: 0.9});
    box(0, 0, -1, W, D, 0, 0x6b5a4a, {to: scene});
    for (let x = 12; x < W; x += 12)
      line(
        [
          {x, y: 0, z: 0.1},
          {x, y: D, z: 0.1},
        ],
        0x8a7660,
        scene,
        0.18,
      );
  }
  function render3D(r) {
    for (const group of [G, GR]) {
      scene.remove(group);
      group.traverse((object) => {
        object.geometry?.dispose();
        object.material?.map?.dispose();
        object.material?.dispose();
      });
    }
    G = new THREE.Group();
    GR = new THREE.Group();
    lines = new THREE.Group();
    reflG = new THREE.Group();
    G.add(lines);
    GR.add(reflG);
    scene.add(G);
    scene.add(GR);
    const L = r.layout,
      S = R.speakers,
      s = L.screen,
      W = R.room.w,
      D = R.room.d,
      F = L.F;
    G.matrixAutoUpdate = false;
    G.matrix.set(
      F.r[0],
      0,
      F.b[0],
      F.O[0],
      0,
      1,
      0,
      0,
      F.r[1],
      0,
      F.b[1],
      F.O[1],
      0,
      0,
      0,
      1,
    );
    G.updateMatrixWorld(true);
    if (s.kind === 'tv') {
      box(
        s.cx - s.w / 2,
        s.y,
        s.zb,
        s.cx + s.w / 2,
        s.y + 1.5,
        s.zb + s.h,
        0xdfe8ff,
        {em: 0x4a5878},
      );
      box(
        s.cx - 3,
        0,
        s.zb + s.h / 2 - 3,
        s.cx + 3,
        s.y,
        s.zb + s.h / 2 + 3,
        0x222222,
      );
    } else
      box(
        s.cx - s.w / 2,
        s.y - 0.8,
        s.zb,
        s.cx + s.w / 2,
        s.y,
        s.zb + s.h,
        0xf2f2f2,
        {em: 0x606670},
      );
    const c = L.console;
    box(c.x0, c.y0, 0, c.x1, c.y1, c.h, 0x2e2b28);
    const rbox = (q, z0, z1, col) => {
      if (!q.rot) return box(q.x0, q.y0, z0, q.x1, q.y1, z1, col);
      const m = box(
        -q.rot.w / 2,
        -q.rot.d / 2,
        z0,
        q.rot.w / 2,
        q.rot.d / 2,
        z1,
        col,
      );
      m.position.x = q.rot.cx;
      m.position.z = q.rot.cy;
      m.rotation.y = -q.rot.yaw;
      return m;
    };
    for (const q of L.couch.rects) rbox(q, 0, R.couch.seatH, 0x726b62);
    const cr = L.couch.rects;
    if (L.couch.back)
      rbox(L.couch.back, R.couch.seatH, R.couch.backH, 0x5f5a53);
    else
      box(
        Math.min(cr[0].x0, cr[1].x0),
        L.couch.backY - 9,
        R.couch.seatH,
        Math.max(cr[0].x1, cr[1].x1),
        L.couch.backY,
        R.couch.backH,
        0x5f5a53,
      );
    const o = L.ottoman;
    rbox(o, 0, o.h, 0x4d4640);
    for (const t of L.tables) box(t.x0, t.y0, 0, t.x1, t.y1, t.h, 0x4d4640);
    if (L.rug) {
      const rug = new THREE.Mesh(
        new THREE.CylinderGeometry(L.rug.r, L.rug.r, 0.4, 48),
        new THREE.MeshStandardMaterial({color: 0x5b4b5e}),
      );
      rug.position.copy(V(L.rug.x, L.rug.y, 0.2));
      G.add(rug);
    }
    for (const k in L.spk) {
      const p = L.spk[k],
        d = S[k],
        dir = L.aim[k];
      const zc = d.floor ? d.h / 2 : k === 'C' ? p.z - d.tz + d.h / 2 : p.z,
        flat = d.floor || k === 'C';
      const ctr = {
        x: p.x - (dir[0] * d.d) / 2,
        y: p.y - (dir[1] * d.d) / 2,
        z: zc - (flat ? 0 : (dir[2] * d.d) / 2),
      };
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(d.w, d.h, d.d),
        new THREE.MeshStandardMaterial({
          color: 0x5ec8d8,
          emissive: 0x0d3036,
          roughness: 0.7,
        }),
      );
      m.position.copy(V(ctr.x, ctr.y, ctr.z));
      m.quaternion.setFromRotationMatrix(
        new THREE.Matrix4().lookAt(
          V(ctr.x + dir[0], ctr.y + dir[1], ctr.z + dir[2]),
          m.position,
          new THREE.Vector3(0, 1, 0),
        ),
      );
      const face = new THREE.Mesh(
        new THREE.BoxGeometry(d.w * 0.8, Math.min(d.h * 0.9, d.w * 0.8), 0.4),
        new THREE.MeshStandardMaterial({color: 0x142226}),
      );
      face.position.set(0, d.floor ? d.h / 2 - d.w * 0.5 : 0, d.d / 2 + 0.2);
      m.add(face);
      G.add(m);
      line(
        [p, {x: p.x + dir[0] * 60, y: p.y + dir[1] * 60, z: p.z + dir[2] * 60}],
        0xfff3c4,
        lines,
        0.55,
      );
    }
    for (const st of L.stands || [])
      box(st.x0 + 3, st.y0 + 3, 0, st.x1 - 3, st.y1 - 3, st.h - 7, 0x333333);
    for (const sb of L.subs || [])
      box(
        sb.x - R.subs.w / 2,
        sb.y - R.subs.d / 2,
        0,
        sb.x + R.subs.w / 2,
        sb.y + R.subs.d / 2,
        R.subs.h,
        0xa493ff,
        {em: 0x1d1640, to: GR},
      );
    if (r.walk && r.walk.path)
      line(
        r.walk.path.map(([x, y]) => ({x, y, z: 0.6})),
        0x9fb7c9,
        GR,
        0.7,
      );
    const marker = r.walk?.bottleneck;
    if (Number.isFinite(marker?.x)) {
      const color = 0xf7d74e,
        z = 1.1;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(Math.max(0.5, r.walk.width / 2), 0.65, 8, 64),
        new THREE.MeshBasicMaterial({color}),
      );
      ring.position.copy(V(marker.x, marker.y, z));
      ring.rotation.x = Math.PI / 2;
      GR.add(ring);
      for (const point of marker.surfaces) {
        line(
          [
            {x: marker.x, y: marker.y, z},
            {...point, z},
          ],
          color,
          GR,
        );
      }
    }
    for (const q of r.refl || []) {
      if (!q.bad) continue;
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(3.2, 20),
        new THREE.MeshBasicMaterial({
          color: 0xff6b5a,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9,
        }),
      );
      const off = {
        A: [0, 0.6, 0],
        C: [0, -0.6, 0],
        D: [0.6, 0, 0],
        B: [-0.6, 0, 0],
        Ceiling: [0, 0, -0.6],
        Floor: [0, 0, 0.8],
      }[q.wall];
      m.position.copy(V(q.x + off[0], q.y + off[1], q.z + off[2]));
      if (q.wall === 'D' || q.wall === 'B') m.rotation.y = Math.PI / 2;
      if (q.wall === 'Ceiling' || q.wall === 'Floor')
        m.rotation.x = Math.PI / 2;
      reflG.add(m);
    }
    if (L.proj && L.proj.body) {
      const p = L.proj,
        b = p.body;
      box(
        p.x - b.w / 2,
        p.y - b.d / 2,
        p.z - b.h / 2,
        p.x + b.w / 2,
        p.y + b.d / 2,
        p.z + b.h / 2,
        0xbbbbbb,
      );
      for (const [ex, ez] of [
        [-1, 0],
        [1, 0],
        [-1, 1],
        [1, 1],
      ])
        line(
          [p.lens, {x: s.cx + (ex * s.w) / 2, y: s.y, z: s.zb + ez * s.h}],
          0xfff3c4,
          G,
          0.3,
        );
    }
    for (const pn of L.panels || []) {
      const a0 = pn.c - pn.w / 2,
        a1 = pn.c + pn.w / 2,
        z0 = pn.zc - pn.h / 2,
        z1 = pn.zc + pn.h / 2,
        t = pn.thick + 1;
      if (pn.wall === 'A') box(a0, 0, z0, a1, t, z1, 0x7fa886, {to: GR});
      else if (pn.wall === 'C')
        box(a0, D - t, z0, a1, D, z1, 0x7fa886, {to: GR});
      else if (pn.wall === 'D') box(0, a0, z0, t, a1, z1, 0x7fa886, {to: GR});
      else box(W - t, a0, z0, W, a1, z1, 0x7fa886, {to: GR});
    }
    if (r.heat) {
      const h = r.heat,
        cv = document.createElement('canvas');
      cv.width = h.nx;
      cv.height = h.ny;
      const g = cv.getContext('2d'),
        im = g.createImageData(h.nx, h.ny);
      const stops = [
        [0, [255, 107, 90]],
        [25, [255, 107, 90]],
        [50, [255, 184, 107]],
        [75, [127, 209, 160]],
        [100, [127, 209, 160]],
      ];
      h.v.forEach((v, k) => {
        if (v == null) return;
        let a = stops[0],
          b = stops[stops.length - 1];
        for (let q = 1; q < stops.length; q++)
          if (v <= stops[q][0]) {
            a = stops[q - 1];
            b = stops[q];
            break;
          }
        const t = (v - a[0]) / (b[0] - a[0] || 1);
        for (let c = 0; c < 3; c++)
          im.data[k * 4 + c] = a[1][c] + (b[1][c] - a[1][c]) * t;
        im.data[k * 4 + 3] = 150;
      });
      g.putImageData(im, 0, 0);
      const tex = new THREE.CanvasTexture(cv);
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      const pl = new THREE.Mesh(
        new THREE.PlaneGeometry(h.nx * h.cs, h.ny * h.cs),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      pl.rotation.x = -Math.PI / 2;
      pl.position.copy(
        V((h.nx * h.cs) / 2, (h.ny * h.cs) / 2, R.listener.earZ),
      );
      GR.add(pl);
    }
    {
      const e = L.seats[r.best],
        ring = new THREE.Mesh(
          new THREE.TorusGeometry(6.5, 0.9, 8, 32),
          new THREE.MeshBasicMaterial({color: 0xffffff}),
        );
      ring.position.copy(V(e.x, e.y, e.z));
      ring.rotation.x = Math.PI / 2;
      G.add(ring);
    }
  }
  function setView(m) {
    mode = m;
    for (const button of stage.querySelectorAll('[data-view]'))
      button.setAttribute('aria-pressed', button.dataset.view === mode);
    const {w: W, d: D} = R.room;
    if (m === 'orbit') {
      cam.position.copy(V(W * 1.15, D * 1.55, 170));
      ctl.target.copy(V(W / 2, D / 2, 25));
    }
    if (m === 'top') {
      cam.position.copy(V(W / 2, D / 2 + 0.1, 380));
      ctl.target.copy(V(W / 2, D / 2, 0));
    }
    if (m === 'seat') {
      const L = selectedLayout().layout,
        E = L.seats[selectedLayout().best],
        s = L.screen,
        e = toRoom(L, E.x, E.y),
        t = toRoom(L, s.cx, s.y);
      cam.position.copy(V(e[0], e[1], E.z));
      ctl.target.copy(V(t[0], t[1], s.zb + s.h / 2));
    }
    ctl.update();
  }
  const ro = new ResizeObserver(() => {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  });
  ro.observe(stage);
  (function loop() {
    requestAnimationFrame(loop);
    ctl.update();
    if (R) {
      const p = cam.position,
        W = R.room.w,
        D = R.room.d;
      for (const w of walls) {
        const s = w.userData.side;
        w.visible =
          mode === 'seat' ||
          !(
            (s === 'A' && p.z < 0) ||
            (s === 'C' && p.z > D) ||
            (s === 'D' && p.x < 0) ||
            (s === 'B' && p.x > W)
          );
      }
    }
    renderer.render(scene, cam);
  })();

  buildWalls();
  for (const button of stage.querySelectorAll('[data-view]'))
    button.onclick = () => setView(button.dataset.view);
  return (r) => {
    render3D(r);
    setView(mode);
  };
}
