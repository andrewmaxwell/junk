Faith 3D - A 6" silver figurine of Faith mid-swing, from a phone walk-around video and one photo

![preview](preview.png)

![face: photo, scan alone, face from the photo](face/compare.png)

## Print it

Open `faith.3mf` in Bambu Studio. It is set up for the **A1, 0.4 mm nozzle, Bambu PLA Silk** (silver),
**0.08mm High Quality**, so just load the silver silk and print. The CLI slicer slices it clean, with no
warnings: **7 h 49 min, 69 g**. (0.12mm Fine slices clean too, in 4 h 35 min, if you want it sooner.)

| | |
|---|---|
| Figure | 152.4 mm (6.00 in) from boot soles to top of head (`HEIGHT_MM`; 4 in also works) |
| Overall | 155.1 mm tall; 91.6 mm (3.6 in) round base with FAITH raised on the front, 4.5 mm thick |
| Mesh | one watertight solid, ~700k triangles |

The overrides `export_3mf.py` sets on top of the stock presets, all listed in
`different_settings_to_system` so the app keeps them:

- **tree(auto) supports**, everywhere, threshold 40°: the bat and her raised elbows need them.
- 0.24 mm support top/bottom gap (stock 0.2): silk PLA welds to its supports and tears its shiny skin.
- 3 walls (stock 2), so wrists, neck and bat handle print solid.
- No brim (the base is plenty), seam on her back.

Supports touch the bat's underside and the undersides of her arms. Pull them slowly; a hobby knife
cleans up the rest.

## How it was made

1. `walkaround.mp4` (an 8 s walk around her) → frames at 15 fps in `frames_full/`
   (`ffmpeg -i walkaround.mp4 -vf fps=15 -q:v 2 frames_full/f_%03d.jpg`).
   The full 30 fps run (247 frames) gave a near-identical scan and is the one in `scan/`.
2. `photogrammetry.swift` runs Apple's Object Capture (RealityKit `PhotogrammetrySession`) on them, on
   this Mac, in about a minute. Object masking cut her out of the gym on its own, bat included.
   `swiftc -O photogrammetry.swift -o pg && ./pg <frames> <outdir> full` writes an OBJ + texture:
   that's `scan/` (`scan_preview.png` shows it textured).
3. `build_model.py` makes it printable:
   - levels it (a phone video has no gravity, so the floor comes out a few degrees off; it tilts until
     both boots touch),
   - scales it to `HEIGHT_MM` (6") and turns it Z-up, front toward the front of the bed,
   - rebuilds it as one watertight solid: generalized winding number on a 0.15 mm grid (robust to the
     scan's holes and loose flaps of hair), lightly blurred, marching cubes, Taubin smoothing,
     then the face (next line), decimated to 700k triangles → `out/figure.stl`,
   - puts her face from the photo on it before decimating (`face_graft.py`, below),
   - sinks the boots 1.8 mm into a round base with FAITH in Arial Rounded Bold → `faith.stl`.
   The base, lettering and sink scale with `HEIGHT_MM`.
   `REBUILD=1` redoes the figure; without it, it reuses `out/figure.stl` and only redoes the base.
4. `export_3mf.py` writes `faith.3mf` from `faith.stl` and re-reads it to check every setting.
   It flattens the app's own preset files (`/Applications/BambuStudio.app/.../profiles/BBL`) into the
   stock A1 project template `bambu_a1_project.json` (copied from `../chiang_mai_plate_frame`, whose
   `export_3mf.py` docstring explains what Bambu Studio needs to accept a 3MF as a project).

### The face

Object Capture gets her head's size, position and turn right but only a blur of a face. The still
photo has a sharp face but no depth. `face_graft.py` bridges them with Google's MediaPipe face
landmarker, which fits a 478-point 3D face mesh to an image:

1. Fit to `photo.jpg` → her face shape (`face/photo_landmarks.npy`, `face/photo_overlay.png`).
2. Render the textured scan's head from many angles and fit each render. The depth behind each
   landmark pixel puts all 478 points on the scan. The five most frontal views are each fitted, and the
   best one is kept (the landmarker sometimes misplaces points on the blurry scan face; a bad view shows
   up as a fit error of many mm, and the build stops if even the best is over 5% of the face width).
3. A similarity transform (scale, rotation, shift) carries the photo face onto the scan's head.
   The median error over the inner face is 0.28 mm.
4. The figure's face vertices move along the view direction onto the photo face: full strength in
   the middle, fading out at its edge, the shift smoothed over neighbouring vertices so the undercuts
   under the nose and lips don't fold into slits.

`compare_face.py` draws `face/compare.png`, before and after. MediaPipe needs Python 3.12 and runs
in its own environment, which `face_graft.py` calls:

    uv venv --python 3.12 tools/.venv-face && VIRTUAL_ENV=tools/.venv-face uv pip install mediapipe numpy pillow
    mkdir -p tools/models && curl -L -o tools/models/face_landmarker.task \
      https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task

### What didn't help

Keeping only the sharpest frame of every two or three (the frames' sharpness varies 30×) gave
scans indistinguishable from using all 247. Object Capture's own mesh resolution, about 31k
triangles whatever the input, is the limit, not the blur.

`render.py` draws any mesh from several angles (`--color` for the scan's texture, `--head` for a close-up)
and is how every step was checked.

Setup: `python3 -m venv .venv && .venv/bin/pip install trimesh manifold3d numpy scipy scikit-image libigl pymeshlab shapely matplotlib pillow lxml rtree networkx`

## Limits

- **The face is the photo's, the rest is the scan's.** The face has a real nose, brow, eye sockets and
  her smile, but the eyes are closed shapes (a 0.4 mm nozzle can't do eyelids at 12 mm anyway), and
  the hair and ears are still the scan's smooth versions.
- Fingers are merged into fists around the grip, and the ponytail is a ridge down her back rather than
  a free-hanging tail. Both come from the scan, and both print better this way.
- A few slivers near the neck and hair are under 1 mm thick (under 4 mm³ in all); the slicer skips them.
