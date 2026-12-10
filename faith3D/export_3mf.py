"""Write faith.3mf: faith.stl as a Bambu Studio project for the A1 (0.4 nozzle) in silk PLA.

  python export_3mf.py            -> faith.3mf, then re-reads it and checks every claim

Built the way ../chiang_mai_plate_frame/export_3mf.py found Bambu Studio needs (see its
docstring): `Application` metadata starting "BambuStudio-", a project_settings.config naming a
real BBL printer, and `different_settings_to_system` listing every key changed from the system
presets, because the app rebuilds each preset from stock and keeps only the listed keys.

Here there is one object and one filament, so it is simpler: the stock A1 project template
(bambu_a1_project.json, copied from chiang_mai) has the process and filament presets below
flattened into it from the app's own profile files, plus the overrides in PROCESS.
"""

import json
import os
import re
import zipfile

import trimesh

import build_model

HERE = os.path.dirname(os.path.abspath(__file__))
STL = os.path.join(HERE, "faith.stl")
OUT = os.path.join(HERE, "faith.3mf")
TEMPLATE = os.path.join(HERE, "bambu_a1_project.json")
PROFILES = "/Applications/BambuStudio.app/Contents/Resources/profiles/BBL"
BAMBU_APP_VERSION = "02.09.02.62"  # the installed app; must start "BambuStudio-" in the model

PROCESS_PRESET = "0.08mm High Quality @BBL A1"
FILAMENT_PRESET = "Bambu PLA Silk @BBL A1"
FILAMENT_COLOUR = "#C8C8C8"  # silver
BED = (128.0, 128.0)  # A1 bed centre
NAME = "Faith"

# On top of PROCESS_PRESET.
PROCESS = {
    # The bat and her raised arms overhang open air; tree supports reach them from the base and
    # her shoulders and come off more cleanly than normal supports on a figure.
    "enable_support": "1",
    "support_type": "tree(auto)",
    # The scan's soft overhangs (chin, sweatshirt hem, bat underside) start at ~40 degrees.
    # Stock 30 leaves the chin and hem unsupported but droopy; 40 is still mostly self-supporting
    # and keeps supports off her face.
    "support_threshold_angle": "40",
    # A little more gap under the supported faces: silk PLA bonds hard to its own supports and
    # tears the shiny skin when pulled. 0.2 -> 0.24 at this 0.08 layer height (3 layers).
    "support_top_z_distance": "0.24",
    "support_bottom_z_distance": "0.24",
    # Three walls make the wrists, bat handle and neck solid shells instead of two thin ones.
    "wall_loops": "3",
    # The base is a 74 mm disc: plenty of bed contact, and a brim would scar its edge.
    "brim_type": "no_brim",
    # Seam down her back rather than wherever the slicer picks (stock "aligned").
    "seam_position": "back",
}


def flatten(kind, name):
    """A system preset with its `inherits` chain resolved, as the app would load it."""
    d = json.load(open(os.path.join(PROFILES, kind, name + ".json")))
    base = flatten(kind, d["inherits"]) if d.get("inherits") else {}
    base.update(d)
    return base


META = {"type", "name", "inherits", "from", "setting_id", "instantiation", "description",
        "compatible_printers", "compatible_printers_condition", "filament_id"}


def project_settings():
    cfg = json.load(open(TEMPLATE))
    old_n = len(cfg["filament_colour"])
    # The template carries two filaments; keep one. Same exceptions as chiang_mai: machine_*
    # are per motion mode and these four are per plate or printer.
    for key, val in list(cfg.items()):
        if (isinstance(val, list) and len(val) == old_n and not key.startswith("machine_")
                and key not in {"start_end_points", "wipe_tower_x", "wipe_tower_y", "extruder_ams_count"}):
            cfg[key] = val[:1]

    process = flatten("process", PROCESS_PRESET)
    for k, v in process.items():
        if k not in META:
            cfg[k] = v
    cfg["print_settings_id"] = PROCESS_PRESET

    fil = flatten("filament", FILAMENT_PRESET)
    for k, v in fil.items():
        if k not in META:
            cfg[k] = v
    cfg["filament_settings_id"] = [FILAMENT_PRESET]
    cfg["filament_ids"] = [fil["filament_id"]]
    cfg["filament_colour"] = cfg["filament_multi_colour"] = [FILAMENT_COLOUR]
    cfg["filament_colour_type"] = ["1"]
    cfg["filament_self_index"] = ["1"]
    cfg["filament_map"] = ["1"]
    cfg["flush_volumes_matrix"] = ["0"]
    cfg["flush_volumes_vector"] = ["107", "107"]

    cfg.update(PROCESS)
    cfg["version"] = BAMBU_APP_VERSION
    changed = sorted(k for k, v in PROCESS.items() if process.get(k) != v)
    cfg["different_settings_to_system"] = [";".join(changed), "", ""]
    return cfg


