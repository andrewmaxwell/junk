"""face/compare.png: the photo, the scan's own face, and the face from the photo, front and 40 deg.

  python compare_face.py [before.stl]

before.stl is a figure built with FACE_FROM_PHOTO off (default: out/figure_noface.stl, which
build_model.py writes alongside out/figure.stl). Uses the camera face_graft.py chose.
"""

import os
import sys

import numpy as np
import trimesh
from PIL import Image

from face_graft import splat

HERE = os.path.dirname(os.path.abspath(__file__))


def shade(path, R, fc, yaw):
    m = trimesh.load(path)
    k = np.ptp(m.vertices[:, 2]) / 152.4  # windows sized for a 6 in figure
    near = np.linalg.norm(m.triangles_center - fc, axis=1) < 14 * k
    m = m.submesh([np.flatnonzero(near)], append=True)
    pts, fi = trimesh.sample.sample_surface(m, 5_000_000, seed=0)
    n = m.face_normals[fi]
    a = np.radians(yaw)
    Rv = R @ np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]]).T
    col = np.repeat((np.clip(n @ (Rv.T @ [0.3, 0.5, 0.81]), 0, 1) * 205 + 40)[:, None], 3, 1)
    img, _ = splat((pts, n, col), Rv, fc + R[1] * 1.5 * k, 22 * k, 600)
    return img


def main():
    before = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "out", "figure_noface.stl")
    after = os.path.join(HERE, "out", "figure.stl")
    R = np.load(os.path.join(HERE, "face", "camera.npy"))[:3]
    fc = trimesh.load(os.path.join(HERE, "face", "photo_face.ply")).vertices.mean(0)
    rows = [np.hstack([shade(before, R, fc, yaw), shade(after, R, fc, yaw)]) for yaw in (0, 40)]
    lm = np.load(os.path.join(HERE, "face", "photo_landmarks.npy"))
    (x0, y0), (x1, y1) = lm[:, :2].min(0), lm[:, :2].max(0)
    cx, cy, r = (x0 + x1) / 2, (y0 + y1) / 2, 0.8 * (x1 - x0)
    photo = Image.open(os.path.join(HERE, "photo.jpg")).crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r)))
    photo = np.asarray(photo.resize((600, 600)), dtype=float)
    sheet = np.vstack([np.hstack([photo, rows[0]]), np.hstack([np.full_like(photo, 255), rows[1]])])
    Image.fromarray(np.clip(sheet, 0, 255).astype(np.uint8)).save(os.path.join(HERE, "face", "compare.png"))


if __name__ == "__main__":
    main()
