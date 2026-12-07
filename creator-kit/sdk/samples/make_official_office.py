"""The official office as a Kei part (kei.official-office), made from the Official Cinematic renderer's own room data.

    python3 make_official_office.py <character-art dir> <out dir>

The Cinematic renderer keeps the original (baked light, caches); this GLB is the same room for the Universal renderer and
external renderers: the meshes with their colours, the baked ambient occlusion as vertex colours, the office's own
places and camera shots as anchors and cameras, clickable things with roles, its lamps and windows.
"""
import gzip
import json
import math
import struct
import sys
from pathlib import Path

ART, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
index = json.loads((ART / "index.json").read_text())
office = json.loads(gzip.decompress((ART / index["office"]["file"]).read_bytes()))

# Which meshes are which clickable thing (and its role), by their names in the office data.
GROUPS = [("object.monitor", "モニター", "agent-console", lambda n: n.lower().startswith(("monitor", "workstation", "keyboard", "mouse"))),
          ("object.board", "予定ボード", "calendar", lambda n: n.startswith(("Board", "Magnetic"))),
          ("object.archive", "資料棚", "bookshelf", lambda n: n.startswith(("Archive", "Cabinet", "Storage"))),
          ("object.sofa", "ソファ", None, lambda n: n.startswith(("Sofa", "Lounge")))]
PAINT = {"metal": (0.35, 0.8), "glass": (0.05, 0.0), "display": (0.2, 0.0), "laminate": (0.45, 0.0), "ceramic": (0.3, 0.0), "fabric": (0.9, 0.0), "foliage": (0.7, 0.0), "keycap": (0.5, 0.0)}

def hexrgb(h):
    h = (h or "cccccc").lstrip("#")[:6]
    return [((int(h[i:i + 2], 16) / 255) ** 2.2) for i in (0, 2, 4)]

# Merge triangles by (group, material) to keep the file small and the draw calls few.
buckets = {}
for m in office["meshes"]:
    group = next((g for g in GROUPS if g[3](m["name"])), None)
    key = (group[0] if group else "room", m["paint"], m["color"])
    b = buckets.setdefault(key, {"pos": [], "nrm": [], "col": [], "paint": m["paint"], "color": m["color"]})
    xyz = m["xyz"]
    for f, n, ao in zip(m["faces"], m["faceNormals"], m.get("faceAO") or [[1, 1, 1]] * len(m["faces"])):
        for k in range(3):
            b["pos"].append(xyz[f[1 + k]])
            b["nrm"].append(n[3 * k:3 * k + 3])
            a = 0.35 + 0.65 * float(ao[k])
            b["col"].append([a, a, a])

blob = bytearray()
accessors, views, meshes, materials, nodes = [], [], [], [], []
def add(values, comps, target=34962):
    flat = [float(x) for v in values for x in v]
    data = struct.pack(f"<{len(flat)}f", *flat)
    while len(blob) % 4:
        blob.append(0)
    views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
    blob.extend(data)
    acc = {"bufferView": len(views) - 1, "componentType": 5126, "count": len(values), "type": {3: "VEC3"}[comps]}
    if comps == 3:
        acc["min"] = [min(v[i] for v in values) for i in range(3)]
        acc["max"] = [max(v[i] for v in values) for i in range(3)]
    accessors.append(acc)
    return len(accessors) - 1

children = {"room": []}
for g in GROUPS:
    children[g[0]] = []
for (group, paint, color), b in buckets.items():
    rough, metal = PAINT.get(paint, (0.6, 0.0))
    mat = {"name": f"{paint} {color}", "pbrMetallicRoughness": {"baseColorFactor": hexrgb(color) + [1], "roughnessFactor": rough, "metallicFactor": metal}}
    extras = {}
    if paint == "glass":
        mat["pbrMetallicRoughness"]["baseColorFactor"][3] = 0.25
        mat["alphaMode"] = "BLEND"
    if paint in ("sky", "emissive", "display"):
        mat["emissiveFactor"] = hexrgb(color)
        if paint == "sky":
            extras["kei_window"] = True
    materials.append(mat)
    prim = {"attributes": {"POSITION": add(b["pos"], 3), "NORMAL": add(b["nrm"], 3), "COLOR_0": add(b["col"], 3)}, "material": len(materials) - 1}
    meshes.append({"name": f"{group} {paint}", "primitives": [prim]})
    nodes.append({"name": f"{group.replace('object.', '')}-part.{paint}.{color}", "mesh": len(meshes) - 1, **({"extras": extras} if extras else {})})
    children[group].append(len(nodes) - 1)

def yaw_quat(yaw):
    return [0, math.sin(yaw / 2), 0, math.cos(yaw / 2)]

