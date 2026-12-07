"""Music from one chosen folder. This process lists files, hands out their bytes and keeps what is playing; the engine page plays."""
import base64
import hashlib
import json
import os
import random
import re
import subprocess
import threading
import time
from pathlib import Path

MIME = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg",
        ".oga": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".webm": "audio/webm"}
MAX_TRACKS, MAX_DEPTH, MAX_BYTES, CHUNK = 5000, 8, 300 * 1024 * 1024, 1024 * 1024
REPEAT = ("all", "one", "off")
COMMENTS = ("off", "sometimes", "often")
CD_SECONDS = (30, 60, 180, 300, 0)      # 0: until stopped
FRAMES = {b"TIT2": "title", b"TPE1": "artist", b"TALB": "record", b"TCON": "genre", b"TDRC": "year", b"TYER": "year"}
COMMENT = {"TITLE": "title", "ARTIST": "artist", "ALBUM": "record", "GENRE": "genre", "DATE": "year"}
PICK = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms;"
        "$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true};"
        "$d=New-Object System.Windows.Forms.FolderBrowserDialog;$d.Description='Kei Music';"
        "if($d.ShowDialog($f) -eq 'OK'){[Console]::Out.Write($d.SelectedPath)}")


def natural(text):
    return [int(p) if p.isdigit() else p.casefold() for p in re.split(r"(\d+)", text)]


def _text(raw):
    if not raw:
        return ""
    kind, raw = raw[0], raw[1:]
    for codec in {0: ("utf-8", "cp932", "latin-1"), 1: ("utf-16",), 2: ("utf-16-be",), 3: ("utf-8",)}.get(kind, ("latin-1",)):
        try:
            return raw.decode(codec).replace("\0", " ").strip()[:200]
        except UnicodeError:
            continue
    return ""


