"""Turn the Object Capture scan into a printable solid: faith.stl.

  python build_model.py          -> out/figure.stl (the figure alone) + faith.stl (figure on its base)

Steps:
 1. Load scan/scan.obj (Y up, arbitrary units, her front toward +Z).
 2. Level it. Object Capture has no gravity from a phone video, so the floor comes out a few
    degrees off; both boot soles should touch it, so tilt until they do.
 3. Scale so the boot soles to the top of her head measure HEIGHT_MM, and turn it Z-up with her
    front toward -Y (the front of the bed in Bambu Studio).
 4. Rebuild it as one watertight solid. The scan is an open, ragged surface (flaps of hair, holes
    under the boots), so it is voxelized by generalized winding number, which is robust to that,
    then marching cubes, smoothing, and the largest piece kept.
 5. Stand it on a round base with FAITH raised on the front, and union the two.
"""

import os

import face_graft
import igl
import manifold3d as mf
import numpy as np
import pymeshlab
import trimesh
from matplotlib.font_manager import FontProperties
from matplotlib.textpath import TextPath
from scipy.cluster.vq import kmeans2
from scipy.ndimage import gaussian_filter
from shapely.geometry import Polygon
from shapely.ops import unary_union
from skimage.measure import marching_cubes

HERE = os.path.dirname(os.path.abspath(__file__))
SCAN = os.path.join(HERE, "scan", "scan.obj")
OUT_DIR = os.path.join(HERE, "out")
FIGURE_STL = os.path.join(OUT_DIR, "figure.stl")
FINAL_STL = os.path.join(HERE, "faith.stl")

HEIGHT_MM = 152.4  # 6 inches, boot soles to the top of her head
K = HEIGHT_MM / 101.6  # the base and lettering were designed at 4 in; they scale with her
VOXEL_MM = 0.15  # grid for the solid rebuild; well under the 0.4 mm nozzle
BLUR_VOXELS = 1.2  # Gaussian blur of the winding-number field before marching cubes
SMOOTH_ITERS = 3  # light Taubin passes afterwards
TARGET_FACES = 700_000
FACE_FROM_PHOTO = True  # replace the scan's soft face with her face from photo.jpg (face_graft.py)

SINK_MM = 1.2 * K  # boots sink this far into the base, so each joins it over a solid patch
BASE_H = 3.0 * K
BASE_MARGIN = 6.0 * K  # clearance from the boots to the base edge
TEXT = "FAITH"
TEXT_FONT = "/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf"
TEXT_H = 7.0 * K  # cap height, mm
TEXT_RAISE = 0.8  # raised this far above the base top
TEXT_GAP = 2.5 * K  # from the front of the boots to the top of the letters


def load_scan():
    """The scan with its texture (vertices unmerged along UV seams, which the winding number
    doesn't mind); face_graft renders it to find her face."""
    return trimesh.load(SCAN, force="mesh", process=False)


def feet(v, frac=0.12):
    """The lowest point of each boot. The bottom 12% of her height is boots and shins, which
    split cleanly into two clusters even when one boot sits higher than the other."""
    h = np.ptp(v[:, 1])
    low = v[v[:, 1] < v[:, 1].min() + frac * h]
    _, label = kmeans2(low[:, [0, 2]], 2, seed=1, minit="++")
    out = []
    for k in range(2):
        p = low[label == k]
        out.append(p[np.argmin(p[:, 1])])
    return out


def level(m):
    """Rotate about the horizontal axis normal to the line between the boots, so both soles
    touch the same floor."""
    a, b = feet(m.vertices)
    d = b - a
    horiz = np.array([d[0], 0, d[2]])
    angle = np.arctan2(d[1], np.linalg.norm(horiz))
    axis = np.cross([0, 1, 0], horiz)
    axis /= np.linalg.norm(axis)
    # Rotating by +angle about up x horiz turns horiz downward, lowering b relative to a.
    R = trimesh.transformations.rotation_matrix(angle, axis)
    m.apply_transform(R)
    a, b = feet(m.vertices)
    print(f"levelled by {np.degrees(angle):.2f} deg; sole heights now differ by {abs(a[1] - b[1]):.4f}")
    return m


def to_print_frame(m):
    """Scale to HEIGHT_MM and go Z-up, front toward -Y, soles at z=0, centred on the boots."""
    m.apply_scale(HEIGHT_MM / np.ptp(m.vertices[:, 1]))
    # (x, y_up, z_front) -> (x, -z_front, y_up): a proper rotation, front ends up at -Y
    m.apply_transform([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]])
    lo = m.bounds[0]
    m.apply_translation([0, 0, -lo[2]])
    return m


def solidify(m):
    """Generalized winding number on a voxel grid -> marching cubes -> largest piece."""
    lo, hi = m.bounds[0] - 1.0, m.bounds[1] + 1.0
    axes = [np.arange(lo[i], hi[i] + VOXEL_MM, VOXEL_MM) for i in range(3)]
    shape = tuple(len(a) for a in axes)
    print(f"winding number on a {shape[0]}x{shape[1]}x{shape[2]} grid ({np.prod(shape) / 1e6:.0f}M points)")
    V = np.ascontiguousarray(m.vertices, dtype=np.float64)
    F = np.ascontiguousarray(m.faces, dtype=np.int64)
    W = np.empty(shape, dtype=np.float32)
    gx, gy = np.meshgrid(axes[0], axes[1], indexing="ij")
    for k, z in enumerate(axes[2]):  # one z slab at a time keeps memory flat
        Q = np.c_[gx.ravel(), gy.ravel(), np.full(gx.size, z)]
        W[:, :, k] = igl.fast_winding_number(V, F, Q).reshape(gx.shape)
    # The winding number steps from 0 to 1 within one voxel, so marching cubes on it directly
    # leaves stairstep rings. A slight blur makes it a smooth ramp the surface can interpolate.
    W = gaussian_filter(W, BLUR_VOXELS)
    verts, faces, _n, _v = marching_cubes(W, 0.5, spacing=(VOXEL_MM,) * 3)
    s = trimesh.Trimesh(verts + lo, faces[:, ::-1], process=True)
    if s.volume < 0:
        s.invert()
    parts = s.split(only_watertight=False)
    s = max(parts, key=lambda p: abs(p.volume))
    print(f"marching cubes: {len(faces)} faces, {len(parts)} pieces, kept the largest")
    return s


