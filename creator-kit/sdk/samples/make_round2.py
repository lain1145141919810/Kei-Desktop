"""Round 2 samples (docs/sdk/MODEL.md), Blender + VRM Add-on only.

    python make_round2.py -- <samples dir> <VRM Add-on folder>
writes
    <samples>/author.accessories/   glasses, a beret and a satchel, each a plain GLB worn on a humanoid bone
    <samples>/author.robo-classic/  the robot again, exported as VRM 0.x with the old expression names (joy, blink)
Wearables are modelled around their own origin in Blender's axes; Kei puts the origin on the bone, in the humanoid's
axes (up = +Z in Blender, her front = -Y in Blender), so one wearable fits every character.
"""
import math
import sys
from pathlib import Path

import bpy

ROOT = Path(sys.argv[sys.argv.index("--") + 1 if "--" in sys.argv else 1]).resolve()
sys.argv = [sys.argv[0], str(ROOT / "author.robo-classic"), sys.argv[-1]]
sys.path.insert(0, str(Path(__file__).parent))
import make_blender_room as kit  # noqa: E402

ACC, CLASSIC = ROOT / "author.accessories", ROOT / "author.robo-classic"
for d in (ACC, CLASSIC):
    d.mkdir(parents=True, exist_ok=True)


def export(path):
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_apply=True, export_yup=True)
    print("wearable", path.name, path.stat().st_size)


def glasses():
    kit.reset()
    frame, lens = kit.material("frame", (0.08, 0.06, 0.05), 0.3, 0.6), kit.material("lens", (0.85, 0.92, 1.0), 0.05)
    # Clear lenses: glTF alpha blending from the Principled BSDF's Alpha.
    lens.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = 0.18
    lens.blend_method = "BLEND"
    for x in (-0.034, 0.034):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.026, minor_radius=0.003, location=(x, 0, 0), rotation=(math.radians(90), 0, 0))
        bpy.context.object.data.materials.append(frame)
        bpy.ops.mesh.primitive_cylinder_add(radius=0.024, depth=0.002, location=(x, 0, 0), rotation=(math.radians(90), 0, 0))
        bpy.context.object.data.materials.append(lens)
        # the temple, back to the ear
        kit.box("temple", (0.003, 0.11, 0.003), (x * 1.75, 0.055, 0.004), frame)
    kit.box("bridge", (0.016, 0.003, 0.003), (0, 0, 0.008), frame)
    export(ACC / "glasses.glb")


def beret():
    kit.reset()
    felt = kit.material("felt", (0.55, 0.12, 0.14), 0.95)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.1, location=(0, 0, 0), segments=32, ring_count=16)
    hat = bpy.context.object
    hat.scale = (1.15, 1.15, 0.38)
    bpy.ops.object.transform_apply(scale=True)
    hat.rotation_euler = (math.radians(-8), math.radians(10), 0)
    hat.data.materials.append(felt)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.006, depth=0.02, location=(0.02, 0, 0.04))
    bpy.context.object.data.materials.append(felt)
    export(ACC / "beret.glb")


def satchel():
    kit.reset()
    leather, buckle = kit.material("satchel leather", (0.42, 0.26, 0.14), 0.6), kit.material("buckle", (0.8, 0.65, 0.3), 0.3, 0.9)
    kit.box("bag", (0.06, 0.2, 0.16), (0, 0, 0), leather)
    kit.box("flap", (0.065, 0.205, 0.07), (0.001, 0, 0.05), leather)
    kit.box("buckle", (0.068, 0.03, 0.025), (0.002, 0, 0.02), buckle)
    export(ACC / "satchel.glb")


def classic_robot():
    """The same robot as author.robo, but VRM 0.x: the old format with joy/blink, as many existing models are."""
    kit.reset()
    bpy.ops.icyp.make_basic_armature(tall=1.5, head_ratio=5.5)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    arm.name = "RoboClassic"
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        bpy.data.objects.remove(o)
    body = kit.make_body(arm)
    bpy.data.materials["robo shell"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.95, 0.55, 0.25, 1)
    ext = arm.data.vrm_addon_extension
    ext.spec_version = "0.0"
    meta = ext.vrm0.meta
    meta.title = "Classic Robo"
    meta.version = "1.0"
    meta.author = "Kei SDK sample"
    meta.allowed_user_name = "Everyone"
    meta.violent_ussage_name = "Allow"
    meta.sexual_ussage_name = "Disallow"
    meta.commercial_ussage_name = "Allow"
    meta.license_name = "CC0"
    groups = ext.vrm0.blend_shape_master.blend_shape_groups
    for preset, key in (("joy", "happy"), ("blink", "blink")):
        g = next((x for x in groups if x.preset_name == preset), None)
        if g is None:
            g = groups.add()
            g.name = preset.capitalize()
            g.preset_name = preset
        b = g.binds.add()
        b.mesh.mesh_object_name = body.name
        b.index = key
        b.weight = 1.0
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    path = CLASSIC / "robo-classic.vrm"
    print("classic", bpy.ops.export_scene.vrm(filepath=str(path), armature_object_name=arm.name), path.stat().st_size)


kit.enable_vrm_addon()
glasses()
beret()
satchel()
classic_robot()
