"""Replace the scan's soft face with her face from the still photo.

The scan gets her head's size, position and turn right but only a blur of a face; the photo has
a sharp face but no depth. MediaPipe's face landmarker fits a 478-point 3D face mesh to an image,
so it can bridge the two:

 1. Fit it to the photo: her face shape (face/photo_landmarks.npy).
 2. Render the textured scan's head from a range of angles, fit it to each render, and keep the
    most frontal view. The depth behind each landmark pixel puts all 478 points on the scan.
 3. Same 478 points in both, so a similarity transform (scale, rotation, shift) carries the
    photo face onto the scan's head, fit robustly to the inner face.
 4. Push the figure's face vertices along the view direction onto the photo face, full strength
    in the middle of the face and fading to nothing at its edge so there is no seam.

Landmark detection runs in tools/.venv-face (MediaPipe needs Python 3.12), via face_landmarks.py.
"""

import os
import subprocess

import numpy as np
import trimesh
from PIL import Image
from scipy.interpolate import LinearNDInterpolator
from scipy.sparse import coo_matrix, diags
from scipy.spatial import Delaunay, cKDTree
from shapely.geometry import MultiPoint, Point

HERE = os.path.dirname(os.path.abspath(__file__))
FACE_DIR = os.path.join(HERE, "face")
FACE_PY = os.path.join(HERE, "tools", ".venv-face", "bin", "python")
PHOTO = os.path.join(HERE, "photo.jpg")
PHOTO_LM = os.path.join(FACE_DIR, "photo_landmarks.npy")

# MediaPipe's face-oval landmarks: the silhouette, where depth behind a render pixel is unreliable
OVAL = [10, 21, 54, 58, 67, 93, 103, 109, 127, 132, 136, 148, 149, 150, 152, 162, 172, 176, 234,
        251, 284, 288, 297, 323, 332, 338, 356, 361, 365, 377, 378, 379, 389, 397, 400, 454]
NOSE_TIP, EYE_R, EYE_L = 1, 33, 263  # outer eye corners
RENDER_PX = 900
STRENGTH = 1.0  # 1 = the photo face exactly; less blends toward the scan
FADE = 0.22  # fade width at the face edge, as a fraction of face width
SMOOTH_SHIFT = 6  # passes of neighbour averaging on the shift (~0.15 mm edges, so ~0.4 mm reach)
MAX_SHIFT = 0.15  # never move a vertex more than this fraction of face width (a sanity limit; the nose needs ~0.08)


def run_landmarks(*args):
    r = subprocess.run([FACE_PY, os.path.join(HERE, "face_landmarks.py"), *args],
                       capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[-2000:])
    return r.stdout.strip().splitlines()[-1]


def textured_samples(scan, n=6_000_000):
    pts, fi = trimesh.sample.sample_surface(scan, n, seed=0)
    tex = np.asarray(scan.visual.material.image.convert("RGB"), dtype=float)
    h, w = tex.shape[:2]
    bary = trimesh.triangles.points_to_barycentric(scan.triangles[fi], pts)
    uv = (scan.visual.uv[scan.faces[fi]] * bary[:, :, None]).sum(1)
    u = np.clip((uv[:, 0] * (w - 1)).astype(int), 0, w - 1)
    v = np.clip(((1 - uv[:, 1]) * (h - 1)).astype(int), 0, h - 1)
    return pts, scan.face_normals[fi], tex[v, u]


def camera(yaw, pitch):
    """Rows: image right, image up, toward the camera. yaw 0 looks at her front (from -Y);
    positive pitch looks down from above."""
    c = np.array([np.sin(yaw) * np.cos(pitch), -np.cos(yaw) * np.cos(pitch), np.sin(pitch)])
    right = np.cross(-c, [0, 0, 1])
    right /= np.linalg.norm(right)
    up = np.cross(c, right)
    return np.array([right, up, c])