def smooth(s):
    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(s.vertices, s.faces))
    ms.apply_coord_taubin_smoothing(stepsmoothnum=SMOOTH_ITERS)
    out = ms.current_mesh()
    return trimesh.Trimesh(out.vertex_matrix(), out.face_matrix(), process=True)


def decimate(s):
    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(s.vertices, s.faces))
    ms.meshing_decimation_quadric_edge_collapse(
        targetfacenum=TARGET_FACES, preservenormal=True, preservetopology=True, qualitythr=0.5
    )
    ms.meshing_repair_non_manifold_edges()
    ms.meshing_close_holes()
    out = ms.current_mesh()
    return trimesh.Trimesh(out.vertex_matrix(), out.face_matrix(), process=True)


def text_polygons(text, height):
    """FAITH as shapely polygons, cap height `height`, centred on the origin."""
    tp = TextPath((0, 0), text, size=1.0, prop=FontProperties(fname=TEXT_FONT))
    polys = []
    for ring in tp.to_polygons():
        if len(ring) >= 3:
            polys.append(Polygon(ring))
    # Rings with holes: the outer contour contains the counter (A's triangle). Even-odd fill.
    shape = Polygon()
    for p in sorted(polys, key=lambda p: -p.area):
        shape = shape.symmetric_difference(p.buffer(0))
    minx, miny, maxx, maxy = shape.bounds
    from shapely import affinity

    k = height / (maxy - miny)
    shape = affinity.scale(shape, k, k, origin=(0, 0))
    minx, miny, maxx, maxy = shape.bounds
    return affinity.translate(shape, -(minx + maxx) / 2, -(miny + maxy) / 2)


def to_manifold(t):
    return mf.Manifold(mf.Mesh(np.asarray(t.vertices, np.float32), np.asarray(t.faces, np.uint32)))


def from_manifold(m):
    mesh = m.to_mesh()
    return trimesh.Trimesh(mesh.vert_properties[:, :3], mesh.tri_verts, process=True)


def add_base(fig):
    """A round base under the boots with FAITH raised in front of them."""
    v = fig.vertices
    soles = v[v[:, 2] < 4.0]  # the boots' lower 4 mm
    # Circle around the boots, with the letters fitting between them and the front edge.
    letters = text_polygons(TEXT, TEXT_H)
    lw = letters.bounds[2] - letters.bounds[0]
    cx = soles[:, 0].mean()
    front = soles[:, 1].min()
    text_cy = front - TEXT_GAP - TEXT_H / 2
    # radius: covers every boot point plus margin, and the text's front corners
    c_y = soles[:, 1].mean()
    r_boots = np.max(np.hypot(soles[:, 0] - cx, soles[:, 1] - c_y)) + BASE_MARGIN
    corner = np.hypot(lw / 2 + 2.5, (text_cy - TEXT_H / 2 - 2.5) - c_y)
    r = max(r_boots, corner)
    print(f"base: {2 * r:.1f} mm across ({2 * r / 25.4:.2f} in), text {lw:.1f} mm wide")

    fig = fig.copy()
    fig.apply_translation([-cx, -c_y, BASE_H - SINK_MM])
    text_cy -= c_y
    disc = trimesh.creation.cylinder(radius=r, height=BASE_H, sections=256)
    disc.apply_translation([0, 0, BASE_H / 2])
    solid = to_manifold(disc) + to_manifold(fig)
    for glyph in getattr(letters, "geoms", [letters]):
        g = trimesh.creation.extrude_polygon(glyph, TEXT_RAISE + 0.2)
        g.apply_translation([0, text_cy, BASE_H - 0.2])  # 0.2 mm into the base so they fuse
        solid += to_manifold(g)
    out = from_manifold(solid)
    out.apply_translation([0, 0, -out.bounds[0][2]])
    return out


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    if os.path.exists(FIGURE_STL) and os.environ.get("REBUILD") != "1":
        fig = trimesh.load(FIGURE_STL)
        print(f"reusing {os.path.relpath(FIGURE_STL, HERE)} (REBUILD=1 to redo it)")
    else:
        m = to_print_frame(level(load_scan()))
        fig = smooth(solidify(m))
        if FACE_FROM_PHOTO:
            decimate(fig).export(os.path.join(OUT_DIR, "figure_noface.stl"))  # for compare_face.py
            print("face from the photo:")
            fig = face_graft.graft(fig, m)
        fig = decimate(fig)
        # the blur and smoothing shave a few tenths off; put the height back to exactly HEIGHT_MM
        fig.apply_translation([0, 0, -fig.bounds[0][2]])
        fig.apply_scale(HEIGHT_MM / fig.extents[2])
        fig.export(FIGURE_STL)
        print(f"figure: {len(fig.faces)} faces, watertight={fig.is_watertight}, "
              f"{fig.extents.round(1)} mm")
    final = add_base(fig)
    final.export(FINAL_STL)
    print(f"faith.stl: {len(final.faces)} faces, watertight={final.is_watertight}, "
          f"{final.extents.round(1)} mm, {final.volume / 1000:.1f} cm^3")


if __name__ == "__main__":
    main()
