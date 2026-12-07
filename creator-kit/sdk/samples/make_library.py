"""Round 1 samples, as if from different authors (docs/sdk/DESIGN.md). Blender + VRM Add-on only.

    python make_library.py <samples dir> <VRM Add-on folder>
writes
    <samples>/author.library-scene/   a library with typed anchors (anchor.seat.*, anchor.stand.*) and objects with roles
    <samples>/author.reading-motions/ sitting, reading and looking up to talk, plus a book to hold — for any VRM
Nothing in the motions knows the library, and nothing in the library knows the motions: they meet through the
anchor type "seat" and the hand the book is held in.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Quaternion, Vector

ROOT = Path(sys.argv[sys.argv.index("--") + 1 if "--" in sys.argv else 1]).resolve()
sys.argv = [sys.argv[0], str(ROOT / "author.library-scene"), sys.argv[-1]]
sys.path.insert(0, str(Path(__file__).parent))
import make_blender_room as kit  # noqa: E402  (enable_vrm_addon, reset, material, box, pose, motion helpers)

SCENE, MOTIONS = ROOT / "author.library-scene", ROOT / "author.reading-motions"
for d in (SCENE, MOTIONS / "motions"):
    d.mkdir(parents=True, exist_ok=True)


def select(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def mark(obj, label, role):
    select(obj)
    bpy.ops.kei.mark_object(label=label, role=role)


def library():
    kit.reset()
    M = kit.material
    wall, floor, wood, dark_wood, rug = M("plaster", (0.86, 0.82, 0.74), 0.9), M("oak floor", (0.36, 0.24, 0.16), 0.5), M("walnut", (0.33, 0.20, 0.12), 0.45), M("dark walnut", (0.20, 0.12, 0.08), 0.5), M("rug", (0.45, 0.12, 0.14), 0.95)
    leather, brass, glow = M("green leather", (0.12, 0.28, 0.20), 0.45), M("brass", (0.80, 0.62, 0.30), 0.3, 0.9), M("lamp glow", (1.0, 0.85, 0.6), 0.4, emit=(1.0, 0.75, 0.45))
    magic = M("magic book", (0.20, 0.10, 0.35), 0.3, emit=(0.45, 0.25, 0.95))
    kit.box("floor", (8, 8, 0.1), (0, 0, -0.05), floor)
    kit.box("wall.back", (8, 0.12, 3.4), (0, 3.2, 1.7), wall)
    kit.box("wall.left", (0.12, 8, 3.4), (-3.6, 0, 1.7), wall)
    kit.box("rug", (2.6, 1.8, 0.01), (-0.2, 0.3, 0.005), rug)
    # Shelves along the back wall, with rows of books in a few colours.
    shelf = kit.box("object.shelf", (3.2, 0.36, 2.6), (-1.4, 2.95, 1.3), dark_wood)
    mark(shelf, "本棚", "bookshelf")
    colours = [M(f"book {i}", c, 0.7) for i, c in enumerate([(0.55, 0.12, 0.10), (0.12, 0.25, 0.45), (0.72, 0.58, 0.30), (0.15, 0.35, 0.20), (0.35, 0.18, 0.40)])]
    for row in range(4):
        x = -2.9
        while x < 0.1:
            w = 0.05 + 0.04 * ((int(x * 97) + row) % 3)
            h = 0.26 + 0.06 * ((int(x * 53) + row) % 3)
            kit.box("book", (w, 0.24, h), (x, 2.72, 0.25 + row * 0.6 + h / 2), colours[(int(x * 31) + row) % 5], parent=shelf)
            x += w + 0.01
    # The armchair: the seat anchor sits on the cushion, facing out of the chair.
    chair = kit.box("armchair.seat", (0.78, 0.72, 0.42), (0.9, 0.9, 0.21), leather)
    kit.box("armchair.back", (0.78, 0.18, 0.62), (0.9, 1.21, 0.62), leather)
    for dx in (-0.39, 0.39):
        kit.box("armchair.arm", (0.12, 0.72, 0.6), (0.9 + dx, 0.9, 0.3), leather)
    # A reading lamp.
    kit.box("lamp.pole", (0.04, 0.04, 1.5), (1.55, 1.3, 0.75), brass)
    bpy.ops.mesh.primitive_cone_add(radius1=0.22, radius2=0.08, depth=0.22, location=(1.55, 1.3, 1.55))
    shade = bpy.context.object
    shade.data.materials.append(glow)
    # A lectern with a glowing book: the user decides what it does (by default it is the agents' console).
    kit.box("lectern", (0.5, 0.4, 1.0), (-2.4, 0.4, 0.5), wood)
    book = kit.box("object.magic-book", (0.42, 0.32, 0.06), (-2.4, 0.4, 1.05), magic)
    mark(book, "魔法の本", "agent-console")
    bpy.ops.mesh.primitive_plane_add(size=1, location=(-2.4, 0.4, 1.085))
    page = bpy.context.object
    page.scale = (0.38, 0.28, 1)
    bpy.ops.object.transform_apply(scale=True)
    page.data.materials.append(M("page", (0.95, 0.92, 0.85), 0.8))
    select(page)
    bpy.ops.kei.mark_screen(kind="agent")
    page.parent = book
    page.matrix_parent_inverse = book.matrix_world.inverted()
    clock = kit.box("object.clock", (0.36, 0.06, 0.36), (1.6, 3.12, 2.4), brass)
    mark(clock, "柱時計", "calendar")
    # A tall window on the left wall, glowing with the daylight, and a place to stand at it.
    sky = M("window glass", (0.8, 0.9, 1.0), 0.1, emit=(0.85, 0.92, 1.0))
    glass = kit.box("window", (0.04, 1.4, 1.8), (-3.52, -0.6, 1.6), sky)
    select(glass)
    bpy.ops.kei.mark_window()
    # Places, with the add-on (Kei panel → 場所を置く): she faces the arrow's front (Blender -Y); turn it with Z.
    def place(kind, name, at, yaw):
        bpy.context.scene.cursor.location = at
        bpy.ops.kei.add_anchor(kind=kind, name=name)
        bpy.context.object.rotation_euler = (0, 0, math.radians(yaw))
    place("seat", "armchair", (0.9, 0.82, 0.42), 0)
    place("stand", "home", (-0.4, 0.2, 0), 0)
    place("stand", "lectern", (-2.4, -0.15, 0), 180)
    place("window", "view", (-2.85, -0.6, 0), -90)
    # Waypoints, so the walk to the window goes around the armchair and the lectern.
    place("walk", "aisle", (0.1, -0.5, 0), 0)
    place("walk", "by-window", (-1.6, -0.9, 0), 0)

    def camera(name, at, target, lens):
        bpy.context.scene.cursor.location = at
        bpy.ops.kei.add_camera(name=name, lens=lens)
        cam = bpy.context.object
        cam.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    camera("wide", (0.2, -4.2, 1.7), (-0.4, 1.0, 0.9), 28)
    camera("reading", (0.15, -0.9, 1.25), (0.9, 0.85, 0.85), 38)
    camera("lectern", (-1.2, -1.6, 1.5), (-2.4, 0.2, 1.0), 35)
    camera("window", (-0.6, -2.6, 1.5), (-2.8, -0.6, 1.2), 32)
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 6), rotation=(math.radians(-50), math.radians(30), 0))
    sun = bpy.context.object
    sun.data.energy = 1.2
    select(sun)
    bpy.ops.kei.mark_light(kind="sun")
    bpy.ops.object.light_add(type="POINT", location=(1.5, 1.2, 1.5))
    lamp = bpy.context.object
    lamp.data.energy = 25
    lamp.data.color = (1.0, 0.8, 0.55)
    select(lamp)
    bpy.ops.kei.mark_light(kind="lamp")
    bpy.ops.object.light_add(type="POINT", location=(-2.4, 0.3, 1.5))
    glow_light = bpy.context.object
    glow_light.data.energy = 8
    glow_light.data.color = (0.6, 0.45, 1.0)
    select(glow_light)
    bpy.ops.kei.mark_light(kind="always")
    # Export with the add-on: library.glb and the scene entry in kei-content.json (the rest of the file is kept).
    print("export", bpy.ops.kei.export_package(directory=str(SCENE), package="author.library-scene", version="1.1.0", title="古い図書館",
                                               author="見本の作者A（部屋）", scene_name="library"))
    print("library", (SCENE / "library.glb").stat().st_size)


def reading_motions():
    kit.reset()
    bpy.ops.icyp.make_basic_armature(tall=1.55, head_ratio=6.0)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    bones = kit.human_bones(arm)
    for extra in ("left_upper_leg", "left_lower_leg", "right_upper_leg", "right_lower_leg", "left_foot", "right_foot"):
        b = getattr(arm.data.vrm_addon_extension.vrm1.humanoid.human_bones, extra).node.bone_name
        if b:
            bones[extra] = b
    kit.OUT = MOTIONS
    legs = {"left_upper_leg": (-88, 0, 4), "right_upper_leg": (-88, 0, -4), "left_lower_leg": (92, 0, 0), "right_lower_leg": (92, 0, 0)}

    # Arms are aimed, not guessed: each segment gets a direction in the room (Blender axes: +X her left, -Y her front,
    # +Z up) and the rotation is worked out through its parents, as an animator would point a limb.
    def euler(d):
        return Euler([math.radians(v) for v in d], "YXZ").to_quaternion()

    def arms(torso, left_upper, left_fore, right_upper, right_fore, roll=0):
        parent = euler(torso.get("spine", (0, 0, 0))) @ euler(torso.get("chest", (0, 0, 0)))
        out = {}
        for side, rest, upper, fore, sign in (("left", Vector((1, 0, 0)), left_upper, left_fore, 1), ("right", Vector((-1, 0, 0)), right_upper, right_fore, -1)):
            up_world = rest.rotation_difference(Vector(upper).normalized())
            fore_world = (up_world @ rest).rotation_difference(Vector(fore).normalized()) @ up_world
            out[f"{side}_upper_arm"] = parent.inverted() @ up_world
            out[f"{side}_lower_arm"] = up_world.inverted() @ fore_world
            # Palms turned up toward the face, to hold an open book.
            out[f"{side}_hand"] = Quaternion(Vector((1, 0, 0)) * sign, math.radians(roll))
        return out
    torso = {"spine": (6, 0, 0), "chest": (4, 0, 0)}
    # Holding the book in both hands above the lap, eyes on it.
    holding = {**torso, **arms(torso, (0.25, -0.35, -0.9), (-0.45, -0.85, 0.25), (-0.25, -0.35, -0.9), (0.45, -0.85, 0.25), roll=-60), "neck": (10, 0, 0), "head": (18, 0, 0)}
    reading = []
    for i, t in enumerate((0, 2.5, 5, 7.5, 10)):
        breathe = (1.5 if i % 2 else 0)
        pose = dict(holding)
        if i == 3:      # a page is turned once in a while: the right hand lifts across
            pose.update(arms(torso, (0.25, -0.35, -0.9), (-0.45, -0.85, 0.25), (-0.15, -0.5, -0.85), (0.75, -0.55, 0.45), roll=-60))
        reading.append((t, {**legs, **pose, "chest": (4 + breathe, 0, 0), "head": (18 - breathe, 0, 0)}))
    kit.motion(arm, bones, "sit-read", reading)
    # Looking up from the book to talk: the book rests in the left hand on the lap, the right hand is free to gesture.
    up_torso = {"spine": (-2, 0, 0), "chest": (-3, 0, 0)}
    talking = {**legs, **up_torso, **arms(up_torso, (0.25, -0.3, -0.92), (-0.3, -0.9, 0.1), (-0.3, -0.15, -0.95), (-0.1, -0.7, -0.7), roll=-40), "neck": (-2, 0, 0), "head": (-4, 0, 0)}
    kit.motion(arm, bones, "sit-talk", [(0, talking), (2, {**talking, "head": (-6, 0, 4)}), (4, talking)])
    # For sequences: getting up, walking, sitting down, stretching, looking out of the window.
    standing = {**kit.ARMS_DOWN, "left_upper_leg": (0, 0, 0), "right_upper_leg": (0, 0, 0), "left_lower_leg": (0, 0, 0), "right_lower_leg": (0, 0, 0), "spine": (0, 0, 0), "chest": (0, 0, 0), "neck": (0, 0, 0), "head": (0, 0, 0)}
    seated = {**legs, **holding}
    lean = {**legs, "spine": (25, 0, 0), "chest": (10, 0, 0), "left_upper_arm": (-30, 70, 0), "right_upper_arm": (-30, -70, 0), "left_lower_arm": (0, 0, -20), "right_lower_arm": (0, 0, 20)}
    kit.motion(arm, bones, "stand-up", [(0, seated), (0.5, lean), (1.2, standing)])
    kit.motion(arm, bones, "sit-down", [(0, standing), (0.7, {**lean, "left_upper_leg": (-60, 0, 4), "right_upper_leg": (-60, 0, -4), "left_lower_leg": (70, 0, 0), "right_lower_leg": (70, 0, 0)}), (1.2, seated)])
    walk = []
    for i, t in enumerate((0, 0.25, 0.5, 0.75, 1.0)):
        ph = [1, 0, -1, 0, 1][i]
        walk.append((t, {**standing, "left_upper_leg": (-24 * ph, 0, 0), "right_upper_leg": (24 * ph, 0, 0),
                         "left_lower_leg": (8 + 28 * max(0, -ph) if ph else 30, 0, 0), "right_lower_leg": (8 + 28 * max(0, ph) if ph else 30, 0, 0),
                         "left_upper_arm": (16 * ph, 74, 0), "right_upper_arm": (-16 * ph, -74, 0), "chest": (2, 4 * ph, 0), "head": (-2, -3 * ph, 0)}))
    kit.motion(arm, bones, "walk", walk)
    up = {"left_upper_arm": (0, -70, 0), "right_upper_arm": (0, 70, 0), "left_lower_arm": (0, 0, 0), "right_lower_arm": (0, 0, 0)}
    kit.motion(arm, bones, "stretch", [(0, standing), (0.8, {**standing, **up, "spine": (-8, 0, 0), "chest": (-6, 0, 0), "head": (-14, 0, 0)}),
                                        (1.8, {**standing, **up, "spine": (-10, 0, 0), "chest": (-8, 0, 0), "head": (-16, 0, 0)}), (2.6, standing)])
    gaze = {**standing, "head": (-6, 0, 0), "neck": (-3, 0, 0), "left_upper_arm": (-12, 66, 0), "right_upper_arm": (-12, -66, 0), "left_lower_arm": (0, 0, -55), "right_lower_arm": (0, 0, 55)}
    kit.motion(arm, bones, "gaze-out", [(0, gaze), (3, {**gaze, "head": (-8, 8, 0)}), (6, {**gaze, "head": (-5, -6, 0)}), (9, gaze)])
    kit.motion(arm, bones, "stand-idle", [(0, {**kit.ARMS_DOWN, "chest": (0, 0, 0)}), (2, {**kit.ARMS_DOWN, "chest": (-2, 0, 0), "head": (2, 0, 3)}), (4, {**kit.ARMS_DOWN, "chest": (0, 0, 0)})])


def book_prop():
    kit.reset()
    cover, paper = kit.material("cover", (0.45, 0.10, 0.10), 0.6), kit.material("paper", (0.96, 0.93, 0.85), 0.9)
    # An open book, its spine along the X axis of the hand; origin where the hand holds it.
    kit.box("left page block", (0.11, 0.16, 0.018), (-0.058, 0, 0), paper)
    kit.box("right page block", (0.11, 0.16, 0.018), (0.058, 0, 0), paper)
    kit.box("cover", (0.24, 0.17, 0.006), (0, 0, -0.012), cover)
    bpy.ops.export_scene.gltf(filepath=str(MOTIONS / "book.glb"), export_format="GLB", export_apply=True, export_yup=True)
    print("book", (MOTIONS / "book.glb").stat().st_size)


kit.enable_vrm_addon()
# Kei Scene Tools (sdk/blender/kei_scene_tools), the add-on a creator installs; the room below is made with its buttons.
import addon_utils  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
addon_utils.enable("kei_scene_tools", default_set=True, handle_error=lambda e: print("addon", e))
library()
reading_motions()
book_prop()
