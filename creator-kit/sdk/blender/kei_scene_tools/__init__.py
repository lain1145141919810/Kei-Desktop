"""Kei Scene Tools — make a room for Kei in Blender and export it as a Kei package (docs/sdk/SCENE.md).

Install: Edit → Preferences → Add-ons → Install… → kei_scene_tools.zip. The panel is in the 3D view's sidebar (N) → "Kei".
Everything it does is plain Blender data (object names and custom properties), so a scene stays editable without it.
"""
bl_info = {
    "name": "Kei Scene Tools",
    "author": "Kei Desktop",
    "version": (1, 1, 0),
    "blender": (4, 2, 0),
    "location": "3D View > Sidebar > Kei",
    "description": "Anchors, cameras, clickable things, live screens and light kinds for Kei; export as a Kei package",
    "category": "Import-Export",
}

import json
import math
import re
from pathlib import Path

import bpy
from bpy.app.handlers import persistent
from bpy.props import EnumProperty, FloatProperty, StringProperty

ANCHORS = [("stand", "立つ (stand)", ""), ("seat", "座る (seat)", ""), ("desk", "机 (desk)", ""), ("window", "窓辺 (window)", ""),
           ("bed", "ベッド (bed)", ""), ("floor", "床に座る (floor)", ""), ("walk", "通り道 (walk)", "")]
ROLES = [("", "役割なし", ""), ("agent-console", "エージェントの窓口", ""), ("bookshelf", "本・資料", ""), ("calendar", "予定・時間", ""),
         ("clock", "時計", ""), ("music", "音楽", ""), ("settings", "設定", "")]
ACTIONS = [("default", "役割の既定", ""), ("open:sessions", "作業を開く", ""), ("open:focus", "集中タイマーを開く", ""),
           ("open:reading", "読書を開く", ""), ("open:admin", "管理画面を開く", ""), ("none", "何もしない", "")]
SCREENS = [("agent", "エージェントの状態", ""), ("focus", "集中タイマー", ""), ("clock", "時計", "")]
LIGHTS = [("sun", "日光（昼だけ）", ""), ("lamp", "照明（夜に強く）", ""), ("night", "夜だけ", ""), ("always", "いつも同じ", "")]
NAME = re.compile(r"[^a-z0-9_-]+")


def slug(text, fallback="item"):
    s = NAME.sub("-", text.lower()).strip("-")
    return s[:47] or fallback


class KEI_OT_add_anchor(bpy.types.Operator):
    """Add a place where she can be: an arrow whose front (-Y) is the way she faces"""
    bl_idname = "kei.add_anchor"
    bl_label = "場所を置く"
    bl_options = {"REGISTER", "UNDO"}
    kind: EnumProperty(name="種類", items=ANCHORS, default="stand")
    name: StringProperty(name="名前", default="home")

    def execute(self, context):
        bpy.ops.object.empty_add(type="SINGLE_ARROW", location=context.scene.cursor.location)
        obj = context.object
        obj.name = f"anchor.{self.kind}.{slug(self.name, 'spot')}"
        obj.empty_display_size = 0.4
        # Rotate it about Z to turn her: she faces the empty's -Y (Blender's front view looks along +Y, at her face).
        return {"FINISHED"}


class KEI_OT_mark_object(bpy.types.Operator):
    """Make the selected object clickable in Kei, with a role and what a click does"""
    bl_idname = "kei.mark_object"
    bl_label = "クリックできる物にする"
    bl_options = {"REGISTER", "UNDO"}
    label: StringProperty(name="表示名", default="")
    role: EnumProperty(name="役割", items=ROLES, default="")
    action: EnumProperty(name="クリック", items=ACTIONS, default="default")

    def execute(self, context):
        for obj in context.selected_objects or [context.object]:
            obj["kei_object"] = self.label or obj.name
            if self.role:
                obj["kei_role"] = self.role
            elif "kei_role" in obj:
                del obj["kei_role"]
            obj["kei_action"] = self.action
        return {"FINISHED"}


class KEI_OT_mark_screen(bpy.types.Operator):
    """Make the selected face show real information (Kei draws it)"""
    bl_idname = "kei.mark_screen"
    bl_label = "実際の情報を映す画面にする"
    bl_options = {"REGISTER", "UNDO"}
    kind: EnumProperty(name="映すもの", items=SCREENS, default="agent")

    def execute(self, context):
        for obj in context.selected_objects or [context.object]:
            obj["kei_screen"] = self.kind
        return {"FINISHED"}


class KEI_OT_mark_window(bpy.types.Operator):
    """Make the selected glass glow with the daylight outside (needs an emissive material)"""
    bl_idname = "kei.mark_window"
    bl_label = "窓にする（昼に明るく）"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        for obj in context.selected_objects or [context.object]:
            obj["kei_window"] = True
        return {"FINISHED"}


