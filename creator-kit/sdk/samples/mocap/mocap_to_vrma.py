"""Steps 2-5 of the camera workflow (docs/sdk/WORKFLOW.md), in Blender: landmarks → your VRM's bones → baked → VRMA.

    blender --background --python mocap_to_vrma.py -- <landmarks.json> <character.vrm> <out.vrma> [<VRM Add-on folder> | -]

What it does is what you would do by hand:
  1. import your VRM (VRM Add-on);
  2. one empty per landmark, keyed every frame (MediaPipe: x right, y down, z away → Blender: x, z, -y);
  3. retarget: a Damped Track constraint on each limb bone toward the next joint's empty (shoulder → elbow, …),
     the spine toward the shoulders, the head toward the nose, the hips turned with the hip line;
  4. bake with visual keying (Pose → Animation → Bake Action), constraints removed — from here it is an ordinary
     action you can clean up in the Graph Editor;
  5. export VRM Animation.
"""
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
LANDMARKS, CHARACTER, OUT = (Path(a).resolve() for a in args[:3])
ADDON = Path(args[3]).resolve() if len(args) > 3 and args[3] != "-" else Path("/nonexistent")


def enable_vrm_addon():
    """The VRM Add-on from a folder (the 4th argument; "-" for none), or as installed in Blender (Add-ons / Extensions)."""
    import addon_utils
    if ADDON.is_dir():
        sys.path.insert(0, str(ADDON))
    for name in ("io_scene_vrm", "VRM_Addon_for_Blender-release", "bl_ext.blender_org.vrm", "bl_ext.user_default.vrm"):
        try:
            addon_utils.enable(name, default_set=True)
        except Exception:
            continue
        try:
            bpy.ops.export_scene.vrma.get_rna_type()   # registered, not just a name that resolves lazily
            return
        except Exception:
            continue
    raise SystemExit("VRM Add-on could not be enabled (install it in Blender, or give its folder)")


def main():
    enable_vrm_addon()
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    data = json.loads(LANDMARKS.read_text())
    index = {name: i for i, name in enumerate(data["names"])}
    frames = data["frames"]
    scene = bpy.context.scene
    scene.render.fps = round(data["fps"])
    scene.frame_start, scene.frame_end = 1, len(frames)

    # 1. the character
    bpy.ops.import_scene.vrm(filepath=str(CHARACTER))
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    hb = arm.data.vrm_addon_extension.vrm1.humanoid.human_bones
    bone = lambda human: getattr(hb, human).node.bone_name or None

    # Scale the capture to the character: shoulder-to-ankle height of the person vs. of the rig.
    def at(frame, name):
        x, y, z, _ = frame[index[name]]
        return Vector((x, z, -y))
    person = sum(((at(f, "left_shoulder") + at(f, "right_shoulder")) / 2 - (at(f, "left_ankle") + at(f, "right_ankle")) / 2).length for f in frames[:30]) / min(30, len(frames))
    rig = (arm.matrix_world @ arm.data.bones[bone("left_upper_arm")].head_local - arm.matrix_world @ arm.data.bones[bone("left_foot")].head_local).length
    scale = rig / person
    hips = arm.matrix_world @ arm.data.bones[bone("hips")].head_local

    # 2. empties for the landmarks, plus a few derived points
    def points(frame):
        p = {name: at(frame, name) for name in index}
        p["shoulders"] = (p["left_shoulder"] + p["right_shoulder"]) / 2
        p["hips"] = (p["left_hip"] + p["right_hip"]) / 2
        p["spine_mid"] = (p["shoulders"] * 0.4 + p["hips"] * 0.6)
        p["head_top"] = (p["left_ear"] + p["right_ear"]) / 2 + (p["shoulders"] - p["hips"]).normalized() * 0.12
        p["left_hand_tip"] = p["left_index"]
        p["right_hand_tip"] = p["right_index"]
        return {k: hips + (v - p["hips"]) * scale for k, v in p.items()}
    empties = {}
    first = points(frames[0])
    for name in first:
        e = bpy.data.objects.new("mp." + name, None)
        e.empty_display_size = 0.03
        scene.collection.objects.link(e)
        empties[name] = e
    for i, f in enumerate(frames):
        for name, v in points(f).items():
            empties[name].location = v
            empties[name].keyframe_insert("location", frame=i + 1)

    # 3. retarget with constraints
    track = [("hips", "spine_mid"), ("spine", "shoulders"), ("chest", "shoulders"), ("neck", "head_top"), ("head", "head_top"),
             ("left_upper_arm", "left_elbow"), ("left_lower_arm", "left_wrist"), ("left_hand", "left_hand_tip"),
             ("right_upper_arm", "right_elbow"), ("right_lower_arm", "right_wrist"), ("right_hand", "right_hand_tip"),
             ("left_upper_leg", "left_knee"), ("left_lower_leg", "left_ankle"), ("left_foot", "left_foot_index"),
             ("right_upper_leg", "right_knee"), ("right_lower_leg", "right_ankle"), ("right_foot", "right_foot_index")]
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    used = []
    for human, target in track:
        name = bone(human)
        if not name:
            continue
        pb = arm.pose.bones[name]
        c = pb.constraints.new("DAMPED_TRACK")
        c.target = empties[target]
        c.track_axis = "TRACK_Y"
        used.append(pb)
        if human == "hips":
            # The hip line decides which way she turns.
            lock = pb.constraints.new("LOCKED_TRACK")
            lock.target = empties["left_hip"]
            lock.track_axis = "TRACK_X" if (arm.data.bones[bone("left_upper_leg")].head_local.x > 0) else "TRACK_NEGATIVE_X"
            lock.lock_axis = "LOCK_Y"

    # 4. bake (visual keying), constraints removed
    bpy.ops.pose.select_all(action="SELECT")
    bpy.ops.nla.bake(frame_start=1, frame_end=len(frames), only_selected=False, visual_keying=True, clear_constraints=True,
                     use_current_action=False, bake_types={"POSE"})
    bpy.ops.object.mode_set(mode="OBJECT")
    for e in empties.values():
        bpy.data.objects.remove(e)
    arm.animation_data.action.name = OUT.stem

    # 5. export
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    print("export", bpy.ops.export_scene.vrma(filepath=str(OUT), armature_object_name=arm.name), OUT.stat().st_size, len(frames), "frames")


main()
