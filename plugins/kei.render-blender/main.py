"""Blender as Kei's renderer (Render API v2 sample). The renderer page hands this worker the scene, the character and
Kei's live pose; a Blender process started here renders a still, which the page shows. Kei itself never runs Blender:
only this plugin does, with the user's Blender, configured on its settings page."""
import base64
import hashlib
import json
import os
import subprocess
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CHUNK = 1024 * 1024
MAX_FILE = 128 * 1024 * 1024
EXT = {"glb", "vrm"}


class Renderer:
    def __init__(self, context):
        self.context = context
        self.dir = Path(context.data_dir) / "files"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.process = None
        self.jobs = {}
        self.lock = threading.Lock()

    def setting(self, key, default):
        value = (self.context.config or {}).get(key)
        return default if value in (None, "") else value

    # ---- files: in chunks (a page call is at most 2 MiB), kept by their SHA-256
    def path(self, sha, ext):
        if not (isinstance(sha, str) and len(sha) == 64 and all(c in "0123456789abcdef" for c in sha)) or ext not in EXT:
            raise ValueError("invalid_file")
        return self.dir / f"{sha}.{ext}"

    def have(self, request):
        return {"have": self.path(request.get("sha"), request.get("ext")).is_file()}

    def upload(self, request):
        # With a hash from the page the file is checked against it; without one (no WebCrypto), it is named by its hash here.
        sha, token = request.get("sha"), request.get("token")
        if sha:
            target = self.path(sha, request.get("ext"))
            part = target.with_suffix(target.suffix + ".part")
        elif isinstance(token, str) and token.isalnum() and len(token) <= 32 and request.get("ext") in EXT:
            target, part = None, self.dir / f"upload-{token}.part"
        else:
            raise ValueError("invalid_upload")
        index, total, size = int(request.get("index", 0)), int(request.get("total", 1)), int(request.get("size", 0))
        if size > MAX_FILE or not 0 <= index < total <= MAX_FILE // CHUNK + 1:
            raise ValueError("invalid_upload")
        data = base64.b64decode(request.get("data", ""), validate=True)
        with open(part, "r+b" if index else "wb") as f:
            f.seek(index * CHUNK)
            f.write(data)
        if index == total - 1:
            digest = hashlib.sha256(part.read_bytes()).hexdigest()
            if sha and digest != sha:
                part.unlink(missing_ok=True)
                raise ValueError("upload_changed")
            os.replace(part, target or self.path(digest, request["ext"]))
            return {"done": True, "sha": digest}
        return {"done": False}

    # ---- Blender: one process, kept running, one render at a time
    def blender(self):
        if self.process and self.process.poll() is None:
            return self.process
        command = self.setting("blender", "blender")
        argv = [command, str(HERE / "server.py")] if Path(command).name.lower().startswith("python") else [command, "--background", "--factory-startup", "--python", str(HERE / "server.py")]
        addon = self.setting("vrmAddonFolder", "")
        argv += ["--"] + ([addon] if addon else [])
        self.process = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        hello = self.read()
        if not hello.get("ready"):
            raise RuntimeError("blender_unavailable")
        if not hello.get("vrm"):
            raise RuntimeError("vrm_addon_missing")
        return self.process

    def read(self):
        deadline = time.time() + 600
        while time.time() < deadline:
            line = self.process.stdout.readline()
            if not line:
                return {"ok": False, "error": "blender_exited"}
            if line.startswith("KEI "):
                return json.loads(line[4:])
        return {"ok": False, "error": "timeout"}

    def render(self, request):
        scene, character = self.path(request.get("scene"), "glb"), self.path(request.get("character"), "vrm")
        if not scene.is_file() or not character.is_file():
            return {"state": "missing"}
        pose = request.get("pose")
        if not isinstance(pose, dict) or not isinstance(pose.get("camera"), dict):
            raise ValueError("invalid_pose")
        # Held and worn things: id → a GLB uploaded before (by its hash).
        things = {}
        for thing, sha in (request.get("things") or {}).items():
            if isinstance(thing, str) and len(thing) <= 120 and self.path(sha, "glb").is_file():
                things[thing] = str(self.path(sha, "glb"))
        key = hashlib.sha256(os.urandom(16)).hexdigest()[:16]
        out = self.dir / f"frame-{key}.png"
        job = {"state": "pending"}
        self.jobs = {k: v for k, v in self.jobs.items() if v.get("state") == "pending"}
        self.jobs[key] = job

        def run():
            with self.lock:
                try:
                    self.blender()
                    self.process.stdin.write(json.dumps({"op": "render", "scene": str(scene), "character": str(character), "pose": pose, "things": things, "out": str(out),
                        "width": min(1920, int(self.setting("width", 640))), "height": min(1080, int(self.setting("height", 400))),
                        "samples": min(1024, int(self.setting("samples", 32))), "engine": self.setting("engine", "cycles")}) + "\n")
                    self.process.stdin.flush()
                    answer = self.read()
                    if answer.get("ok"):
                        job.update(state="ready", png=base64.b64encode(out.read_bytes()).decode(), seconds=answer.get("seconds"), engine=answer.get("engine"))
                        out.unlink(missing_ok=True)
                    else:
                        job.update(state="failed", error=answer.get("error", "render_failed"))
                except Exception as error:
                    job.update(state="failed", error=str(error)[:200])
        threading.Thread(target=run, daemon=True).start()
        return {"state": "pending", "jobId": key}

    def result(self, request):
        job = self.jobs.get(request.get("jobId"))
        if job is None:
            return {"state": "unknown"}
        if job["state"] != "pending":
            self.jobs.pop(request["jobId"], None)
        return {**job, "jobId": request["jobId"]}

    def stop(self):
        if self.process and self.process.poll() is None:
            try:
                self.process.stdin.write(json.dumps({"op": "quit"}) + "\n")
                self.process.stdin.flush()
                self.process.wait(5)
            except Exception:
                self.process.kill()
        for pipe in (self.process.stdin, self.process.stdout) if self.process else ():
            try:
                pipe.close()
            except Exception:
                pass


renderer = None


def initialize(context):
    global renderer
    renderer = Renderer(context)
    for name, handler in (("have", renderer.have), ("upload", renderer.upload), ("render", renderer.render), ("result", renderer.result)):
        context.register(name, handler)


def terminate(_context):
    if renderer:
        renderer.stop()