def model_xml(mesh):
    v = "\n".join('     <vertex x="%.4f" y="%.4f" z="%.4f"/>' % tuple(p) for p in mesh.vertices)
    t = "\n".join('     <triangle v1="%d" v2="%d" v3="%d"/>' % tuple(f) for f in mesh.faces)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">
 <metadata name="Application">BambuStudio-{BAMBU_APP_VERSION}</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
 <metadata name="Title">{NAME}</metadata>
 <resources>
  <object id="1" type="model">
   <mesh>
    <vertices>
{v}
    </vertices>
    <triangles>
{t}
    </triangles>
   </mesh>
  </object>
  <object id="2" type="model">
   <components>
    <component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
   </components>
  </object>
 </resources>
 <build>
  <item objectid="2" transform="1 0 0 0 1 0 0 0 1 {BED[0]} {BED[1]} 0" printable="1"/>
 </build>
</model>
"""


def model_settings(mesh):
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="2">
    <metadata key="name" value="{NAME}"/>
    <metadata key="extruder" value="1"/>
    <metadata face_count="{len(mesh.faces)}"/>
    <part id="1" subtype="normal_part">
      <metadata key="name" value="{NAME}"/>
      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
      <metadata key="extruder" value="1"/>
      <mesh_stat face_count="{len(mesh.faces)}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>
    </part>
  </object>
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="plater_name" value="{NAME}"/>
    <metadata key="locked" value="false"/>
    <metadata key="filament_map_mode" value="Auto For Flush"/>
    <model_instance>
      <metadata key="object_id" value="2"/>
      <metadata key="instance_id" value="0"/>
    </model_instance>
  </plate>
</config>
"""


CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
</Types>
"""
RELS = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""


def build():
    mesh = trimesh.load(STL)
    lo, hi = mesh.bounds
    mesh.apply_translation([-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]])
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", model_xml(mesh))
        z.writestr("Metadata/model_settings.config", model_settings(mesh))
        z.writestr("Metadata/project_settings.config", json.dumps(project_settings(), indent=4))
    print(f"wrote faith.3mf ({os.path.getsize(OUT) / 1e6:.1f} MB)")


def check(ok, what, detail=""):
    print(f"  [{'ok' if ok else 'FAIL'}] {what}" + (f": {detail}" if detail else ""))
    if not ok:
        raise SystemExit(1)


def verify():
    print("checks:")
    with zipfile.ZipFile(OUT) as z:
        model = z.read("3D/3dmodel.model").decode()
        cfg = json.loads(z.read("Metadata/project_settings.config"))
    app = re.search(r'<metadata name="Application">([^<]*)<', model).group(1)
    check(app.startswith("BambuStudio-"), 'Application starts "BambuStudio-"', app)
    check(cfg["printer_model"] == "Bambu Lab A1", "printer is the A1", cfg["printer_settings_id"])
    check(cfg["nozzle_diameter"] == ["0.4"], "0.4 nozzle")
    check(cfg["print_settings_id"] == PROCESS_PRESET, "process preset", cfg["layer_height"] + " mm layers")
    check(cfg["filament_settings_id"] == [FILAMENT_PRESET] and cfg["filament_type"] == ["PLA"],
          "one silk PLA filament", f"{cfg['filament_settings_id'][0]}, {cfg['filament_colour'][0]}")
    diff = cfg["different_settings_to_system"]
    check(len(diff) == 3 and set(diff[0].split(";")) >= {"enable_support", "wall_loops"},
          "different_settings_to_system lists the overrides", diff[0])
    for k, v in PROCESS.items():
        check(cfg[k] == v, f"{k} = {v}")
    scene = trimesh.load(OUT)
    m = next(iter(scene.geometry.values()))
    check(m.is_watertight, "mesh watertight after round-trip", f"{len(m.faces)} faces")
    h = scene.bounds[1][2] - scene.bounds[0][2]
    w = scene.bounds[1][:2] - scene.bounds[0][:2]
    want = build_model.HEIGHT_MM + build_model.BASE_H - build_model.SINK_MM
    check(abs(h - want) < 0.2, f"height: {build_model.HEIGHT_MM / 25.4:.0f} in figure + base",
          f"{h:.1f} mm ({h / 25.4:.2f} in)")
    check(all(scene.bounds[0][:2] >= 0) and all(scene.bounds[1][:2] <= 256), "inside the 256 mm bed",
          f"{w[0]:.1f} x {w[1]:.1f} mm")


if __name__ == "__main__":
    build()
    verify()
