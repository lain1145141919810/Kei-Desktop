"""Kei Studio → Blender (docs/sdk/STUDIO-POSE.md "Blender と往復").

Kei Studio runs:  blender [<file>.blend] --python kei_bridge.py -- --live <out.glb|out.vrm> [--import <file>] [--blend <file>.blend]
- the first time: imports the room (glTF) or character (VRM, needs the VRM Add-on) and saves it as a .blend beside the parts;
- every time: writes kei_group on the furniture (so renaming keeps the pieces Kei's layouts name) and, on each save,
  exports to <out> — the file in the user's own parts folder, which Kei Studio watches and shows at once.
Works without the Kei Scene Tools add-on (it registers the same save handler for this session); with it, a .blend opened
later keeps exporting too.
"""
import re
import sys
from pathlib import Path

import bpy
from bpy.app.handlers import persistent

DEFAULT = re.compile(r"^(Cube|Cylinder|Cone|Sphere|Icosphere|UVSphere|Plane|Torus|Circle|Mesh|Object|Text|Suzanne)(\.\d+)?$")


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {}
    for i in range(0, len(argv) - 1, 2):
        if argv[i].startswith("--"):
            out[argv[i][2:]] = argv[i + 1]
    return out


def stamp_groups(scene):
    n = 0
    for obj in scene.objects:
        if obj.parent is not None or obj.type not in {"MESH", "CURVE", "EMPTY"}:
            continue
        name = obj.name
        if name.startswith(("anchor.", "spot.", "camera.")) or DEFAULT.match(name) or "kei_group" in obj or "kei_id" in obj:
            continue
        obj["kei_group"] = name if name.startswith("object.") else name.split(".")[0]
        n += 1
    return n


def vrm_ready(kind):
    try:
        getattr(bpy.ops.import_scene if kind == "import" else bpy.ops.export_scene, "vrm").get_rna_type()
        return True
    except (AttributeError, KeyError):
        return False


def export_live(scene):
    glb, vrm = scene.get("kei_live_glb"), scene.get("kei_live_vrm")
    if glb:
        stamp_groups(scene)
        bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", export_extras=True, export_cameras=True, export_lights=True,
                                  export_import_convert_lighting_mode="RAW", export_apply=True, export_yup=True)
    if vrm and vrm_ready("export"):
        bpy.ops.export_scene.vrm(filepath=str(vrm))


@persistent
def kei_bridge_save_post(_path):
    scene = bpy.context.scene
    if scene and (scene.get("kei_live_glb") or scene.get("kei_live_vrm")):
        try:
            export_live(scene)
            print("[Kei] exported for Kei Studio")
        except Exception as error:
            print("[Kei] export failed:", error)


def main():
    a = args()
    live = a.get("live")
    if a.get("import"):
        source = Path(a["import"])
        bpy.ops.wm.read_homefile(use_empty=True)
        if source.suffix.lower() == ".vrm":
            if not vrm_ready("import"):
                print("[Kei] the VRM Add-on is not installed: install it, then open again")
                return
            bpy.ops.import_scene.vrm(filepath=str(source))
        else:
            bpy.ops.import_scene.gltf(filepath=str(source))
    scene = bpy.context.scene
    if live:
        scene["kei_live_vrm" if live.lower().endswith(".vrm") else "kei_live_glb"] = live
    print(f"[Kei] {stamp_groups(scene)} objects stamped with kei_group")
    names = {h.__name__ for h in bpy.app.handlers.save_post}
    if "kei_save_post" not in names and "kei_bridge_save_post" not in names:
        bpy.app.handlers.save_post.append(kei_bridge_save_post)
    if a.get("blend") and not bpy.data.filepath:
        Path(a["blend"]).parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=a["blend"])


main()