class KEI_OT_mark_light(bpy.types.Operator):
    """Say how the selected lights follow the time of day"""
    bl_idname = "kei.mark_light"
    bl_label = "時間帯での明るさ"
    bl_options = {"REGISTER", "UNDO"}
    kind: EnumProperty(name="種類", items=LIGHTS, default="lamp")

    def execute(self, context):
        for obj in context.selected_objects or [context.object]:
            if obj.type == "LIGHT":
                obj["kei_light"] = self.kind
        return {"FINISHED"}


class KEI_OT_add_camera(bpy.types.Operator):
    """Add a camera for Kei's performances, looking from the current view (or the 3D cursor)"""
    bl_idname = "kei.add_camera"
    bl_label = "カメラを置く"
    bl_options = {"REGISTER", "UNDO"}
    name: StringProperty(name="名前", default="main")
    lens: FloatProperty(name="焦点距離", default=35, min=10, max=200)

    def execute(self, context):
        region = getattr(context, "region_data", None)
        bpy.ops.object.camera_add(location=context.scene.cursor.location)
        cam = context.object
        cam.name = f"camera.{slug(self.name, 'main')}"
        cam.data.lens = self.lens
        if region is not None:
            cam.matrix_world = region.view_matrix.inverted()
        return {"FINISHED"}


def check(scene):
    """What Kei will find, and what is missing, for the panel and the export."""
    anchors = [o.name for o in scene.objects if o.name.startswith("anchor.") or o.name.startswith("spot.")]
    cameras = [o.name for o in scene.objects if o.type == "CAMERA"]
    things = [o.name for o in scene.objects if "kei_object" in o or o.name.startswith("object.")]
    problems = []
    if not any(".stand." in a or a.startswith("spot.") for a in anchors):
        problems.append("立つ場所（anchor.stand.*）がありません")
    if not cameras:
        problems.append("カメラがありません（自動のカメラになります）")
    for a in anchors:
        if not re.fullmatch(r"anchor\.[a-z][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9_-]{0,47}|spot\.[a-z0-9][a-z0-9_-]{0,47}", a):
            problems.append(f"名前が Kei の形ではありません：{a}")
    return {"anchors": anchors, "cameras": cameras, "things": things, "problems": problems}


class KEI_OT_export_package(bpy.types.Operator):
    """Export the scene as a Kei package folder: the GLB and kei-content.json (other entries in it are kept)"""
    bl_idname = "kei.export_package"
    bl_label = "Kei のパーツとして書き出す"
    directory: StringProperty(name="フォルダ", subtype="DIR_PATH")
    package: StringProperty(name="パッケージID", default="me.my-room", description="作者.名前（英小文字）")
    version: StringProperty(name="版", default="1.0.0")
    title: StringProperty(name="名前", default="わたしの部屋")
    author: StringProperty(name="作者", default="")
    license: StringProperty(name="ライセンス", default="CC0-1.0")
    scene_name: StringProperty(name="シーン名", default="room")

    def invoke(self, context, _event):
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}

    def execute(self, context):
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,31}(\.[a-z0-9][a-z0-9-]{0,31}){1,3}", self.package):
            self.report({"ERROR"}, "パッケージIDは「作者.名前」の英小文字で")
            return {"CANCELLED"}
        folder = Path(bpy.path.abspath(self.directory or "//kei-package"))
        folder.mkdir(parents=True, exist_ok=True)
        name = slug(self.scene_name, "room")
        glb = folder / f"{name}.glb"
        bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", export_extras=True, export_cameras=True, export_lights=True,
                                  export_import_convert_lighting_mode="RAW", export_apply=True, export_yup=True)
        manifest_path = folder / "kei-content.json"
        try:
            manifest = json.loads(manifest_path.read_text("utf-8"))
        except (OSError, ValueError):
            manifest = {}
        found = check(context.scene)
        stands = [a for a in found["anchors"] if ".stand." in a or a.startswith("spot.")]
        entry = {"id": f"{self.package}/{name}", "title": self.title, "file": glb.name,
                 "home": next((a for a in stands if a.endswith(".home")), stands[0] if stands else None),
                 "camera": next((c for c in found["cameras"] if c.endswith(".main")), found["cameras"][0] if found["cameras"] else None)}
        manifest.update({"kind": "kei-content", "format": 2, "id": self.package, "version": self.version, "title": manifest.get("title") or self.title,
                         "author": self.author or manifest.get("author", ""), "license": self.license})
        scenes = [s for s in manifest.get("scenes", []) if s.get("id") != entry["id"]]
        manifest["scenes"] = scenes + [{k: v for k, v in entry.items() if v is not None}]
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8")
        for p in found["problems"]:
            self.report({"WARNING"}, p)
        self.report({"INFO"}, f"書き出しました：{folder}")
        return {"FINISHED"}


