"""In-memory credential values pushed by the trusted desktop process.

Values never reach disk, logs, API responses or child process environments. The desktop keeps
the encrypted copy (OS keychain) and pushes it again after each host start. A reference that
was not pushed falls back to the process environment, as before.
"""
import os
import re
import threading

from .package import ApiError

NAME = re.compile(r"[A-Z_][A-Z0-9_]{0,127}")
_guard = threading.Lock()
_values = {}


def lookup(name):
    if not isinstance(name, str):
        return None
    with _guard:
        value = _values.get(name)
    return value or os.environ.get(name) or None


def store(body):
    if not isinstance(body, dict) or set(body) != {"name", "value"}:
        raise ApiError(422, "invalid_credential", "Send a credential name and value")
    name, value = body["name"], body["value"]
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise ApiError(422, "invalid_credential_ref", "Use an upper-case reference name")
    with _guard:
        if value is None:
            _values.pop(name, None)
        elif (isinstance(value, str) and 0 < len(value) <= 4096
              and all(33 <= ord(char) < 127 for char in value)):
            if name not in _values and len(_values) >= 128:
                raise ApiError(429, "credential_limit", "Too many stored credentials")
            _values[name] = value
        else:
            raise ApiError(422, "invalid_credential", "Credential values are printable ASCII without spaces")
    return {"name": name, "present": bool(lookup(name))}


def exported(names):
    """Only names an operator explicitly assigned to one child process."""
    with _guard:
        return {name: _values[name] for name in names if name in _values}
