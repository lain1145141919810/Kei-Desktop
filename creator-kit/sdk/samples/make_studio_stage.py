"""The fitting room Kei Model shows characters in (docs/sdk/STUDIO.md). Blender + Kei Scene Tools only.

    python make_studio_stage.py <out: app/assets/content> <VRM Add-on folder>
writes <out>/kei.studio-stage/: a plain, softly lit room with a low platform to stand on, a stool to sit on, and
performances that use Kei's own motions (kei.official-office), so any character can be checked standing, sitting
and holding something without other parts installed.
"""
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

OUT = Path(sys.argv[sys.argv.index("--") + 1 if "--" in sys.argv else 1]).resolve() / "kei.studio-stage"
sys.argv = [sys.argv[0], str(OUT), sys.argv[-1]]
sys.path.insert(0, str(Path(__file__).parent))
import make_blender_room as kit  # noqa: E402
import addon_utils  # noqa: E402

kit.enable_vrm_addon()
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
addon_utils.enable("kei_scene_tools", default_set=True, handle_error=lambda e: print("addon", e))
OUT.mkdir(parents=True, exist_ok=True)

kit.reset()
M = kit.material
paper, floor, platform, wood = M("paper wall", (0.74, 0.72, 0.69), 0.95), M("floor", (0.62, 0.60, 0.57), 0.85), M("platform", (0.80, 0.79, 0.77), 0.7), M("ash", (0.55, 0.43, 0.32), 0.5)
# A plain room all around (the view turns about her): floor and four walls, open above so the sun reaches in.
kit.box("floor", (14, 14, 0.1), (0, 0, -0.05), floor)
for name, size, at in (("wall.back", (14, 0.1, 6), (0, 6, 3)), ("wall.front", (14, 0.1, 6), (0, -6, 3)), ("wall.left", (0.1, 14, 6), (-6, 0, 3)), ("wall.right", (0.1, 14, 6), (6, 0, 3))):
    kit.box(name, size, at, paper)
bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=0.85, depth=0.06, location=(0, 0, 0.03))
disc = bpy.context.object
disc.name = "platform"
disc.data.materials.append(platform)
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.21, depth=0.44, location=(1.35, 0.1, 0.22))
stool = bpy.context.object
stool.name = "stool"
stool.data.materials.append(wood)


def place(kind, name, at, yaw):
    bpy.context.scene.cursor.location = at
    bpy.ops.kei.add_anchor(kind=kind, name=name)
    bpy.context.object.rotation_euler = (0, 0, math.radians(yaw))


place("stand", "center", (0, 0, 0.06), 0)
place("seat", "stool", (1.35, 0.1, 0.44), 0)


def camera(name, at, target, lens):
    bpy.context.scene.cursor.location = at
    bpy.ops.kei.add_camera(name=name, lens=lens)
    cam = bpy.context.object
    cam.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()


camera("full", (0.4, -3.6, 1.15), (0, 0, 0.85), 35)
camera("seat", (1.0, -2.6, 0.95), (1.35, 0.1, 0.7), 35)
# Soft, even light that does not follow the time of day: the character's own colours are what is judged here.
bpy.ops.object.light_add(type="SUN", location=(0, -2, 6), rotation=(math.radians(-55), math.radians(-25), 0))
sun = bpy.context.object
sun.data.energy = 1.1
bpy.ops.object.select_all(action="DESELECT")
sun.select_set(True)
bpy.context.view_layer.objects.active = sun
bpy.ops.kei.mark_light(kind="always")
for at, energy in (((-2.2, -2.0, 2.2), 14), ((2.4, -1.6, 1.8), 9)):
    bpy.ops.object.light_add(type="POINT", location=at)
    lamp = bpy.context.object
    lamp.data.energy = energy
    lamp.data.color = (1.0, 0.97, 0.93)
    bpy.ops.object.select_all(action="DESELECT")
    lamp.select_set(True)
    bpy.context.view_layer.objects.active = lamp
    bpy.ops.kei.mark_light(kind="always")

print("export", bpy.ops.kei.export_package(directory=str(OUT), package="kei.studio-stage", version="1.0.0", title="試着室",
                                           author="Kei", scene_name="fitting-room"))
# The performances: Kei's own motions (always installed), so any character can be checked at once.
manifest_path = OUT / "kei-content.json"
manifest = json.loads(manifest_path.read_text("utf-8"))
K = "kei.official-office/"
manifest.update({
    "description": "Kei Model のキャラクター確認用の部屋。立つ・座る・持つを、どのキャラクターでも確かめられます。",
    "license": "CC0-1.0",
    "performances": [
        {"id": "kei.studio-stage/stand", "title": "立つ", "scene": "kei.studio-stage/fitting-room", "anchor": {"type": "stand", "name": "anchor.stand.center"}, "camera": "camera.full", "motion": {"loop": K + "stand-idle"}},
        {"id": "kei.studio-stage/sit", "title": "座る", "scene": "kei.studio-stage/fitting-room", "anchor": {"type": "seat", "name": "anchor.seat.stool"}, "camera": "camera.seat", "motion": {"loop": K + "sit-talk"}},
        {"id": "kei.studio-stage/hold", "title": "持つ", "scene": "kei.studio-stage/fitting-room", "anchor": {"type": "seat", "name": "anchor.seat.stool"}, "camera": "camera.seat", "motion": {"loop": K + "sit-read"},
         "hold": [{"prop": K + "book", "hand": "left", "offset": [0, 0, 0], "rotation": [0, 0, 0]}]},
    ],
    "requires": [{"id": "kei.official-office"}],
    "redistribute": True,
})
for s in manifest.get("scenes", []):
    s["home"] = "anchor.stand.center"
    s["camera"] = "camera.full"
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")
print("stage", (OUT / "fitting-room.glb").stat().st_size)
