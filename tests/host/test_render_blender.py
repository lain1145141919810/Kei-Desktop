"""Render API v2 sample plugin: uploads, hashes, jobs, with a stand-in for Blender (the real one is not on test machines)."""
import base64
import hashlib
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import MappingProxyType

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "host"))
sys.path.insert(0, str(ROOT / "plugins/kei.render-blender"))
from kei_host.package import manifest  # noqa: E402
from kei_sdk import Context  # noqa: E402
import main as plugin  # noqa: E402

# Speaks the server's protocol: says it is ready, then "renders" by writing a tiny PNG to the requested path.
FAKE = r'''
import json, sys, base64
print("Blender noise that the worker must skip", flush=True)
print("KEI " + json.dumps({"ok": True, "ready": True, "vrm": True, "blender": "fake"}), flush=True)
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
for line in sys.stdin:
    req = json.loads(line)
    if req["op"] == "quit": break
    if not req["pose"].get("root"): print("KEI " + json.dumps({"ok": False, "error": "no root"}), flush=True); continue
    open(req["out"], "wb").write(PNG)
    print("KEI " + json.dumps({"ok": True, "seconds": 0.01, "engine": "CYCLES", "things": sorted(req["things"])}), flush=True)
'''


class RenderBlender(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        fake = self.dir / "python-fake-blender.py"
        fake.write_text(FAKE, "utf-8")
        # "python…" commands are run as python <server.py>; point that at the stand-in instead.
        plugin.HERE = self.dir
        (self.dir / "server.py").write_text(FAKE, "utf-8")
        self.ctx = Context(str(self.dir / "data"), {"blender": sys.executable})
        plugin.initialize(self.ctx)
        self.h = self.ctx._handlers

    def tearDown(self):
        plugin.terminate(self.ctx)

    def send(self, data, ext, with_hash=True):
        sha = hashlib.sha256(data).hexdigest() if with_hash else None
        total = max(1, (len(data) + plugin.CHUNK - 1) // plugin.CHUNK)
        answer = None
        for i in range(total):
            answer = self.h["upload"]({"sha": sha, "token": None if with_hash else "abc123", "ext": ext, "index": i, "total": total, "size": len(data),
                                       "data": base64.b64encode(data[i * plugin.CHUNK:(i + 1) * plugin.CHUNK]).decode()})
        return answer["sha"]

    def test_manifest(self):
        rules = manifest(ROOT / "plugins/kei.render-blender")
        self.assertEqual(rules["entries"]["still"]["slot"], "renderer")

    def test_upload_render_poll(self):
        big = bytes(range(256)) * (plugin.CHUNK // 256 * 2 + 10)       # three pieces
        scene = self.send(b"glTF scene", "glb")
        character = self.send(big, "vrm", with_hash=False)
        self.assertEqual(character, hashlib.sha256(big).hexdigest(), "named by its hash in the worker")
        book = self.send(b"glTF book", "glb")
        self.assertTrue(self.h["have"]({"sha": scene, "ext": "glb"})["have"])
        pose = {"root": {"position": [0, 0, 0], "yaw": 0}, "bones": {}, "camera": {"position": [0, 1, 3], "quaternion": [0, 0, 0, 1], "fov": 35}}
        job = self.h["render"]({"scene": scene, "character": character, "things": {"me/book": book, "me/x": "0" * 64}, "pose": pose})
        for _ in range(100):
            if job["state"] != "pending":
                break
            time.sleep(0.05)
            job = self.h["result"]({"jobId": job["jobId"]})
        self.assertEqual(job["state"], "ready")
        self.assertTrue(base64.b64decode(job["png"]).startswith(b"\x89PNG"))
        self.assertEqual(self.h["result"]({"jobId": job["jobId"]})["state"], "unknown", "a finished job is handed out once")

    def test_refusals(self):
        with self.assertRaises(ValueError):
            self.h["upload"]({"sha": "0" * 64, "ext": "glb", "index": 0, "total": 1, "size": 3, "data": base64.b64encode(b"abc").decode()})
        for bad in ({"sha": "../../etc", "ext": "glb"}, {"sha": "a" * 64, "ext": "exe"}):
            with self.assertRaises(ValueError):
                self.h["have"](bad)
        self.assertEqual(self.h["render"]({"scene": "a" * 64, "character": "b" * 64, "pose": {}})["state"], "missing")
        scene, character = self.send(b"s", "glb"), self.send(b"c", "vrm")
        with self.assertRaises(ValueError):
            self.h["render"]({"scene": scene, "character": character, "pose": {"root": {}}})

    def wait(self, job):
        for _ in range(200):
            if job["state"] != "pending":
                return job
            time.sleep(0.05)
            job = self.h["result"]({"jobId": job["jobId"]})
        return job

    def test_missing_dependencies_are_named_and_a_fixed_setting_is_used_next_time(self):
        # Windows report 2026-12-03: "[WinError 2]" and a Blender without the VRM Add-on both left a black screen.
        scene, character = self.send(b"s", "glb"), self.send(b"c", "vrm")
        pose = {"root": {"position": [0, 0, 0], "yaw": 0}, "bones": {}, "camera": {"position": [0, 1, 3], "quaternion": [0, 0, 0, 1], "fov": 35}}
        ask = lambda: self.wait(self.h["render"]({"scene": scene, "character": character, "pose": pose}))
        self.ctx.config = MappingProxyType({"blender": str(self.dir / "no-such-blender.exe")})
        job = ask()
        self.assertEqual(job["state"], "failed")
        self.assertTrue(job["error"].startswith("blender_unavailable"), job["error"])
        self.ctx.config = MappingProxyType({"blender": sys.executable})
        (self.dir / "server.py").write_text(FAKE.replace('"vrm": True', '"vrm": False'), "utf-8")
        self.assertEqual(ask()["error"], "vrm_addon_missing")
        (self.dir / "server.py").write_text(FAKE, "utf-8")
        self.assertEqual(ask()["state"], "ready", "after the user fixed it, without restarting Kei")


if __name__ == "__main__":
    unittest.main()