# ---- Kei Studio's round trip (docs/sdk/STUDIO-POSE.md "Blender と往復"): names that survive renaming, and a live file
# written on every save, which Kei Studio watches (the user's own parts folder).
def stamp_groups(scene):
    """Writes kei_group on each top-level object that has none: the piece of furniture it belongs to in Kei (the part of
    its name before the first "."; clickable object.* things are their own). Renaming in Blender then keeps the piece,
    so a work's layout in Kei Studio still finds it. Default names (Cube, Cone…) are left to join what they touch."""
    default = re.compile(r"^(Cube|Cylinder|Cone|Sphere|Icosphere|UVSphere|Plane|Torus|Circle|Mesh|Object|Text|Suzanne)(\.\d+)?$")
    n = 0
    for obj in scene.objects:
        if obj.parent is not None or obj.type not in {"MESH", "CURVE", "EMPTY"}:
            continue
        name = obj.name
        if name.startswith(("anchor.", "spot.", "camera.")) or default.match(name) or "kei_group" in obj or "kei_id" in obj:
            continue
        obj["kei_group"] = name if name.startswith("object.") else name.split(".")[0]
        n += 1
    return n


def export_live(scene):
    glb, vrm = scene.get("kei_live_glb"), scene.get("kei_live_vrm")
    if glb:
        stamp_groups(scene)
        bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", export_extras=True, export_cameras=True, export_lights=True,
                                  export_import_convert_lighting_mode="RAW", export_apply=True, export_yup=True)
    if vrm and hasattr(bpy.ops.export_scene, "vrm"):
        try:
            bpy.ops.export_scene.vrm.get_rna_type()
            bpy.ops.export_scene.vrm(filepath=str(vrm))
        except (KeyError, RuntimeError) as error:
            print("[Kei] VRM export failed:", error)


@persistent
def kei_save_post(_path):
    scene = bpy.context.scene
    if scene and (scene.get("kei_live_glb") or scene.get("kei_live_vrm")):
        try:
            export_live(scene)
            print("[Kei] exported for Kei Studio")
        except Exception as error:   # a failed export must not break saving the .blend
            print("[Kei] export failed:", error)


class KEI_OT_stamp_groups(bpy.types.Operator):
    """Write each object's piece of furniture (kei_group), so renaming keeps it in Kei's layouts"""
    bl_idname = "kei.stamp_groups"
    bl_label = "家具のまとまりを記録する"

    def execute(self, context):
        self.report({"INFO"}, f"{stamp_groups(context.scene)} 個に記録しました")
        return {"FINISHED"}


class KEI_OT_live_link(bpy.types.Operator):
    """Write this scene to a file each time the .blend is saved (Kei Studio shows it at once)"""
    bl_idname = "kei.live_link"
    bl_label = "保存したら Kei に反映する"
    filepath: StringProperty(name="書き出し先", subtype="FILE_PATH")

    def invoke(self, context, _event):
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}

    def execute(self, context):
        path = bpy.path.abspath(self.filepath)
        key = "kei_live_vrm" if path.lower().endswith(".vrm") else "kei_live_glb"
        context.scene[key] = path
        self.report({"INFO"}, f"保存するたびに書き出します：{path}")
        return {"FINISHED"}


class KEI_PT_panel(bpy.types.Panel):
    bl_label = "Kei"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Kei"

    def draw(self, context):
        col = self.layout.column(align=True)
        col.operator("kei.add_anchor", icon="EMPTY_SINGLE_ARROW")
        col.operator("kei.add_camera", icon="CAMERA_DATA")
        col.separator()
        col.operator("kei.mark_object", icon="RESTRICT_SELECT_OFF")
        col.operator("kei.mark_screen", icon="WINDOW")
        col.operator("kei.mark_window", icon="LIGHT_SUN")
        col.operator("kei.mark_light", icon="LIGHT")
        col.separator()
        found = check(context.scene)
        box = self.layout.box()
        box.label(text=f"場所 {len(found['anchors'])}・カメラ {len(found['cameras'])}・物 {len(found['things'])}")
        for p in found["problems"]:
            box.label(text=p, icon="ERROR")
        self.layout.operator("kei.export_package", icon="EXPORT")
        live = context.scene.get("kei_live_glb") or context.scene.get("kei_live_vrm")
        box = self.layout.box()
        box.label(text=f"保存すると反映：{Path(live).name}" if live else "Kei Studio とつながっていません", icon="LINKED" if live else "UNLINKED")
        box.operator("kei.live_link", icon="FILE_REFRESH")
        box.operator("kei.stamp_groups", icon="GROUP")


CLASSES = (KEI_OT_add_anchor, KEI_OT_mark_object, KEI_OT_mark_screen, KEI_OT_mark_window, KEI_OT_mark_light, KEI_OT_add_camera, KEI_OT_export_package,
           KEI_OT_stamp_groups, KEI_OT_live_link, KEI_PT_panel)


def register():
    for c in CLASSES:
        bpy.utils.register_class(c)
    if kei_save_post not in bpy.app.handlers.save_post:
        bpy.app.handlers.save_post.append(kei_save_post)


def unregister():
    if kei_save_post in bpy.app.handlers.save_post:
        bpy.app.handlers.save_post.remove(kei_save_post)
    for c in reversed(CLASSES):
        bpy.utils.unregister_class(c)
