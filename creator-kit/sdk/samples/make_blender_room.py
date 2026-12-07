"""Builds the sample content package with Blender only (docs/sdk/WORKFLOW.md).

    blender --background --python make_blender_room.py -- <out dir> <folder that holds the VRM Add-on as io_scene_vrm>
    (or: python -m pip install bpy==4.2.0; python make_blender_room.py <out dir> <that folder>)

Everything here is what a creator does by hand in Blender's UI, written down so it can be checked:
  1. VRM Add-on → Add VRM Humanoid (with the template body)          → robo.vrm      (File → Export → VRM)
  2. Pose the same armature, insert keyframes                         → *.vrma        (File → Export → VRM Animation)
  3. Model a room; Empty "spot.*", Camera "camera.*", Custom Properties kei_object / kei_action / kei_screen
                                                                      → room.glb      (File → Export → glTF 2.0, Include: Custom Properties, Cameras, Punctual Lights)
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Quaternion, Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
OUT = Path(args[0]).resolve()
ADDON = Path(args[1]).resolve()
OUT.mkdir(parents=True, exist_ok=True)


def enable_vrm_addon():
    """The VRM Add-on, from its release zip (unpacked) or as installed in Blender (Edit → Preferences → Add-ons)."""
    import importlib
    for name in ("io_scene_vrm", "VRM_Addon_for_Blender-release", "bl_ext.blender_org.vrm"):
        try:
            if ADDON.is_dir():
                sys.path.insert(0, str(ADDON))
            import addon_utils
            importlib.import_module(name)
            if addon_utils.enable(name, default_set=True, handle_error=lambda e: print("addon", e)):
                return name
        except ImportError:
            continue
    raise SystemExit("VRM Add-on could not be loaded")


def reset():
    # Empty the file but keep the add-on (read_factory_settings would unload it).
    for collection in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.cameras,
                       bpy.data.lights, bpy.data.actions, bpy.data.images):
        for item in list(collection):
            collection.remove(item)


def material(name, rgb, rough=0.6, metal=0.0, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if emit:
        p.inputs["Emission Color"].default_value = (*emit, 1)
        p.inputs["Emission Strength"].default_value = 1.0
    return m


def box(name, size, at, mat, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    o = bpy.context.object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(mat)
    if parent:
        o.parent = parent
        o.matrix_parent_inverse = parent.matrix_world.inverted()
    return o


# ---------------------------------------------------------------- 1. character
def make_character(addon):
    reset()
    bpy.ops.icyp.make_basic_armature(tall=1.55, head_ratio=6.0)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    arm.name = "Robo"
    ext = arm.data.vrm_addon_extension
    ext.spec_version = "1.0"
    meta = ext.vrm1.meta
    meta.vrm_name = "Blender Robo"
    if not len(meta.authors):
        meta.authors.add()
    meta.authors[0].value = "Kei SDK sample"
    meta.license_url = "https://vrm.dev/licenses/1.0/"
    meta.avatar_permission = "everyone"
    meta.commercial_usage = "corporation"
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        bpy.data.objects.remove(o)
    make_body(arm)
    path = OUT / "robo.vrm"
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    result = bpy.ops.export_scene.vrm(filepath=str(path), armature_object_name=arm.name)
    print("character", result, path.stat().st_size)
    return arm


def make_body(arm):
    """A simple robot: one rounded part per bone, each bound rigidly to its bone (vertex group, weight 1),
    joined into one skinned mesh. Eyes have shape keys for the VRM expressions blink and happy."""
    shell = material("robo shell", (0.88, 0.90, 0.94), 0.35)
    joint = material("robo joint", (0.22, 0.25, 0.30), 0.5, 0.3)
    eye = material("robo eye", (0.15, 0.75, 1.0), 0.2, emit=(0.15, 0.75, 1.0))
    parts = []
    sizes = {"hips": 0.13, "spine": 0.12, "chest": 0.14, "upper_chest": 0.14, "neck": 0.04, "head": 0.13,
             "upper_arm": 0.045, "lower_arm": 0.04, "hand": 0.04, "upper_leg": 0.065, "lower_leg": 0.055, "foot": 0.05, "shoulder": 0.035}
    for bone in arm.data.bones:
        key = next((k for k in sorted(sizes, key=len, reverse=True) if bone.name.split(".")[0].startswith(k)), None)
        if not key:
            continue
        head, tail = arm.matrix_world @ bone.head_local, arm.matrix_world @ bone.tail_local
        length = max((tail - head).length, 0.02)
        radius = sizes[key]
        if key == "head":
            bpy.ops.mesh.primitive_uv_sphere_add(radius=radius, location=(head + tail) / 2 + Vector((0, 0, 0.03)), segments=24, ring_count=16)
            o = bpy.context.object
            o.scale = (1.0, 0.95, 1.05)
        else:
            bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=length, vertices=16, location=(head + tail) / 2)
            o = bpy.context.object
            o.rotation_euler = (tail - head).to_track_quat("Z", "Y").to_euler()
            bpy.ops.object.modifier_add(type="BEVEL")
            o.modifiers[-1].width = radius * 0.45
            o.modifiers[-1].segments = 3
            bpy.ops.object.modifier_apply(modifier=o.modifiers[-1].name)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        o.data.materials.append(joint if key in ("neck", "shoulder", "hand", "foot") else shell)
        o.vertex_groups.new(name=bone.name).add(range(len(o.data.vertices)), 1.0, "REPLACE")
        parts.append(o)
        if key == "head":
            # Eyes where the rig's eye bones are, so glasses and gaze line up with what is drawn.
            eye_bones = {(-1 if "R" in b.name.split(".")[-1] else 1): b for b in arm.data.bones if b.name.split(".")[0] == "eye"}
            for side in (-1, 1):
                eb = eye_bones.get(side)
                at = (arm.matrix_world @ eb.head_local) if eb else o.location + Vector((side * 0.045, 0, 0.01))
                bpy.ops.mesh.primitive_uv_sphere_add(radius=0.022, location=Vector((at.x, o.location.y - radius * 0.93, at.z)), segments=12, ring_count=8)
                e = bpy.context.object
                e.scale = (1, 0.4, 1.3)
                bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
                e.data.materials.append(eye)
                e.vertex_groups.new(name=bone.name).add(range(len(e.data.vertices)), 1.0, "REPLACE")
                parts.append(e)
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    body = bpy.context.object
    body.name = "RoboBody"
    # Shape keys on the eyes only: blink flattens them, happy turns them into arcs.
    body.shape_key_add(name="Basis")
    eye_index = [i for i, m in enumerate(body.data.materials) if m.name.startswith("robo eye")][0]
    eye_verts = {v for p in body.data.polygons if p.material_index == eye_index for v in p.vertices}
    centre = {}
    for side in (-1, 1):
        vs = [body.data.vertices[i].co for i in eye_verts if (body.data.vertices[i].co.x > 0) == (side > 0)]
        centre[side] = sum(vs, Vector()) / len(vs)
    for name, fn in (("blink", lambda co, c: Vector((co.x, co.y, c.z + (co.z - c.z) * 0.08))),
                     ("happy", lambda co, c: Vector((co.x, co.y, c.z + (co.z - c.z) * 0.35 + 0.012 * (1 - min(1, abs(co.x - c.x) / 0.022)))))):
        key = body.shape_key_add(name=name)
        for i in eye_verts:
            co = body.data.vertices[i].co
            key.data[i].co = fn(co, centre[1 if co.x > 0 else -1])
    body.parent = arm
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    preset = arm.data.vrm_addon_extension.vrm1.expressions.preset
    for name in ("blink", "happy"):
        bind = getattr(preset, name).morph_target_binds.add()
        bind.node.mesh_object_name = body.name
        bind.index = name
        bind.weight = 1.0
    return body


# ---------------------------------------------------------------- 2. motions
def human_bones(arm):
    hb = arm.data.vrm_addon_extension.vrm1.humanoid.human_bones
    out = {}
    for name in ("hips", "spine", "chest", "upper_chest", "neck", "head", "left_upper_arm", "left_lower_arm", "left_hand",
                 "right_upper_arm", "right_lower_arm", "right_hand", "left_shoulder", "right_shoulder"):
        bone = getattr(hb, name, None)
        if bone and bone.node.bone_name:
            out[name] = bone.node.bone_name
    return out


def pose(arm, bones, frame, rotations):
    """rotations: {human bone: (x, y, z) degrees}, about Blender's axes (Z up, she faces -Y) in the bone's rest frame,
    applied Y first, then X, then Z. From the T-pose: arms go down with Y (left +, right -), forward with X (-),
    and elbows bend forward with Z (left -, right +). A child turns with its parent."""
    for human, deg in rotations.items():
        name = bones.get(human)
        if not name:
            continue
        pb = arm.pose.bones[name]
        pb.rotation_mode = "QUATERNION"
        rest = arm.data.bones[name].matrix_local.to_quaternion()
        world = deg if isinstance(deg, Quaternion) else Euler([math.radians(v) for v in deg], "YXZ").to_quaternion()
        pb.rotation_quaternion = rest.inverted() @ world @ rest
        pb.keyframe_insert("rotation_quaternion", frame=frame)


ARMS_DOWN = {"left_upper_arm": (0, 74, 0), "right_upper_arm": (0, -74, 0), "left_lower_arm": (0, 0, -8), "right_lower_arm": (0, 0, 8)}


def motion(arm, bones, name, keys, fps=30):
    """keys: [(seconds, {bone: degrees})]; every bone named anywhere is keyed in every key."""
    arm.animation_data_clear()
    names = sorted({b for _, r in keys for b in r})
    for t, rot in keys:
        full = {b: rot.get(b, (0, 0, 0)) for b in names}
        pose(arm, bones, round(t * fps) + 1, full)
    scene = bpy.context.scene
    scene.render.fps = fps
    scene.frame_start = 1
    scene.frame_end = round(keys[-1][0] * fps) + 1
    arm.animation_data.action.name = name
    for fc in arm.animation_data.action.fcurves:
        for k in fc.keyframe_points:
            k.interpolation = "BEZIER"
    path = OUT / "motions" / f"{name}.vrma"
    path.parent.mkdir(exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    result = bpy.ops.export_scene.vrma(filepath=str(path), armature_object_name=arm.name)
    print("motion", name, result, path.stat().st_size)


def make_motions(arm):
    bones = human_bones(arm)
    print("bones", bones)
    A = ARMS_DOWN
    def mix(*parts):
        out = {}
        for p in parts:
            out.update(p)
        return out
    # Standing and breathing.
    motion(arm, bones, "idle", [
        (0.0, mix(A, {"chest": (0, 0, 0), "head": (0, 0, 0)})),
        (2.0, mix(A, {"chest": (-2, 0, 0), "head": (2, 0, 3)})),
        (4.0, mix(A, {"chest": (0, 0, 0), "head": (0, 0, 0)})),
    ])
    # Typing at a desk: upper arms down and a little forward, elbows bent, hands tapping in turn, head lowered.
    arms = {"left_upper_arm": (-25, 70, 0), "right_upper_arm": (-25, -70, 0), "left_lower_arm": (0, 0, -75), "right_lower_arm": (0, 0, 75),
            "head": (12, 0, 0), "chest": (5, 0, 0)}
    typing = []
    for i, t in enumerate([0, 0.2, 0.4, 0.6, 0.8]):
        left, right = (10, -3) if i % 2 == 0 else (-3, 10)
        typing.append((t, mix(arms, {"left_hand": (0, -left, 0), "right_hand": (0, right, 0)})))
    motion(arm, bones, "type", typing)
    # Stretching once after work: arms up, then back down.
    up = {"left_upper_arm": (0, -72, 0), "right_upper_arm": (0, 72, 0), "left_lower_arm": (0, 0, 0), "right_lower_arm": (0, 0, 0)}
    motion(arm, bones, "stretch", [
        (0.0, mix(arms)), (0.6, mix(up, {"chest": (-8, 0, 0), "head": (-12, 0, 0)})),
        (1.3, mix(up, {"chest": (-10, 0, 0), "head": (-14, 0, 0)})),
        (2.0, mix(A, {"chest": (0, 0, 0), "head": (0, 0, 0)})),
    ])
    # Waving when a task is done: the right arm comes up to the side, the forearm up, then the hand waves.
    raised = {"left_upper_arm": A["left_upper_arm"], "left_lower_arm": A["left_lower_arm"], "right_upper_arm": (-10, -15, 0), "right_lower_arm": (0, 80, 0), "head": (0, 0, -6)}
    motion(arm, bones, "wave-start", [(0.0, mix(A, {"head": (0, 0, 0)})), (0.5, raised)])
    motion(arm, bones, "wave", [(0.0, raised), (0.35, mix(raised, {"right_hand": (0, 0, 25)})), (0.7, mix(raised, {"right_hand": (0, 0, -25)})), (1.0, raised)])
    # Asking: head tilted, right hand up at the chin.
    chin = {"left_upper_arm": A["left_upper_arm"], "left_lower_arm": A["left_lower_arm"], "right_upper_arm": (-25, -68, 0), "right_lower_arm": (0, 0, 125)}
    motion(arm, bones, "ask", [
        (0.0, mix(chin, {"head": (0, 0, 10)})), (1.5, mix(chin, {"head": (4, 0, 14)})), (3.0, mix(chin, {"head": (0, 0, 10)})),
    ])


# ---------------------------------------------------------------- 3. scene
def make_scene():
    reset()
    wall = material("wall", (0.80, 0.76, 0.70), 0.9)
    floor = material("floor", (0.42, 0.30, 0.22), 0.55)
    wood = material("desk", (0.55, 0.40, 0.28), 0.5)
    dark = material("monitor", (0.08, 0.08, 0.09), 0.3, 0.4)
    green = material("leaves", (0.18, 0.45, 0.22), 0.7)
    pot = material("pot", (0.75, 0.42, 0.30), 0.8)
    sky = material("window", (0.75, 0.85, 1.0), 0.2, emit=(0.75, 0.85, 1.0))
    box("floor", (7, 7, 0.1), (0, 0, -0.05), floor)
    box("wall.back", (7, 0.1, 3), (0, 3.5, 1.5), wall)
    box("wall.left", (0.1, 7, 3), (-3.5, 0, 1.5), wall)
    box("window", (1.6, 0.02, 1.1), (-1.2, 3.44, 1.7), sky)
    desk = box("desk", (1.4, 0.7, 0.05), (1.6, 0.75, 0.74), wood)
    for dx in (-0.65, 0.65):
        for dy in (-0.3, 0.3):
            box("desk.leg", (0.05, 0.05, 0.72), (1.6 + dx, 0.75 + dy, 0.36), wood)
    # The monitor: clickable, with a screen that shows the agent's real state.
    monitor = box("object.monitor", (0.62, 0.04, 0.38), (1.6, 0.95, 1.12), dark)
    monitor["kei_object"] = "モニター"
    monitor["kei_action"] = "open:sessions"
    box("monitor.stand", (0.06, 0.06, 0.2), (1.6, 0.98, 0.86), dark, parent=monitor)
    bpy.ops.mesh.primitive_plane_add(size=1, location=(1.6, 0.925, 1.12), rotation=(math.radians(90), 0, 0))
    screen = bpy.context.object
    screen.name = "monitor.screen"
    screen.scale = (0.56, 0.32, 1)
    bpy.ops.object.transform_apply(scale=True)
    screen.data.materials.append(material("screen", (0.05, 0.08, 0.12), 0.2))
    screen["kei_screen"] = "agent"
    screen.parent = monitor
    screen.matrix_parent_inverse = monitor.matrix_world.inverted()
    # A wall clock that shows the real time.
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0.9, 3.44, 2.2), rotation=(math.radians(90), 0, 0))
    clock = bpy.context.object
    clock.name = "clock"
    clock.scale = (0.5, 0.28, 1)
    bpy.ops.object.transform_apply(scale=True)
    clock.data.materials.append(material("clock", (0.1, 0.1, 0.1), 0.5))
    clock["kei_screen"] = "clock"
    # A plant to click.
    plant = box("object.plant", (0.3, 0.3, 0.35), (-2.4, 2.4, 0.175), pot)
    plant["kei_object"] = "観葉植物"
    bpy.ops.mesh.primitive_ico_sphere_add(radius=0.42, location=(-2.4, 2.4, 0.75))
    leaves = bpy.context.object
    leaves.name = "plant.leaves"
    leaves.data.materials.append(green)
    leaves.parent = plant
    leaves.matrix_parent_inverse = plant.matrix_world.inverted()
    # Where she stands. An empty's -Y (Blender's "front") is the way she faces.
    for name, at, yaw in (("spot.home", (0, 0, 0), 0), ("spot.desk", (1.6, 0.32, 0), 180), ("spot.window", (-1.2, 2.6, 0), 0)):
        bpy.ops.object.empty_add(type="SINGLE_ARROW", location=at, rotation=(0, 0, math.radians(yaw)))
        bpy.context.object.name = name
    # Cameras.
    def camera(name, at, target, lens=40):
        bpy.ops.object.camera_add(location=at)
        cam = bpy.context.object
        cam.name = name
        cam.data.lens = lens
        cam.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    camera("camera.main", (0.4, -4.6, 1.45), (0.2, 0.2, 0.95), 35)
    camera("camera.desk", (0.2, -1.3, 1.5), (1.6, 0.4, 1.0), 32)
    camera("camera.window", (0.6, -0.8, 1.5), (-1.2, 2.6, 1.0), 35)
    # Light: the sun through the window and a lamp.
    bpy.ops.object.light_add(type="SUN", location=(-2, 4, 5), rotation=(math.radians(-40), math.radians(-25), 0))
    bpy.context.object.data.energy = 2.2
    bpy.context.object.name = "sun"
    bpy.ops.object.light_add(type="POINT", location=(1.2, -0.5, 2.6))
    bpy.context.object.data.energy = 18
    bpy.context.object.name = "lamp"
    path = OUT / "room.glb"
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_extras=True, export_cameras=True, export_lights=True,
                              export_import_convert_lighting_mode="RAW", export_apply=True, export_yup=True)
    print("scene", path.stat().st_size)


if __name__ == "__main__":
    addon = enable_vrm_addon()
    arm = make_character(addon)
    make_motions(arm)
    make_scene()