def tags(path):
    """Title and artist of an MP3 (ID3v2) or FLAC file; empty when there are none."""
    found = {}
    try:
        with path.open("rb") as f:
            head = f.read(10)
            if head[:3] == b"ID3" and len(head) == 10 and head[3] in (3, 4):
                size = (head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | head[9] & 127
                data, at = f.read(min(size, 262144)), 0
                while at + 10 <= len(data) and data[at:at + 4].isalnum():
                    n = data[at + 4:at + 8]
                    length = int.from_bytes(n, "big") if head[3] == 3 else (n[0] & 127) << 21 | (n[1] & 127) << 14 | (n[2] & 127) << 7 | n[3] & 127
                    name = data[at:at + 4]
                    if name in FRAMES:
                        found.setdefault(FRAMES[name], _text(data[at + 10:at + 10 + length]))
                    at += 10 + max(0, length)
            elif head[:4] == b"fLaC":
                f.seek(4)
                for _block in range(16):
                    h = f.read(4)
                    if len(h) < 4:
                        break
                    size = int.from_bytes(h[1:], "big")
                    if h[0] & 127 != 4:
                        f.seek(size, 1)
                    else:
                        data = f.read(min(size, 262144))
                        at = 4 + int.from_bytes(data[:4], "little")
                        count = min(200, int.from_bytes(data[at:at + 4], "little"))
                        at += 4
                        for _item in range(count):
                            n = int.from_bytes(data[at:at + 4], "little")
                            key, _eq, value = data[at + 4:at + 4 + n].decode("utf-8", "replace").partition("=")
                            at += 4 + n
                            if key.upper() in COMMENT:
                                found.setdefault(COMMENT[key.upper()], value.strip()[:200])
                        break
                    if h[0] & 128:
                        break
    except (OSError, IndexError, ValueError):
        pass
    return found


class Music:
    def __init__(self, context):
        self.context = context
        self.file = context.data_dir / "music-v1.json"
        self.guard = threading.RLock()
        saved = {}
        try:
            saved = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            pass
        saved = saved if isinstance(saved, dict) else {}
        pick = lambda key, kind, default: saved[key] if type(saved.get(key)) is kind else default
        self.folder = pick("folder", str, "") or context.config.get("folder", "")
        self.mode, self.autoplay, self.shuffle = pick("mode", bool, True), pick("autoplay", bool, False), pick("shuffle", bool, True)
        self.tell = pick("tell", bool, True)
        self.cd, self.cd_open = pick("cd", bool, True), pick("cd_open", bool, True)
        self.cd_seconds = saved.get("cd_seconds") if saved.get("cd_seconds") in CD_SECONDS and type(saved.get("cd_seconds")) is int else 60
        self.comments = saved.get("comments") if saved.get("comments") in COMMENTS else "sometimes"
        self.repeat = saved.get("repeat") if saved.get("repeat") in REPEAT else "all"
        self.volume = min(1.0, max(0.0, float(saved["volume"]))) if type(saved.get("volume")) in (int, float) else .6
        self.current, self.position = pick("current", str, None), float(saved["position"]) if type(saved.get("position")) in (int, float) else 0.0
        self.playing, self.duration, self.seek, self.seq = False, 0.0, None, 1
        self.tracks, self.index, self.order = [], {}, []
        self.scanning, self.scan_error, self.scan_id, self.failed, self.message = False, None, 0, set(), None
        self.picking, self.picked = None, None
        self.resume = self.autoplay and self.mode
        self.reported = 0.0
        self.scan()

    # ---- the folder
    def scan(self):
        with self.guard:
            self.scan_id += 1
            self.tracks, self.index, self.order, self.failed, self.scan_error = [], {}, [], set(), None
            root = Path(self.folder) if self.folder else None
            if root is None:
                self.scanning = False
                return
            self.scanning = True
            threading.Thread(target=self._scan, args=(self.scan_id, root), daemon=True).start()

    def _scan(self, ident, root):
        found, error = [], None
        try:
            if not root.is_absolute() or not root.is_dir():
                error = "folder_missing"
            else:
                base = root.resolve()
                for folder, names, files in os.walk(base, followlinks=False):
                    depth = len(Path(folder).relative_to(base).parts)
                    names[:] = sorted((n for n in names if not n.startswith(".")), key=natural) if depth < MAX_DEPTH else []
                    for name in sorted(files, key=natural):
                        path = Path(folder) / name
                        if path.suffix.lower() not in MIME or name.startswith(".") or path.is_symlink():
                            continue
                        try:
                            size = path.stat().st_size
                        except OSError:
                            continue
                        if not 0 < size <= MAX_BYTES:
                            continue
                        relative = path.relative_to(base).as_posix()
                        found.append({"id": hashlib.sha1(relative.encode("utf-8", "surrogatepass")).hexdigest()[:16], "path": path, "size": size,
                                      "title": path.stem, "artist": "", "album": Path(relative).parent.as_posix().replace(".", "", 1) if "/" not in relative else Path(relative).parent.as_posix()})
                        if len(found) >= MAX_TRACKS:
                            break
                    if len(found) >= MAX_TRACKS or ident != self.scan_id:
                        break
        except OSError:
            error = "folder_unreadable"
        with self.guard:
            if ident != self.scan_id:
                return
            self.tracks, self.index = found, {t["id"]: t for t in found}
            self.scanning, self.scan_error = False, error if not found else None
            if not found and not error:
                self.scan_error = "folder_empty"
            if self.current not in self.index:
                self.current, self.position = None, 0.0
            self.reorder()
            if self.resume and found:
                self.playing = True
                self.current = self.current or self.order[0]
                self.seek = self.position
            self.resume = False
            self.seq += 1
        for track in found:
            if ident != self.scan_id:
                return
            read = tags(track["path"])
            track.update({k: v for k, v in read.items() if v})

    def reorder(self):
        ids = [t["id"] for t in self.tracks]
        if self.shuffle:
            random.shuffle(ids)
            if self.current in ids:
                ids.remove(self.current)
                ids.insert(0, self.current)
        self.order = ids

    # ---- what plays
    def beside(self, step, ended=False):
        if not self.order:
            return None
        if self.current not in self.order:
            return self.order[0]
        if ended and self.repeat == "one":
            return self.current
        at = self.order.index(self.current) + step
        if 0 <= at < len(self.order):
            return self.order[at]
        return self.order[at % len(self.order)] if self.repeat != "off" or not ended else None

    def go(self, ident, position=0.0):
        self.current, self.position, self.duration, self.seek = ident, position, 0.0, position

    def changed(self, save=True):
        self.seq += 1
        if save:
            self.save()
        self.context.emit("music.changed", {"seq": self.seq})

    def save(self):
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            scratch = self.file.with_suffix(".tmp")
            scratch.write_text(json.dumps({"folder": self.folder, "mode": self.mode, "autoplay": self.autoplay, "shuffle": self.shuffle, "repeat": self.repeat, "tell": self.tell, "comments": self.comments, "cd": self.cd, "cd_open": self.cd_open, "cd_seconds": self.cd_seconds,
                                           "volume": self.volume, "current": self.current, "position": round(self.position, 1)}, ensure_ascii=False), "utf-8")
            scratch.replace(self.file)
        except OSError:
            pass

    def public(self, ident):
        t = self.index.get(ident)
        return t and {"id": t["id"], "title": t["title"], "artist": t["artist"], "album": t["album"], "record": t.get("record", ""), "genre": t.get("genre", ""), "year": t.get("year", "")[:4], "size": t["size"], "mime": MIME[t["path"].suffix.lower()]}

    # ---- actions
    def status(self, _request=None):
        with self.guard:
            self.poll_pick()
            return {"seq": self.seq, "folder": self.folder, "scanning": self.scanning, "error": self.scan_error, "count": len(self.tracks), "mode": self.mode,
                    "autoplay": self.autoplay, "shuffle": self.shuffle, "tell": self.tell, "comments": self.comments, "cd": self.cd, "cdOpen": self.cd_open, "cdSeconds": self.cd_seconds, "repeat": self.repeat, "volume": self.volume, "playing": self.playing and bool(self.current),
                    "track": self.public(self.current), "next": self.public(self.beside(1, True)), "position": self.position, "duration": self.duration, "seek": self.seek,
                    "picking": self.picking is not None, "message": self.message, "canPick": bool(self.shell()), "idleSeconds": self.context.config.get("idle_seconds", 20)}

    def library(self, request):
        query, offset = request.get("query", ""), request.get("offset", 0)
        if not isinstance(query, str) or len(query) > 100 or type(offset) is not int or offset < 0:
            return {"error": "invalid_request"}
        words = query.casefold().split()
        with self.guard:
            hits = [t for t in self.tracks if all(w in f"{t['title']} {t['artist']} {t['album']}".casefold() for w in words)]
            return {"total": len(hits), "tracks": [{"id": t["id"], "title": t["title"], "artist": t["artist"], "album": t["album"], "bad": t["id"] in self.failed} for t in hits[offset:offset + 200]]}

    def chunk(self, request):
        with self.guard:
            track = self.index.get(request.get("id")) if isinstance(request.get("id"), str) else None
        offset = request.get("offset", 0)
        if track is None or type(offset) is not int or not 0 <= offset <= MAX_BYTES:
            return {"error": "track_missing"}
        try:
            # Only files of the chosen folder: what was listed must still be there, and be a file, not a link to elsewhere.
            path = track["path"]
            if path.resolve() != path or not path.is_file():
                return {"error": "track_missing"}
            with path.open("rb") as f:
                f.seek(offset)
                data = f.read(CHUNK)
        except OSError:
            return {"error": "track_missing"}
        return {"offset": offset, "size": track["size"], "data": base64.b64encode(data).decode("ascii"), "end": len(data) < CHUNK or offset + len(data) >= track["size"]}

    def control(self, request):
        do, ident = request.get("do"), request.get("id")
        with self.guard:
            if do == "play":
                if ident is not None:
                    if ident not in self.index:
                        return {"error": "track_missing"}
                    self.failed.discard(ident)
                    self.go(ident)
                    if self.shuffle:
                        self.reorder()
                elif not self.current and self.order:
                    self.go(self.order[0])
                else:
                    self.seek = self.position
                self.playing = bool(self.current)
            elif do == "pause":
                self.playing = False
            elif do in ("next", "previous"):
                if do == "previous" and self.position > 4:
                    self.go(self.current)
                else:
                    self.go(self.beside(1 if do == "next" else -1))
                self.playing = bool(self.current) and (self.playing or do == "next")
            elif do == "ended" and ident == self.current:
                following = self.beside(1, True)
                self.go(following)
                self.playing = following is not None
            elif do == "failed" and ident == self.current:
                self.failed.add(ident)
                self.message = "再生できないファイルを飛ばしました。"
                left = [t for t in self.order if t not in self.failed]
                following = next((t for t in self.order[self.order.index(ident) + 1:] + self.order[:self.order.index(ident)] if t not in self.failed), None) if left else None
                self.go(following)
                self.playing = following is not None
            elif do == "seek":
                at = request.get("position")
                if type(at) not in (int, float) or not 0 <= at <= 86400:
                    return {"error": "invalid_request"}
                self.position = self.seek = float(at)
            else:
                return {"error": "invalid_request"}
            self.changed()
            return self.status()

    def settings(self, request):
        with self.guard:
            for key in ("mode", "autoplay", "shuffle", "tell", "cd", "cd_open"):
                if key in request:
                    if type(request[key]) is not bool:
                        return {"error": "invalid_request"}
                    setattr(self, key, request[key])
            if "shuffle" in request:
                self.reorder()
            if "repeat" in request:
                if request["repeat"] not in REPEAT:
                    return {"error": "invalid_request"}
                self.repeat = request["repeat"]
            if "cd_seconds" in request:
                if type(request["cd_seconds"]) is not int or request["cd_seconds"] not in CD_SECONDS:
                    return {"error": "invalid_request"}
                self.cd_seconds = request["cd_seconds"]
            if "comments" in request:
                if request["comments"] not in COMMENTS:
                    return {"error": "invalid_request"}
                self.comments = request["comments"]
            if "volume" in request:
                if type(request["volume"]) not in (int, float) or not 0 <= request["volume"] <= 1:
                    return {"error": "invalid_request"}
                self.volume = float(request["volume"])
            if "folder" in request:
                if not isinstance(request["folder"], str) or len(request["folder"]) > 1024 or "\0" in request["folder"]:
                    return {"error": "invalid_request"}
                self.use(request["folder"].strip().strip('"'))
            if request.get("rescan") is True:
                self.message = None
                self.scan()
            self.changed()
            return self.status()

    def use(self, folder):
        if folder and not Path(folder).is_absolute():
            self.message = "フォルダは絶対パスで指定してください。"
            return
        self.folder, self.message, self.playing, self.current, self.position = folder, None, False, None, 0.0
        self.scan()

    @staticmethod
    def shell():
        root = os.environ.get("SystemRoot")
        path = Path(root) / "System32/WindowsPowerShell/v1.0/powershell.exe" if root else None
        return str(path) if path and path.is_file() else None

    def pick(self, _request):
        """Opens the folder chooser of Windows; the answer is collected by status()."""
        with self.guard:
            self.poll_pick()
            shell = self.shell()
            if shell is None:
                return {"error": "picker_unavailable"}
            if self.picking is None:
                try:
                    self.picking = subprocess.Popen([shell, "-NoProfile", "-STA", "-Command", PICK], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                except OSError:
                    self.picking = None
                    return {"error": "picker_unavailable"}
                threading.Thread(target=self._wait, args=(self.picking,), daemon=True).start()
            return self.status()

    def _wait(self, child):
        try:
            out, _none = child.communicate(timeout=600)
        except subprocess.TimeoutExpired:
            child.kill()
            out = b""
        with self.guard:
            self.picked = out.decode("utf-8", "replace").strip().lstrip("\ufeff")

    def poll_pick(self):
        if self.picking is not None and self.picked is not None:
            folder, self.picking, self.picked = self.picked, None, None
            if folder:
                self.use(folder)
                self.seq += 1
                self.save()

    def report(self, request):
        ident, position, duration = request.get("id"), request.get("position"), request.get("duration")
        if any(type(v) not in (int, float) or not 0 <= v <= 86400 for v in (position, duration)):
            return {"error": "invalid_request"}
        with self.guard:
            if ident == self.current:
                self.position, self.duration, self.seek = float(position), float(duration), None
                if time.monotonic() - self.reported > 20:
                    self.reported = time.monotonic()
                    self.save()
        return {"ok": True}

    def close(self):
        self.scan_id += 1
        if self.picking is not None:
            self.picking.kill()
        self.save()


player = None


def initialize(context):
    global player
    player = Music(context)
    for name, handler in {"status": player.status, "library": player.library, "chunk": player.chunk, "control": player.control,
                          "settings": player.settings, "folder.pick": player.pick, "report": player.report}.items():
        context.register(name, handler)


def terminate(_context):
    if player:
        player.close()
