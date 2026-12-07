"""Kei Studio's checks of a plugin, done with Kei's own host code (host/kei_host), so a plugin that passes here passes
in Kei Desktop. Run as: python -I -B plugin-check.py <host dir> <command> <args...>; one JSON line on stdout.

  manifest <plugin dir>                 kei_host.package.manifest(), and the raw YAML mapping (even when it fails)
  stage <zip> <empty dir>               kei_host.package.stage_archive(): the ZIP read back as Kei installs it
  ast <plugin dir>                      main.py (and other .py) parsed, never run: syntax, initialize(), ctx.register("…")
  test <plugin dir> <data dir> <json>   the real worker (kei_host.worker) started as Kei starts it: activate, the calls,
                                        shutdown; json = {"calls": [{"action", "arguments"}], "config": {...}}
"""
import ast
import json
import os
import subprocess
import sys
from pathlib import Path


def out(value):
    sys.stdout.write(json.dumps(value, ensure_ascii=True, default=str) + "\n")
    sys.stdout.flush()


def error_of(error):
    return {"code": getattr(error, "code", type(error).__name__), "status": getattr(error, "status", None), "message": getattr(error, "message", str(error))}


def main():
    host, command, args = os.path.abspath(sys.argv[1]), sys.argv[2], sys.argv[3:]
    sys.path.insert(0, host)
    if command == "manifest":
        import yaml
        from kei_host.package import ApiError, manifest
        root = Path(args[0]).resolve()
        raw = None
        try:
            raw = yaml.safe_load((root / "metadata.yaml").read_bytes()[:32769])
        except Exception as error:  # noqa: BLE001 - said as it is
            raw = {"__error__": str(error)}
        try:
            out({"ok": True, "manifest": manifest(root), "raw": raw if isinstance(raw, dict) else None})
        except ApiError as error:
            out({"ok": False, "error": error_of(error), "raw": raw if isinstance(raw, dict) else None})
        return
    if command == "stage":
        from kei_host.package import ApiError, stage_archive
        try:
            out({"ok": True, "manifest": stage_archive(Path(args[0]).read_bytes(), Path(args[1]))})
        except ApiError as error:
            out({"ok": False, "error": error_of(error)})
        return
    if command == "ast":
        root = Path(args[0])
        files = sorted(p for p in root.rglob("*.py") if not any(part.startswith(".") or part == "__pycache__" for part in p.relative_to(root).parts))
        problems, registers, has_initialize, dynamic = [], [], False, False
        for file in files:
            rel = file.relative_to(root).as_posix()
            try:
                tree = ast.parse(file.read_text("utf-8"), filename=rel)
            except SyntaxError as error:
                problems.append({"file": rel, "line": error.lineno, "message": f"SyntaxError: {error.msg}"})
                continue
            except UnicodeError:
                problems.append({"file": rel, "line": None, "message": "not UTF-8"})
                continue
            if rel != "main.py":
                continue
            for node in ast.walk(tree):
                if isinstance(node, ast.FunctionDef) and node.name == "initialize" and node in tree.body:
                    has_initialize = True
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "register" and node.args:
                    first = node.args[0]
                    if isinstance(first, ast.Constant) and isinstance(first.value, str):
                        registers.append({"action": first.value, "line": node.lineno})
                    else:
                        dynamic = True
        out({"ok": True, "files": [f.relative_to(root).as_posix() for f in files], "problems": problems, "initialize": has_initialize,
             "registers": registers, "dynamicRegister": dynamic})
        return
    if command == "test":
        plugin, data, spec = Path(args[0]).resolve(), Path(args[1]).resolve(), json.loads(args[2])
        data.mkdir(parents=True, exist_ok=True)
        entry = "import sys; sys.path.insert(0,sys.argv.pop(1)); from kei_host.worker import run; run()"
        env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR", "TEMP", "TMP") if key in os.environ}
        child = subprocess.Popen([sys.executable, "-I", "-B", "-u", "-c", entry, host, str(plugin), str(data)], cwd=plugin, env=env,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        lines = [json.dumps({"method": "activate", "config": spec.get("config") or {}})]
        for call in spec.get("calls", [])[:20]:
            lines.append(json.dumps({"method": "call", "action": call.get("action"), "arguments": call.get("arguments") or {}}))
        lines.append(json.dumps({"method": "shutdown"}))
        try:
            stdout, stderr = child.communicate("\n".join(lines).encode() + b"\n", timeout=float(spec.get("timeout", 30)))
        except subprocess.TimeoutExpired:
            child.kill()
            stdout, stderr = child.communicate()
            out({"ok": False, "error": {"code": "timeout", "message": "the worker did not answer in time"}, "stderr": stderr.decode("utf-8", "replace")[-4000:]})
            return
        answers = [json.loads(line) for line in stdout.decode("utf-8", "replace").splitlines() if line.strip().startswith("{")]
        # The worker says only the error's name; when starting failed, the same start once more, for the traceback.
        trace = None
        if answers and answers[0].get("ok") is False:
            probe = ("import sys, traceback, importlib.util; sys.path.insert(0, sys.argv[1]); sys.path.insert(0, sys.argv[2])\n"
                     "from kei_sdk import Context\n"
                     "try:\n"
                     " spec = importlib.util.spec_from_file_location('kei_plugin_main', sys.argv[2] + '/main.py'); m = importlib.util.module_from_spec(spec); sys.modules[spec.name] = m; spec.loader.exec_module(m)\n"
                     " m.initialize(Context(sys.argv[3], {}))\n"
                     "except Exception: traceback.print_exc()\n")
            try:
                trace = subprocess.run([sys.executable, "-I", "-B", "-c", probe, host, str(plugin), str(data)], cwd=plugin, env=env, capture_output=True, timeout=20).stderr.decode("utf-8", "replace")[-4000:] or None
            except subprocess.TimeoutExpired:
                trace = "(the start did not finish in time)"
        out({"ok": True, "answers": answers, "exit": child.returncode, "stderr": stderr.decode("utf-8", "replace")[-4000:], "trace": trace})
        return
    out({"ok": False, "error": {"code": "unknown_command", "message": command}})


if __name__ == "__main__":
    main()
