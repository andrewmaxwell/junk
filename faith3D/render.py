"""Render a mesh from several angles into one PNG, for checking the model without a 3D viewer.

Usage: python render.py mesh.(obj|stl|ply) out.png [--color] [--views 8] [--size 500]

It splats dense surface samples through a z-buffer, orthographic, Y up. Gray Lambert shading
shows the shape the way the printer will make it; --color uses the scan's texture instead.
"""

import argparse

import numpy as np
import trimesh
from PIL import Image


def render_view(points, normals, colors, yaw, size, center, radius, pitch=0.0):
    cy, sy = np.cos(yaw), np.sin(yaw)
    cp, sp = np.cos(pitch), np.sin(pitch)
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    r = rx @ ry
    p = (points - center) @ r.T
    n = normals @ r.T
    scale = size / (2.2 * radius)
    px = np.round(p[:, 0] * scale + size / 2).astype(int)
    py = np.round(-p[:, 1] * scale + size / 2).astype(int)
    ok = (px >= 0) & (px < size) & (py >= 0) & (py < size) & (n[:, 2] > 0)
    px, py, z, n, c = px[ok], py[ok], p[ok, 2], n[ok], colors[ok]
    # Nearest sample per pixel (camera looks down -z, so larger z is nearer).
    idx = py * size + px
    order = np.lexsort((-z, idx))
    idx, first = np.unique(idx[order], return_index=True)
    sel = order[first]
    light = np.array([0.4, 0.5, 0.75])
    light /= np.linalg.norm(light)
    shade = np.clip(n[sel] @ light, 0, 1) * 0.75 + 0.25
    img = np.full((size * size, 3), 255.0)
    img[idx] = c[sel] * shade[:, None]
    return img.reshape(size, size, 3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mesh")
    ap.add_argument("out")
    ap.add_argument("--color", action="store_true")
    ap.add_argument("--views", type=int, default=8)
    ap.add_argument("--size", type=int, default=500)
    ap.add_argument("--pitch", type=float, default=0.0, help="degrees, positive looks down")
    ap.add_argument("--samples", type=int, default=3_000_000)
    ap.add_argument("--zoom", type=float, default=1.0)
    ap.add_argument("--center", type=float, nargs=3)
    ap.add_argument("--head", action="store_true", help="close-up of the head")
    args = ap.parse_args()

    mesh = trimesh.load(args.mesh, force="mesh")
    points, fi = trimesh.sample.sample_surface_even(mesh, args.samples)
    if len(points) < args.samples // 2:
        points, fi = trimesh.sample.sample_surface(mesh, args.samples)
    normals = mesh.face_normals[fi]
    colors = np.full((len(points), 3), 200.0)
    if args.color and hasattr(mesh.visual, "uv"):
        tex = np.asarray(mesh.visual.material.image.convert("RGB"), dtype=float)
        h, w = tex.shape[:2]
        bary = trimesh.triangles.points_to_barycentric(mesh.triangles[fi], points)
        uv = (mesh.visual.uv[mesh.faces[fi]] * bary[:, :, None]).sum(1)
        u = np.clip((uv[:, 0] * (w - 1)).astype(int), 0, w - 1)
        v = np.clip(((1 - uv[:, 1]) * (h - 1)).astype(int), 0, h - 1)
        colors = tex[v, u] * 1.3
    center = np.array(args.center) if args.center else mesh.bounds.mean(0)
    radius = np.linalg.norm(mesh.extents) / 2 / args.zoom
    if args.head:  # frame the top 15% of the figure: head, hands and bat grip
        v = mesh.vertices
        top = v[v[:, 1] > v[:, 1].max() - 0.15 * mesh.extents[1]]
        center = np.median(top, axis=0)
        radius = 0.1 * mesh.extents[1]
    tiles = [
        render_view(
            points, normals, colors, 2 * np.pi * i / args.views, args.size, center, radius,
            np.radians(args.pitch),
        )
        for i in range(args.views)
    ]
    cols = min(4, args.views)
    rows = -(-args.views // cols)
    sheet = np.full((rows * args.size, cols * args.size, 3), 255.0)
    for i, t in enumerate(tiles):
        r, c = divmod(i, cols)
        sheet[r * args.size : (r + 1) * args.size, c * args.size : (c + 1) * args.size] = t
    Image.fromarray(np.clip(sheet, 0, 255).astype(np.uint8)).save(args.out)


if __name__ == "__main__":
    main()
