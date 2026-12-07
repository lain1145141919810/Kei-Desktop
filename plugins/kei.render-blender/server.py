"""Runs inside Blender (Render API v2 sample, docs/sdk/RENDER.md). Reads one JSON request per line on stdin, answers one
line on stdout that starts with "KEI ". Loads the scene GLB and the VRM once (by hash), puts the character in Kei's pose,
sets Kei's camera and renders a still.

    blender --background --factory-startup --python server.py -- [VRM Add-on folder]
    (or a Python with the bpy module: python server.py -- [folder])
"""
import json
import math
import sys
import time
import traceback
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
C = Quaternion((1, 0, 0), math.radians(90))      # glTF / three.js (Y up) → Blender (Z up)
loaded = {"scene": None, "character": None, "armature": None, "bones": {}, "things": {}}


def say(**answer):
    sys.stdout.write("KEI " + json.dumps(answer) + "\n")
    sys.stdout.flush()


def enable_vrm():
    import addon_utils
    if ARGS and Path(ARGS[0]).is_dir():
        sys.path.insert(0, ARGS[0])
    for name in ("io_scene_vrm", "VRM_Addon_for_Blender-release", "bl_ext.blender_org.vrm", "bl_ext.user_default.vrm"):
        try:
            if addon_utils.enable(name, default_set=True):
                return True
        except Exception:
            continue
    return hasattr(bpy.ops.import_scene, "vrm")


def fresh():
    for collection in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.cameras, bpy.data.lights, bpy.data.images, bpy.data.actions):
        for item in list(collection):
            collection.remove(item)


def to_blender(v):
    return Vector((v[0], -v[2], v[1]))


def load(scene_file, character_file):
    if loaded["scene"] == scene_file and loaded["character"] == character_file:
        return
    fresh()
    bpy.ops.import_scene.gltf(filepath=scene_file, import_shading="NORMALS", export_import_convert_lighting_mode="RAW")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.vrm(filepath=character_file)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE" and o not in before)
    human = arm.data.vrm_addon_extension.vrm1.humanoid.human_bones
    bones = {}
    for name in dir(human):
        bone = getattr(human, name, None)
        node = getattr(bone, "node", None)
        if node is not None and getattr(node, "bone_name", ""):
            # left_upper_arm → leftUpperArm, the names of Kei's pose
            parts = name.split("_")
            bones[parts[0] + "".join(p.capitalize() for p in parts[1:])] = node.bone_name
    loaded.update(scene=scene_file, character=character_file, armature=arm, bones=bones, things={})


def pose(p):
    arm = loaded["armature"]
    root = p.get("root") or {}
    arm.location = to_blender(root.get("position", [0, 0, 0]))
    arm.rotation_mode = "XYZ"
    arm.rotation_euler = (0, 0, float(root.get("yaw", 0)))
    for human, q in (p.get("bones") or {}).items():
        name = loaded["bones"].get(human)
        if not name or name not in arm.pose.bones:
            continue
        x, y, z, w = q
        world = C @ Quaternion((w, x, y, z)) @ C.inverted()          # the rotation in Blender's axes
        rest = arm.data.bones[name].matrix_local.to_quaternion()
        pb = arm.pose.bones[name]
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = rest.inverted() @ world @ rest       # the same rotation, in the bone's own frame


def attach(attached, files):
    """Held props and worn things: imported once from their GLB, then put where Kei had them this frame."""
    seen = set()
    for a in attached or []:
        path = files.get(a.get("id"))
        if not path:
            continue
        seen.add(a["id"])
        root = loaded["things"].get(a["id"])
        if root is None:
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=path)
            root = bpy.data.objects.new("kei-thing", None)
            bpy.context.scene.collection.objects.link(root)
            for o in set(bpy.data.objects) - before - {root}:
                if o.parent is None:
                    o.parent = root
            loaded["things"][a["id"]] = root
        root.hide_render = False
        root.location = to_blender(a["position"])
        x, y, z, w = a["quaternion"]
        root.rotation_mode = "QUATERNION"
        root.rotation_quaternion = C @ Quaternion((w, x, y, z)) @ C.inverted()
        root.scale = (a.get("scale", 1),) * 3
    for key, root in loaded["things"].items():
        if key not in seen:
            root.hide_render = True


def camera(c, width, height):
    data = bpy.data.cameras.new("kei-camera")
    data.sensor_fit = "VERTICAL"
    data.angle_y = math.radians(float(c.get("fov", 35)))
    cam = bpy.data.objects.new("kei-camera", data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = to_blender(c["position"])
    x, y, z, w = c["quaternion"]
    cam.rotation_mode = "QUATERNION"
    cam.rotation_quaternion = C @ Quaternion((w, x, y, z))
    bpy.context.scene.camera = cam
    return cam


def render(req):
    started = time.time()
    load(req["scene"], req["character"])
    pose(req["pose"])
    attach(req["pose"].get("attached"), req.get("things") or {})
    for o in [o for o in bpy.data.objects if o.name.startswith("kei-camera")]:
        bpy.data.objects.remove(o)
    scene = bpy.context.scene
    w, h = int(req.get("width", 640)), int(req.get("height", 400))
    camera(req["pose"]["camera"], w, h)
    engine = req.get("engine", "cycles")
    scene.render.engine = "CYCLES" if engine == "cycles" else ("BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE")
    if scene.render.engine == "CYCLES":
        scene.cycles.device = "CPU"
        scene.cycles.samples = int(req.get("samples", 32))
        scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    scene.render.image_settings.file_format = "PNG"
    if scene.world is None:
        scene.world = bpy.data.worlds.new("kei-world")
    scene.world.color = (0.05, 0.05, 0.06)
    scene.render.filepath = req["out"]
    bpy.ops.render.render(write_still=True)
    return {"ok": True, "file": req["out"], "seconds": round(time.time() - started, 2), "engine": scene.render.engine}


def main():
    ready = enable_vrm()
    say(ok=True, ready=True, vrm=bool(ready), blender=bpy.app.version_string)
    for line in sys.stdin:
        try:
            req = json.loads(line)
            if req.get("op") == "render":
                say(**render(req))
            elif req.get("op") == "quit":
                break
            else:
                say(ok=False, error="unknown_op")
        except Exception as error:
            say(ok=False, error=str(error)[:300], trace=traceback.format_exc()[-800:])


main()
