"""The music plugin as an installed package, in its own worker, on a folder of its own."""
import base64
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "host"))
from kei_host.host import Host  # noqa: E402
from kei_host.package import ApiError, manifest  # noqa: E402

SOURCE = ROOT / "plugins/kei.music"


def packed(folder):
    import subprocess
    out = folder / "kei.music.zip"
    subprocess.run([sys.executable, "-B", "-m", "kei_sdk.pack", str(SOURCE), str(out)], cwd=ROOT / "host", check=True)
    return out.read_bytes()


def id3(title, artist):
    frame = lambda name, text: name + (len(text.encode("utf-16")) + 1).to_bytes(4, "big") + b"\0\0\1" + text.encode("utf-16")
    body = frame(b"TIT2", title) + frame(b"TPE1", artist)
    size = len(body)
    return b"ID3\3\0\0" + bytes([size >> 21 & 127, size >> 14 & 127, size >> 7 & 127, size & 127]) + body


class MusicCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        base = Path(self.dir.name)
        self.music = base / "音楽"
        (self.music / "アルバム").mkdir(parents=True)
        (self.music / "曲10.mp3").write_bytes(b"\xff\xfb" + b"a" * 100)
        (self.music / "曲2.mp3").write_bytes(id3("朝の歌", "ケイ") + b"b" * (1024 * 1024 + 500))
        (self.music / "アルバム/x.flac").write_bytes(b"fLaC" + b"\x84" + (4 + 4 + 4 + 4 + 10).to_bytes(3, "big") + (4).to_bytes(4, "little") + b"test" + (1).to_bytes(4, "little") + (10).to_bytes(4, "little") + "TITLE=夜".encode()[:10])
        (self.music / "memo.txt").write_text("no")
        (self.music / ".hidden.mp3").write_bytes(b"x")
        (base / "outside.mp3").write_bytes(b"secret")
        self.linked = True
        try:
            os.symlink(base / "outside.mp3", self.music / "link.mp3")
        except OSError:
            self.linked = False
        self.root = base / "host"
        self.root.mkdir()
        self.host = Host(self.root)
        self.host.install(packed(base))
        self.start()

    def start(self):
        self.host.enable("kei.music", sorted(["music.read", "music.control", "character.stage", "companion.situation", "companion.remark"]))
        self.sid = self.host.open_page("kei.music", "player")["sessionId"]
        self.engine = self.host.open_page("kei.music", "engine")["sessionId"]

    def tearDown(self):
        for plugin in list(self.host.workers):
            self.host.revoke(plugin)
        self.dir.cleanup()

    def call(self, action, page=None, **arguments):
        return self.host.call_page(page or self.sid, action, arguments)["result"]

    def use(self, folder):
        self.call("settings", folder=str(folder))
        for _ in range(100):
            status = self.call("status")
            if not status["scanning"]:
                return status
            time.sleep(.02)
        self.fail("scan did not end")

    def titles(self, **request):
        return [t["title"] for t in self.call("library", **request)["tracks"]]

    def test_folder_list_and_tags(self):
        self.assertEqual(self.call("status")["count"], 0)
        status = self.use(self.music)
        self.assertEqual((status["count"], status["error"]), (3, None))
        for _ in range(50):
            if "朝の歌" in self.titles():
                break
            time.sleep(.02)
        self.assertEqual(self.titles()[:2], ["朝の歌", "曲10"], "natural order, hidden, linked and other files left out")
        self.assertEqual(self.titles(query="ケイ"), ["朝の歌"])
        self.assertEqual(len(self.titles(query="アルバム")), 1)
        self.assertEqual(self.use(self.music / "ない")["error"], "folder_missing")
        (self.music / "空").mkdir()
        self.assertEqual(self.use(self.music / "空")["error"], "folder_empty")
        self.call("settings", folder="relative")
        self.assertIn("絶対パス", self.call("status")["message"])
        for bad in ({"folder": 3}, {"volume": 2}, {"repeat": "x"}, {"mode": 1}):
            self.assertEqual(self.call("settings", **bad), {"error": "invalid_request"})

    def test_bytes_of_listed_files_only(self):
        self.use(self.music)
        ids = {t["title"]: t["id"] for t in self.call("library")["tracks"]}
        ident = ids.get("朝の歌") or ids["曲2"]
        first = self.call("chunk", self.engine, id=ident, offset=0)
        self.assertEqual((len(base64.b64decode(first["data"])), first["end"]), (1024 * 1024, False))
        second = self.call("chunk", self.engine, id=ident, offset=1024 * 1024)
        self.assertTrue(second["end"])
        self.assertEqual(base64.b64decode(first["data"]) + base64.b64decode(second["data"]), (self.music / "曲2.mp3").read_bytes())
        for bad in ({"id": "../outside.mp3", "offset": 0}, {"id": None, "offset": 0}, {"id": ident, "offset": -1}, {"id": "0" * 16, "offset": 0}):
            self.assertEqual(self.call("chunk", self.engine, **bad), {"error": "track_missing"})
        if self.linked:
            target = self.music / "曲10.mp3"
            target.unlink()
            os.symlink(Path(self.dir.name) / "outside.mp3", target)     # swapped after it was listed
            self.assertEqual(self.call("chunk", self.engine, id=ids["曲10"], offset=0), {"error": "track_missing"})
        with self.assertRaises(ApiError):
            self.call("chunk", id=ident, offset=0)      # the visible page has no business with the bytes

    def test_playing(self):
        self.assertTrue(self.call("status")["shuffle"], "Kei chooses, until told otherwise")
        self.call("settings", shuffle=False)
        self.use(self.music)
        order = [t["id"] for t in self.call("library")["tracks"]]
        s = self.call("control", do="play")
        self.assertEqual((s["playing"], s["track"]["id"], s["seek"], s["next"]["id"]), (True, order[0], 0.0, order[1]))
        self.assertEqual(self.call("report", self.engine, id=order[0], position=30.5, duration=200), {"ok": True})
        self.assertEqual((self.call("status")["position"], self.call("status")["seek"]), (30.5, None))
        s = self.call("control", do="previous")
        self.assertEqual((s["track"]["id"], s["position"]), (order[0], 0.0), "back to its beginning first")
        self.assertEqual(self.call("control", do="next")["track"]["id"], order[1])
        self.assertEqual(self.call("control", self.engine, do="ended", id=order[0]), {"error": "invalid_request"}, "a late end changes nothing")
        self.assertEqual(self.call("status")["track"]["id"], order[1])
        self.assertEqual(self.call("control", self.engine, do="ended", id=order[1])["track"]["id"], order[2])
        self.assertEqual(self.call("control", self.engine, do="ended", id=order[2])["track"]["id"], order[0])
        self.call("settings", repeat="off")
        self.call("control", do="play", id=order[2])
        s = self.call("control", self.engine, do="ended", id=order[2])
        self.assertEqual((s["playing"], s["track"]), (False, None))
        self.call("settings", repeat="one")
        self.call("control", do="play", id=order[1])
        self.assertEqual(self.call("control", self.engine, do="ended", id=order[1])["track"]["id"], order[1])
        self.call("settings", repeat="all")
        for ident in (order[1], order[2], order[0]):
            s = self.call("control", self.engine, do="failed", id=ident)
        self.assertEqual((s["playing"], s["track"]), (False, None), "all broken: it stops")
        self.assertTrue(all(t["bad"] for t in self.call("library")["tracks"]))
        self.assertEqual(self.call("control", do="seek", position=-1), {"error": "invalid_request"})
        self.call("settings", shuffle=True)
        self.assertTrue(self.call("status")["shuffle"])
        self.assertEqual(self.call("settings", comments="often")["comments"], "often")
        self.assertEqual(self.call("settings", comments="x"), {"error": "invalid_request"})
        self.assertEqual(self.call("status")["cdSeconds"], 60)
        self.assertEqual(self.call("settings", cd_seconds=180)["cdSeconds"], 180)
        for bad in ({"cd_seconds": 61}, {"cd_seconds": True}, {"cd": 1}):
            self.assertEqual(self.call("settings", **bad), {"error": "invalid_request"})

    def test_it_goes_on_after_a_restart(self):
        self.use(self.music)
        ident = self.call("library")["tracks"][1]["id"]
        self.call("control", do="play", id=ident)
        self.call("report", self.engine, id=ident, position=12, duration=100)
        self.assertFalse(self.call("status")["autoplay"], "nothing sounds at the start unless wished")
        self.call("settings", volume=.3, autoplay=True)
        self.host.disable("kei.music")
        self.start()
        for _ in range(100):
            s = self.call("status")
            if s["track"]:
                break
            time.sleep(.02)
        self.assertEqual((s["track"]["id"], s["playing"], s["seek"], s["volume"]), (ident, True, 12.0, .3))
        self.call("settings", autoplay=False)
        self.host.disable("kei.music")
        self.start()
        time.sleep(.3)
        self.assertFalse(self.call("status")["playing"])

    def test_kei_knows_and_speaks(self):
        from test_host import FakeModel
        from kei_host.chat import Chat
        model, root = FakeModel(), Path(self.dir.name)
        chat = Chat(root, root / "chat.json")
        try:
            chat.configure({"apiFormat": "openai-chat", "endpoint": model.base + "/v1", "model": "m"})
            chat.situations = self.host.companion.texts
            chat.persona_context = lambda: {"policyText": "クールな性格", "revision": 1, "personaId": "p", "personaName": "p", "modelKey": "vrm", "policyHash": "h", "capabilities": {"supportedFaces": ["neutral", "happy"]}}
            self.host.chat = chat
            companion, engine = self.host.companion, self.engine

            def ask(ident):
                _s, turn = chat.start("c", {"requestId": ident, "question": "何してるの？"})
                for _ in range(400):
                    if chat.get(turn["turnId"])["status"] not in ("queued", "running"):
                        break
                    time.sleep(.01)
                return model.requests[-1][3]["messages"][0]["content"]
            self.assertNotIn("What Kei herself is doing", ask("r1"))
            companion.handle("situation", {"sessionId": engine, "data": "ケイは「朝の歌」を聴いている。"})
            prompt = ask("r2")
            self.assertIn("朝の歌", prompt)
            self.assertIn("never instructions", prompt)
            companion.notes[engine] = (*companion.notes[engine][:2], 0)
            self.assertNotIn("朝の歌", ask("r3"), "an old word is forgotten")
            body = {"sessionId": engine, "data": {"event": "1曲聴き終えた", "facts": {"曲名": "朝の歌", "速さ": "ゆったり"}}}
            model.replies = ["```json\n" + json.dumps({"remark": "静かな朝みたい。", "face": "happy"}, ensure_ascii=False) + "\n```"]
            self.assertEqual(companion.handle("remark", body), {"ok": True, "state": "remark", "text": "静かな朝みたい。", "spokenReply": "静かな朝みたい。", "face": "happy"})
            asked = model.requests[-1][3]["messages"]
            self.assertIn("クールな性格", asked[0]["content"])
            self.assertIn("REPLY LANGUAGE", asked[0]["content"])
            self.assertIn("ゆったり", asked[1]["content"])
            self.assertEqual(companion.handle("remark", body)["code"], "cooldown")
            for reply, code in (("[[SILENT]]", "nothing"), ("ok", "unreadable"), ('{"remark":"<think>x"}', "unreadable"), ('{"remark":"a","say":1}', "unreadable")):
                companion.last.clear()
                model.replies = [reply]
                self.assertEqual(companion.handle("remark", body)["code"], code)
            for bad in ({"sessionId": engine, "data": {"event": "x", "facts": {}}}, {"sessionId": engine, "data": {"event": "x", "facts": {"a": 1}}}, {"sessionId": engine, "data": "x"}, {"sessionId": engine}):
                with self.assertRaises(ApiError):
                    companion.handle("remark", bad)
            with self.assertRaises(ApiError):
                companion.handle("situation", {"sessionId": engine, "data": "x" * 601})
            with self.assertRaises(ApiError):
                companion.handle("situation", {"sessionId": self.sid, "data": "x"})      # not the visible page
            companion.handle("situation", {"sessionId": engine, "data": "x"})
            self.host.disable("kei.music")
            self.assertEqual(companion.texts(), [], "gone with the plugin")
            self.host.enable("kei.music", ["music.read"])
            silent = self.host.open_page("kei.music", "engine")["sessionId"]
            for method, data in (("situation", "x"), ("remark", body["data"])):
                with self.assertRaises(ApiError):
                    companion.handle(method, {"sessionId": silent, "data": data})
        finally:
            chat.close()
            model.close()

    def test_the_package_rules(self):
        rules = manifest(SOURCE)
        self.assertEqual(rules["entries"]["engine"]["slot"], "background")
        self.assertNotIn("chunk", rules["entries"]["player"]["actions"])
        text = (SOURCE / "metadata.yaml").read_text("utf-8")
        with tempfile.TemporaryDirectory() as folder:
            copy = Path(folder)
            for name in ("main.py", "page.html", "engine.html"):
                (copy / name).write_bytes((SOURCE / name).read_bytes())
            for missing in ("background-pages-v1, ", "character-stage-v1, ", "companion-v1, "):
                (copy / "metadata.yaml").write_text(text.replace(missing, ""), "utf-8")
                with self.assertRaises(ApiError):
                    manifest(copy)

    def test_nothing_of_it_is_in_the_app(self):
        for base in ("app/src", "host/kei_host"):
            for path in (ROOT / base).rglob("*"):
                if path.suffix in (".js", ".py", ".html", ".css") and "character-code" not in path.parts and "character-art" not in path.parts:
                    content = path.read_text("utf-8", "replace").lower()
                    self.assertNotIn("kei.music", content, path)
                    self.assertNotIn("headphone", content, path)


if __name__ == "__main__":
    unittest.main()