roots = list(children["room"])
for name, label, role, _ in GROUPS:
    extras = {"kei_object": label}
    if role:
        extras["kei_role"] = role
    nodes.append({"name": name, "children": children[name], "extras": extras})
    roots.append(len(nodes) - 1)

# Places: the office's own anchors, named in Kei's vocabulary. She faces the node's +Z.
a = office["anchors"]
def bounds(prefix):
    pts = [p for m in office["meshes"] if m["name"].startswith(prefix) for p in m["xyz"]]
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]
lo, hi = bounds("Sofa / seat cushion")
back_lo, back_hi = bounds("Sofa / back cushion")
seat = [(lo[0] + hi[0]) / 2, hi[1], (lo[2] + hi[2]) / 2]
away = math.atan2(seat[0] - (back_lo[0] + back_hi[0]) / 2, seat[2] - (back_lo[2] + back_hi[2]) / 2)
places = [("anchor.stand.home", [0.0, 0.0, -2.6], 0.0),
          ("anchor.desk.workstation", a["seat"], office["seatedYaw"]),
          ("anchor.seat.sofa", seat, away),
          ("anchor.window.view", a["window"], math.pi / 2),
          ("anchor.stand.shelf", a["restShelf"], math.atan2(a["restShelf"][0] - 2.0, a["restShelf"][2] + 4.2) + math.pi),
          ("anchor.walk.middle", [1.5, 0.0, -3.4], 0.0), ("anchor.walk.by-sofa", [2.4, 0.0, -5.6], 0.0)]
for name, at, yaw in places:
    nodes.append({"name": name, "translation": [float(v) for v in at], "rotation": yaw_quat(yaw)})
    roots.append(len(nodes) - 1)

# Cameras: the office's four shots.
cameras = []
def look_rotation(pos, target):
    fx, fy, fz = (target[i] - pos[i] for i in range(3))
    yaw = math.atan2(-fx, -fz)
    pitch = math.atan2(fy, math.hypot(fx, fz))
    cy, sy, cp, sp = math.cos(yaw / 2), math.sin(yaw / 2), math.cos(pitch / 2), math.sin(pitch / 2)
    return [cy * sp, sy * cp, -sy * sp, cy * cp]       # yaw about Y, then pitch about X
for shot, name in (("home", "camera.main"), ("desk", "camera.desk"), ("rest-window", "camera.window"), ("rest-shelf", "camera.shelf")):
    c = office["cameras"][shot]
    cameras.append({"type": "perspective", "perspective": {"yfov": math.radians(c["fov"]), "znear": 0.05, "zfar": 100, "aspectRatio": 16 / 9}})
    nodes.append({"name": name, "camera": len(cameras) - 1, "translation": c["position"], "rotation": look_rotation(c["position"], c["target"])})
    roots.append(len(nodes) - 1)

# Lights: daylight through the windows, the ceiling lights and the desk lamp.
lights = [{"name": "sun", "type": "directional", "color": [1, 0.97, 0.92], "intensity": 2.2},
          {"name": "ceiling", "type": "point", "color": [1, 0.95, 0.88], "intensity": 14, "range": 12},
          {"name": "desk lamp", "type": "spot", "color": [1, 0.86, 0.66], "intensity": 6, "spot": {"innerConeAngle": 0.3, "outerConeAngle": 0.75}}]
sun_dir = [-0.5, -0.8, 0.35]
for i, (at, kind, target) in enumerate((([4.0, 5.0, -9.0], "sun", [0, 0, -4]), ([0.0, 3.0, -4.5], "lamp", None), (a["lamp"], "lamp", a["lampTarget"]))):
    rot = look_rotation(at, target) if target else [0, 0, 0, 1]
    nodes.append({"name": ["sun", "ceiling light", "desk lamp"][i], "translation": [float(v) for v in at], "rotation": rot,
                  "extensions": {"KHR_lights_punctual": {"light": i}}, "extras": {"kei_light": kind}})
    roots.append(len(nodes) - 1)

gltf = {"asset": {"version": "2.0", "generator": "Kei make_official_office.py"}, "extensionsUsed": ["KHR_lights_punctual"],
        "extensions": {"KHR_lights_punctual": {"lights": lights}}, "scene": 0, "scenes": [{"nodes": roots}], "nodes": nodes,
        "meshes": meshes, "materials": materials, "cameras": cameras, "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * ((4 - len(js) % 4) % 4)
while len(blob) % 4:
    blob.append(0)
glb = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
(OUT / "office.glb").write_bytes(glb)
print("office.glb", len(glb), "triangles", sum(len(b["pos"]) for b in buckets.values()) // 3, "nodes", len(nodes), "places", [p[0] for p in places])
