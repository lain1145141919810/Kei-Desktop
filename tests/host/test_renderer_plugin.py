"""External Render API: the renderer slot and its permission (docs/sdk/RENDER.md)."""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "host"))
from kei_host.package import ApiError, manifest  # noqa: E402

SOURCE = ROOT / "plugins/kei.render-plan"


class RendererSlot(unittest.TestCase):
    def copy(self, folder, text, page=None):
        copy = Path(folder)
        (copy / "main.py").write_bytes((SOURCE / "main.py").read_bytes())
        (copy / "plan.html").write_bytes(page if page is not None else (SOURCE / "plan.html").read_bytes())
        (copy / "metadata.yaml").write_text(text, "utf-8")
        return copy

    def test_the_sample_renderer_is_valid(self):
        rules = manifest(SOURCE)
        self.assertEqual(rules["entries"]["plan"]["slot"], "renderer")

    def test_a_renderer_needs_the_feature_and_the_permission(self):
        text = (SOURCE / "metadata.yaml").read_text("utf-8")
        with tempfile.TemporaryDirectory() as folder:
            for broken in (text.replace(", renderer-pages-v1", ""), text.replace("permissions: [render.scene]", "permissions: []")):
                with self.assertRaises(ApiError):
                    manifest(self.copy(folder, broken))

    def test_a_renderer_page_may_bring_its_engine_other_pages_stay_small(self):
        text = (SOURCE / "metadata.yaml").read_text("utf-8")
        big = b"<!doctype html><script>" + b"/*" + b"x" * (3 * 1024 * 1024) + b"*/</script>"
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(manifest(self.copy(folder, text, big))["entries"]["plan"]["slot"], "renderer")
            with self.assertRaises(ApiError):
                manifest(self.copy(folder, text.replace("slot: renderer", "slot: extensions"), big))
            with self.assertRaises(ApiError):
                manifest(self.copy(folder, text, b"<!doctype html>" + b"x" * (7 * 1024 * 1024)))


if __name__ == "__main__":
    unittest.main()