def splat(samples, R, center, width_mm, size=RENDER_PX):
    """Orthographic render: RGB image and the world point behind every pixel (NaN if none)."""
    pts, nrm, col = samples
    p = (pts - center) @ R.T
    ok = (nrm @ R[2]) > 0
    s = size / width_mm
    px = np.round(p[:, 0] * s + size / 2).astype(int)
    py = np.round(-p[:, 1] * s + size / 2).astype(int)
    ok &= (px >= 0) & (px < size) & (py >= 0) & (py < size)
    idx = py[ok] * size + px[ok]
    order = np.lexsort((-p[ok, 2], idx))
    idx, first = np.unique(idx[order], return_index=True)
    sel = np.flatnonzero(ok)[order[first]]
    img = np.full((size * size, 3), 255.0)
    img[idx] = col[sel]
    xyz = np.full((size * size, 3), np.nan)
    xyz[idx] = pts[sel]
    img = img.reshape(size, size, 3)
    # fill single-pixel gaps between splats so the landmarker sees a continuous face
    holes = np.isnan(xyz[:, 0]).reshape(size, size)
    from scipy.ndimage import distance_transform_edt

    _, (iy, ix) = distance_transform_edt(holes, return_indices=True)
    near = np.hypot(iy - np.arange(size)[:, None], ix - np.arange(size)[None, :]) <= 2
    fill = holes & near
    img[fill] = img[iy[fill], ix[fill]]
    xyz = xyz.reshape(size, size, 3)
    xyz[fill] = xyz[iy[fill], ix[fill]]
    return img, xyz


def head_center(fig_vertices):
    v = fig_vertices
    h = np.ptp(v[:, 2])
    top = v[v[:, 2] > v[:, 2].max() - 0.07 * h]
    return top.mean(0) - [0, 0, 0.03 * h], h


def asymmetry(lm):
    a = np.linalg.norm(lm[NOSE_TIP, :2] - lm[EYE_R, :2])
    b = np.linalg.norm(lm[NOSE_TIP, :2] - lm[EYE_L, :2])
    return abs(a - b) / (a + b)


def find_front(samples, center, h, keep=5):
    """Search yaw and pitch for the views where the face is most frontal: the `keep` best, as
    (landmarks, xyz per pixel, camera, label), most frontal first."""
    width = 0.2 * h
    views = []

    def try_views(yaws, pitches):
        paths = []
        for yaw in yaws:
            for pitch in pitches:
                name = f"view_{yaw:+04.0f}_{pitch:+03.0f}.png"
                img, xyz = splat(samples, camera(np.radians(yaw), np.radians(pitch)), center, width)
                Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(os.path.join(FACE_DIR, name))
                views.append((name, yaw, pitch, xyz))
                paths.append(os.path.join(FACE_DIR, name))
        out = os.path.join(FACE_DIR, "views.npz")
        print("  " + run_landmarks("--batch", out, *paths))
        return dict(np.load(out))

    found = try_views(range(-80, 81, 20), (0, 20))
    best = min(found, key=lambda k: asymmetry(found[k]))
    by = next(v for v in views if v[0] == best)
    found.update(try_views(range(int(by[1]) - 15, int(by[1]) + 16, 5), (by[2] - 10, by[2], by[2] + 10)))
    ranked = sorted(found, key=lambda k: asymmetry(found[k]))[:keep]
    out = []
    for name in ranked:
        _, yaw, pitch, xyz = next(v for v in views if v[0] == name)
        out.append((found[name], xyz, camera(np.radians(yaw), np.radians(pitch)), name))
    os.replace(os.path.join(FACE_DIR, ranked[0]), os.path.join(FACE_DIR, "scan_front.png"))
    for v in views:
        if os.path.exists(os.path.join(FACE_DIR, v[0])):
            os.remove(os.path.join(FACE_DIR, v[0]))
    return out


def fit(photo, lm2d, xyz):
    """Similarity transform of the photo face onto the scan landmarks behind lm2d, robust to
    the worst fifth of points. Returns (face points on the scan, median inner-face error)."""
    px = np.clip(np.round(lm2d[:, :2]).astype(int), 0, RENDER_PX - 1)
    on_scan = xyz[px[:, 1], px[:, 0]]
    good = ~np.isnan(on_scan[:, 0])
    good[OVAL] = False
    # photo face in a right-handed frame: x right, y up, z toward the camera
    P = photo * [1, -1, -1]
    w = good.astype(float)
    for _ in range(4):
        s, Rm, t = umeyama(P[good], on_scan[good], w[good])
        err = np.linalg.norm((s * P @ Rm.T + t) - np.nan_to_num(on_scan), axis=1)
        w = (good & (err <= np.percentile(err[good], 80))).astype(float)
    return s * P @ Rm.T + t, np.median(err[w > 0])


