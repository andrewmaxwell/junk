"""Fit MediaPipe's 478-point 3D face mesh to an image.

  tools/.venv-face/bin/python face_landmarks.py <image> <out.npy> [overlay.png]

Writes an (N, 3) array in pixels: x right, y down, z toward the camera is negative (MediaPipe's
convention, z on roughly the same scale as x). Run on the still photo it gives her face shape;
run on a render of the scan it locates the same landmarks on the scan, for alignment.
Needs tools/models/face_landmarker.task (Google's official model).
"""

import os
import sys

import mediapipe as mp
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "tools", "models", "face_landmarker.task")


def landmarks(path):
    vision = mp.tasks.vision
    opts = vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=MODEL), num_faces=1
    )
    with vision.FaceLandmarker.create_from_options(opts) as lm:
        img = mp.Image.create_from_file(path)
        res = lm.detect(img)
    if not res.face_landmarks:
        return None
    w, h = img.width, img.height
    return np.array([[p.x * w, p.y * h, p.z * w] for p in res.face_landmarks[0]])


if __name__ == "__main__":
    if sys.argv[1] == "--batch":  # --batch out.npz img...: one array per image that has a face
        found = {}
        for path in sys.argv[3:]:
            pts = landmarks(path)
            if pts is not None:
                found[os.path.basename(path)] = pts
        np.savez(sys.argv[2], **found)
        print(f"faces in {len(found)} of {len(sys.argv) - 3} images")
        sys.exit()
    src, out = sys.argv[1], sys.argv[2]
    pts = landmarks(src)
    if pts is None:
        sys.exit("no face found")
    np.save(out, pts)
    print(f"{len(pts)} landmarks, face box {np.ptp(pts[:, 0]):.0f} x {np.ptp(pts[:, 1]):.0f} px")
    if len(sys.argv) > 3:
        im = Image.open(src).convert("RGB")
        x0, y0 = pts[:, :2].min(0) - 40
        x1, y1 = pts[:, :2].max(0) + 40
        d = ImageDraw.Draw(im)
        for x, y, _ in pts:
            d.ellipse([x - 2, y - 2, x + 2, y + 2], fill=(255, 0, 0))
        im.crop((int(x0), int(y0), int(x1), int(y1))).save(sys.argv[3])
