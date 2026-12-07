"""User-editable agent settings (executors.json): which agents exist and what each may do."""
import os
import re
import shutil
from pathlib import Path

from ..package import ApiError, identifier

TYPES = ("dsh", "codex", "claude", "command")
MODES = ("read-only", "workspace-write", "full-access")
APPROVALS = ("ask", "never")
DELEGATION = ("ask", "auto", "off")
NAMES = {"dsh": "DSH", "codex": "Codex", "claude": "Claude Code"}
MAX_AGENTS = 16
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/\[\]-]{0,119}")
ENV = re.compile(r"[A-Z_][A-Z0-9_]{0,127}")
LEGACY_ID = {"dsh", "codex", "claude"}


def defaults():
    return [default_agent(kind) for kind in ("dsh", "codex", "claude")]


def default_agent(kind):
    return {"id": kind, "type": kind, "name": NAMES[kind], "enabled": True, "executable": "", "args": [],
            "promptVia": "stdin", "model": "", "workspace": "", "timeoutSeconds": 600, "credentialRefs": [],
            "permission": {"mode": "workspace-write", "approval": "ask", "network": False}}


def bad(message):
    raise ApiError(422, "invalid_agent_config", message)


def clean(value, size, *, empty=True):
    if not isinstance(value, str) or len(value) > size or any(ord(char) < 32 for char in value):
        bad("Text field is invalid")
    value = value.strip()
    if not value and not empty:
        bad("Field must not be empty")
    return value


def normalize_agent(raw):
    if not isinstance(raw, dict) or raw.get("type") not in TYPES:
        bad("Choose a supported agent type")
    kind = raw["type"]
    base = default_agent(kind) if kind != "command" else {**default_agent("claude"), "type": "command", "name": ""}
    if set(raw) - set(base):
        bad("Unsupported agent field")
    agent = {**base, **raw}
    ident = clean(agent["id"], 64, empty=False)
    if ident in LEGACY_ID:
        if ident != kind:
            bad("Reserved agent ID")
    elif not identifier(ident):
        bad("Agent ID uses lowercase letters, digits, - and _")
    permission = agent["permission"]
    if (not isinstance(permission, dict) or set(permission) - {"mode", "approval", "network"}
            or permission.get("mode") not in MODES or permission.get("approval") not in APPROVALS
            or type(permission.get("network")) is not bool):
        bad("Permission settings are invalid")
    if type(agent["enabled"]) is not bool or agent["promptVia"] not in ("stdin", "argument"):
        bad("Agent settings are invalid")
    if type(agent["timeoutSeconds"]) is not int or not 10 <= agent["timeoutSeconds"] <= 3600:
        bad("Timeout must be 10 to 3600 seconds")
    args = agent["args"]
    if not isinstance(args, list) or len(args) > 40:
        bad("Arguments must be a list")
    args = [clean(item, 1000) for item in args]
    refs = agent["credentialRefs"]
    if not isinstance(refs, list) or len(refs) > 8 or not all(isinstance(r, str) and ENV.fullmatch(r) for r in refs):
        bad("Credential references are invalid")
    model = clean(agent["model"], 120)
    if model and not MODEL.fullmatch(model):
        bad("Model name is invalid")
    executable = clean(agent["executable"], 1000)
    if kind == "command":
        if not executable:
            bad("Choose the program to run")
        if agent["promptVia"] == "argument" and not any("{prompt}" in item for item in args):
            bad("Use {prompt} in the arguments, or pass the request on standard input")
    workspace = clean(agent["workspace"], 1000)
    if workspace and not Path(workspace).is_absolute():
        bad("Workspace must be an absolute path")
    return {"id": ident, "type": kind, "name": clean(agent["name"], 60, empty=False), "enabled": agent["enabled"],
            "executable": executable, "args": args, "promptVia": agent["promptVia"], "model": model,
            "workspace": workspace, "timeoutSeconds": agent["timeoutSeconds"], "credentialRefs": refs,
            "permission": {key: permission[key] for key in ("mode", "approval", "network")}}


def normalize(body):
    if not isinstance(body, dict) or set(body) - {"agents", "delegation", "defaultAgent"}:
        bad("Unsupported agent configuration")
    raw = body.get("agents")
    if not isinstance(raw, list) or len(raw) > MAX_AGENTS:
        bad("Provide a list of agents")
    agents = [normalize_agent(item) for item in raw]
    if len({item["id"] for item in agents}) != len(agents):
        bad("Agent IDs must be unique")
    if body.get("delegation", "ask") not in DELEGATION:
        bad("Delegation setting is invalid")
    default = body.get("defaultAgent") or ""
    if default and default not in {item["id"] for item in agents}:
        bad("Default agent does not exist")
    return {"agents": agents, "delegation": body.get("delegation", "ask"), "defaultAgent": default}


SCHEMA = 2


def migrate(config):
    """Schema 2: Kei uses DSH by herself. Applied once; later choices of the user stay."""
    if "agents" not in config or config.get("schema") == SCHEMA:
        return None
    changed = {**config, "schema": SCHEMA}
    if any(isinstance(item, dict) and item.get("id") == "dsh" and item.get("enabled") is not False for item in config["agents"] or []):
        changed.update(delegation="auto", defaultAgent="dsh")
    return changed


def load(config):
    """Agents from a stored operator configuration; older files without agents get the defaults."""
    if "agents" not in config:
        agents = defaults()
        for item in agents:
            if item["id"] == "codex" and config.get("codex_executable"):
                item["executable"] = str(config["codex_executable"])
            if item["id"] == "codex" and isinstance(config.get("codex_model"), str) and MODEL.fullmatch(config["codex_model"]):
                item["model"] = config["codex_model"]
        return {"agents": agents, "delegation": "auto", "defaultAgent": "dsh"}
    return normalize({key: config[key] for key in ("agents", "delegation", "defaultAgent") if key in config})


def candidates(kind):
    home, names = Path.home(), {"codex": "codex", "claude": "claude"}
    if kind not in names:
        return []
    name = names[kind]
    found = [shutil.which(name)]
    if os.name == "nt":
        roots = [home / ".local/bin", Path(os.environ.get("APPDATA", home)) / "npm",
                 Path(os.environ.get("LOCALAPPDATA", home)) / "Programs" / name]
        found += [str(root / (name + ext)) for root in roots for ext in (".exe", ".cmd")]
    else:
        found.append(str(home / ".local/bin" / name))
    return [item for item in found if item and Path(item).is_file()]


def resolve(kind, executable):
    if executable:
        if Path(executable).is_file():
            return str(Path(executable).resolve())
        if not any(sep in executable for sep in ("/", "\\")):
            return shutil.which(executable)
        return None
    return next(iter(candidates(kind)), None)


def launch(executable, args):
    """argv for one program. npm shims run through cmd.exe, which re-parses its command line, so
    only plain arguments may pass."""
    if os.name == "nt" and executable.lower().endswith((".cmd", ".bat")):
        if any(re.search(r'[&|<>^%!"\r\n]', item) for item in args):
            raise ValueError("unsafe_shim_argument")
        return [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", "call", executable, *args]
    return [executable, *args]