def umeyama(src, dst, w):
    """Similarity transform minimizing sum w * |s R src + t - dst|^2."""
    w = w / w.sum()
    ms, md = w @ src, w @ dst
    a, b = src - ms, dst - md
    cov = (b * w[:, None]).T @ a
    U, S, Vt = np.linalg.svd(cov)
    d = np.sign(np.linalg.det(U @ Vt))
    D = np.diag([1, 1, d])
    R = U @ D @ Vt
    s = np.trace(np.diag(S) @ D) / (w @ (a**2).sum(1))
    return s, R, md - s * R @ ms


def graft(fig, scan):
    """fig: the solid figure (print frame, mm). scan: the textured scan in the same frame."""
    os.makedirs(FACE_DIR, exist_ok=True)
    if not os.path.exists(PHOTO_LM):
        print("  " + run_landmarks(PHOTO, PHOTO_LM, os.path.join(FACE_DIR, "photo_overlay.png")))
    photo = np.load(PHOTO_LM)
    center, h = head_center(fig.vertices)
    samples = textured_samples(scan)
    # The landmarker occasionally misplaces points on a render of the blurry scan face, so fit
    # each of the most frontal views and keep the one the photo face matches best.
    best = None
    for lm2d, xyz, R, name in find_front(samples, center, h):
        face, resid = fit(photo, lm2d, xyz)
        print(f"  {name[:-4]}: fit error {resid:.2f} mm")
        if best is None or resid < best[1]:
            best = (face, resid, R, name)
    face, resid, R, name = best
    face_w = np.ptp(face @ R[0])
    if resid > 0.05 * face_w:
        raise RuntimeError(f"face alignment failed: {resid:.2f} mm error on a {face_w:.1f} mm face")
    print(f"  using {name[:-4]}: photo face {face_w:.1f} mm wide, {resid:.2f} mm median error")

    # the photo face as a dense height field over the camera plane
    uv = face @ R[:2].T
    depth = face @ R[2]
    # the 468 face points only: the last 10 are iris centres and rims, which sit at eyeball
    # depth inside the lids and would poke spikes through them
    tri = Delaunay(photo[:468, :2])
    mesh = trimesh.Trimesh(np.c_[uv, depth][:468], tri.simplices, process=False)
    mesh = trimesh.Trimesh(*trimesh.remesh.subdivide_loop(mesh.vertices, mesh.faces, iterations=3))
    height = LinearNDInterpolator(mesh.vertices[:, :2], mesh.vertices[:, 2])
    trimesh.Trimesh(mesh.vertices @ R, mesh.faces).export(os.path.join(FACE_DIR, "photo_face.ply"))

    # move the figure's front-facing face vertices onto it, fading out toward the face edge
    v = fig.vertices
    vu = v @ R[:2].T
    vd = v @ R[2]
    oval = MultiPoint(uv[OVAL]).convex_hull
    near_front = (fig.vertex_normals @ R[2] > 0.1) & (np.abs(vd - np.median(depth)) < 0.5 * face_w)
    cand = np.flatnonzero(near_front)
    inside = np.array([oval.contains(Point(p)) for p in vu[cand]])
    cand = cand[inside]
    edge = np.array([oval.exterior.distance(Point(p)) for p in vu[cand]])
    wgt = np.clip(edge / (FADE * face_w), 0, 1)
    wgt = wgt * wgt * (3 - 2 * wgt) * STRENGTH  # smoothstep
    target = height(vu[cand])
    shift = np.nan_to_num(target - vd[cand])
    shift = np.clip(shift, -MAX_SHIFT * face_w, MAX_SHIFT * face_w)
    # Smooth the shift over the mesh before applying it. Under the nose and between the lips
    # the photo face is a height field that can't follow the undercut, so neighbouring
    # vertices get very different shifts and fold into slits; averaging them closes that.
    full = np.zeros(len(v))
    full[cand] = wgt * shift
    e = fig.edges_unique
    A = coo_matrix((np.ones(2 * len(e)), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])),
                   shape=(len(v), len(v))).tocsr()
    A = diags(1 / np.maximum(A.sum(1).A1, 1)) @ A
    for _ in range(SMOOTH_SHIFT):
        full = 0.5 * full + 0.5 * (A @ full)
    out = fig.copy()
    out.vertices += full[:, None] * R[2]
    moved = np.abs(full) > 1e-3
    print(f"  moved {moved.sum()} vertices, mean shift {np.abs(full[moved]).mean():.2f} mm, "
          f"max {np.abs(full).max():.2f} mm")
    np.save(os.path.join(FACE_DIR, "camera.npy"), np.r_[R, [center]])
    return out
