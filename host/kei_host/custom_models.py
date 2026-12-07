"""Vision, embedding, speech and transcription models the user adds (custom-models-v1.json).

They appear in the model registry as the provider `user.models` beside the plugins' own models.
Credentials are reference names; values come from `credentials` and are never stored here.
"""
import base64
import http.client
import io
import json
import math
import re
import struct
import threading
import time
import uuid
import wave
from urllib.parse import quote
from uuid import uuid4

from . import credentials, llm
from .chat import VISION_PROBE, Activity, Provider, parse_chat_endpoint
from .host import write_json
from .mcp_client.config import env_name
from .package import ApiError

PLUGIN_ID = "user.models"
NAME = "追加したモデル"
MAX_MODELS = 64
MAX_REPLY = 2 * 1024 * 1024
IDENT = re.compile(r"[a-z0-9]{12}")
_VERSIONED = re.compile(r"/v\d+[a-z0-9]*$")
# capability -> API format -> label
FORMATS = {
    "vision": {key: value["label"] for key, value in llm.API_FORMATS.items()},
    "embedding": {"openai-embeddings": "OpenAI Embeddings 互換", "gemini-embeddings": "Google Gemini", "ollama-embeddings": "Ollama（ネイティブ）"},
    "tts": {"openai-speech": "OpenAI Speech 互換"},
    "asr": {"openai-transcriptions": "OpenAI Transcriptions 互換"},
}
TAILS = {"openai-embeddings": "/embeddings", "openai-speech": "/audio/speech", "openai-transcriptions": "/audio/transcriptions"}
EXTENSIONS = {"audio/wav": "wav", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/flac": "flac"}


def bad(message, code="invalid_custom_model"):
    raise ApiError(422, code, message)


def _text(value, size, *, empty=False):
    if not isinstance(value, str) or len(value) > size or any(ord(char) < 32 for char in value):
        bad("Text field is invalid")
    value = value.strip()
    if not value and not empty:
        bad("Field must not be empty")
    return value


def normalize(raw, ident):
    allowed = {"id", "capability", "name", "apiFormat", "endpoint", "model", "credentialRef", "timeoutSeconds", "voice"}
    if not isinstance(raw, dict) or set(raw) - allowed:
        bad("Unsupported model field")
    capability, fmt = raw.get("capability"), raw.get("apiFormat")
    if capability not in FORMATS:
        bad("Choose what the model is for")
    if fmt not in FORMATS[capability]:
        bad("Choose a supported API format", "invalid_api_format")
    endpoint = _text(raw.get("endpoint"), 2000)
    parse_chat_endpoint(endpoint)
    model = _text(raw.get("model"), 120)
    ref = raw.get("credentialRef") or None
    if ref is not None and not (isinstance(ref, str) and env_name(ref)):
        bad("credentialRef must be a reference name", "invalid_credential_ref")
    timeout = raw.get("timeoutSeconds", 25)
    if type(timeout) is not int or not 1 <= timeout <= 28:
        bad("timeoutSeconds must be 1 to 28")
    entry = {"id": ident, "capability": capability, "apiFormat": fmt, "endpoint": endpoint, "model": model,
             "name": _text(raw.get("name") or model, 60), "credentialRef": ref, "timeoutSeconds": timeout}
    if capability == "tts":
        entry["voice"] = _text(raw.get("voice") or "", 80, empty=True)
    return entry


def request_path(fmt, path, model):
    path = (path or "").rstrip("/")
    if fmt == "gemini-embeddings":
        path = re.sub(r":(?:batchEmbedContents|embedContent)$", "", path, flags=re.I)
        if "/models/" not in path:
            path = (path if _VERSIONED.search(path) else path + "/v1beta") + "/models/" + quote(model.removeprefix("models/"), safe="")
        return path + ":batchEmbedContents"
    if fmt == "ollama-embeddings":
        return re.sub(r"/api(?:/embed)?$", "", path) + "/api/embed"
    tail = TAILS[fmt]
    if path.endswith(tail):
        return path
    return (path or "/v1") + tail


class CustomModels:
    def __init__(self, root):
        self.path = root / "custom-models-v1.json"
        self.guard = threading.RLock()
        self.items = []
        self.slots = threading.BoundedSemaphore(8)
        try:
            raw = json.loads(self.path.read_text("utf-8"))
        except (OSError, ValueError, RecursionError):
            raw = []
        for item in raw[:MAX_MODELS] if isinstance(raw, list) else []:
            try:
                if isinstance(item, dict) and isinstance(item.get("id"), str) and IDENT.fullmatch(item["id"]):
                    self.items.append(normalize(item, item["id"]))
            except ApiError:
                continue

    # ---- registry view
    def get(self, ident, capability=None):
        with self.guard:
            return next((item for item in self.items if item["id"] == ident and capability in (None, item["capability"])), None)

    def ready(self, entry):
        return not entry["credentialRef"] or bool(credentials.lookup(entry["credentialRef"]))

    def providers(self):
        with self.guard:
            return [{"pluginId": PLUGIN_ID, "name": NAME, "version": "1", "capability": capability,
                     "models": [item["id"] for item in self.items if item["capability"] == capability],
                     "requiresCredential": False, "enabled": True, "custom": True, "streaming": False, "cancellation": False}
                    for capability in FORMATS]

    def describe(self):
        with self.guard:
            return [{**item, "credentialPresent": self.ready(item) if item["credentialRef"] else None} for item in self.items]

    @staticmethod
    def formats():
        return {capability: [{"id": key, "label": label} for key, label in formats.items()] for capability, formats in FORMATS.items()}

    # ---- editing
    def save(self, body):
        if not isinstance(body, dict):
            bad("Model must be an object")
        with self.guard:
            ident = body.get("id")
            old = self.get(ident) if ident is not None else None
            if ident is not None and old is None:
                raise ApiError(404, "custom_model_not_found", "Model was not found")
            if old is None and len(self.items) >= MAX_MODELS:
                raise ApiError(429, "custom_model_limit", "Too many models")
            if old is not None and body.get("capability") != old["capability"]:
                bad("The purpose of a model cannot be changed")
            entry = normalize(body, ident or uuid4().hex[:12])
            items = [entry if item["id"] == ident else item for item in self.items] if old else [*self.items, entry]
            write_json(self.path, items)
            self.items = items
            return entry

    def delete(self, ident):
        with self.guard:
            if self.get(ident) is None:
                raise ApiError(404, "custom_model_not_found", "Model was not found")
            items = [item for item in self.items if item["id"] != ident]
            write_json(self.path, items)
            self.items = items

    # ---- calls
    def provider(self, entry):
        """Chat-format provider for a vision model."""
        return Provider({key: entry[key] for key in ("apiFormat", "endpoint", "model", "credentialRef", "timeoutSeconds")
                         if entry[key] is not None})

    def _http(self, entry, method, path, body=None, media="application/json"):
        token = None
        if entry["credentialRef"]:
            token = credentials.lookup(entry["credentialRef"])
            if not token:
                raise ApiError(503, "model_credential_unavailable", "Configured credential is missing")
        address = parse_chat_endpoint(entry["endpoint"])
        family = "gemini" if entry["apiFormat"].startswith("gemini") else "openai-chat"
        headers = {**llm.headers(family, token), "Content-Type": media, "Accept": "*/*"}
        connect = http.client.HTTPSConnection if address.scheme == "https" else http.client.HTTPConnection
        client = connect(address.hostname, address.port, timeout=entry["timeoutSeconds"])
        try:
            client.request(method, path, body, headers)
            response = client.getresponse()
            if not 200 <= response.status < 300:
                code = "model_provider_unauthorized" if response.status in (401, 403) else "model_provider_failed"
                raise ApiError(502, code, f"The model service returned HTTP {response.status}")
            raw = response.read(MAX_REPLY + 1)
            if len(raw) > MAX_REPLY:
                raise ApiError(502, "model_output_invalid", "The reply is too large")
            return raw
        except TimeoutError as error:
            raise ApiError(504, "model_provider_timeout", "The model service timed out") from error
        except (OSError, http.client.HTTPException) as error:
            raise ApiError(502, "model_connection_failed", "The model service could not be reached") from error
        finally:
            client.close()

    def run(self, entry, inputs):
        if not self.slots.acquire(blocking=False):
            raise ApiError(429, "model_provider_busy", "Wait until other model requests finish")
        try:
            return getattr(self, "_" + entry["capability"])(entry, inputs)
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError) as error:
            raise ApiError(502, "model_output_invalid", "The model service returned an unexpected reply") from error
        finally:
            self.slots.release()

    def _vision(self, entry, inputs):
        image = inputs["image"]
        return {"text": self.provider(entry).exchange([{"role": "user", "content": [
            {"type": "text", "text": inputs["prompt"]},
            {"type": "image_url", "image_url": {"url": f'data:{image["mime"]};base64,{image["base64"]}'}}]}], Activity(None))[:12000]}

    def _embedding(self, entry, inputs):
        fmt, texts, model = entry["apiFormat"], inputs["texts"], entry["model"]
        path = request_path(fmt, parse_chat_endpoint(entry["endpoint"]).path, model)
        if fmt == "gemini-embeddings":
            name = "models/" + model.removeprefix("models/")
            body = {"requests": [{"model": name, "content": {"parts": [{"text": text}]}} for text in texts]}
        elif fmt == "ollama-embeddings":
            body = {"model": model, "input": texts}
        else:
            body = {"model": model, "input": texts, "encoding_format": "float"}
        data = json.loads(self._http(entry, "POST", path, llm.dumps(body)))
        if fmt == "gemini-embeddings":
            vectors = [item["values"] for item in data["embeddings"]]
        elif fmt == "ollama-embeddings":
            vectors = data["embeddings"]
        else:
            vectors = [row["embedding"] for row in sorted(data["data"], key=lambda row: row["index"])]
        return {"dimensions": len(vectors[0]), "vectors": vectors}

    def _tts(self, entry, inputs):
        # The app's own voice names are not names this service knows.
        body = {"model": entry["model"], "input": inputs["text"], "voice": entry.get("voice") or "alloy", "response_format": "wav"}
        raw = self._http(entry, "POST", request_path(entry["apiFormat"], parse_chat_endpoint(entry["endpoint"]).path, entry["model"]), llm.dumps(body))
        mime = ("audio/wav" if raw[:4] == b"RIFF" else "audio/ogg" if raw.startswith(b"OggS") else "audio/flac" if raw.startswith(b"fLaC") else "audio/mpeg")
        return {"audio": {"mime": mime, "base64": base64.b64encode(raw).decode("ascii")}}

    def _asr(self, entry, inputs):
        audio = inputs["audio"]
        boundary = "kei-" + uuid.uuid4().hex
        fields = {"model": entry["model"]}
        if isinstance(inputs.get("locale"), str) and inputs["locale"].strip():
            fields["language"] = inputs["locale"].split("-")[0].lower()
        parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode() for key, value in fields.items()]
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.{EXTENSIONS[audio["mime"]]}"\r\n'
                     f'Content-Type: {audio["mime"]}\r\n\r\n'.encode() + base64.b64decode(audio["base64"], validate=True) + b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        raw = self._http(entry, "POST", request_path(entry["apiFormat"], parse_chat_endpoint(entry["endpoint"]).path, entry["model"]),
                         b"".join(parts), f"multipart/form-data; boundary={boundary}")
        return {"text": json.loads(raw)["text"]}

    # ---- helpers for the form
    def discover(self, body):
        entry = normalize({**(body if isinstance(body, dict) else {}), "model": "-", "name": "-"}, "0" * 12)
        path = parse_chat_endpoint(entry["endpoint"]).path
        if entry["capability"] == "vision":
            return {"models": self.provider(entry).list_models(Activity(None))}
        family = {"gemini-embeddings": "gemini", "ollama-embeddings": "ollama"}.get(entry["apiFormat"], "openai-chat")
        path = re.sub(r"(?:/embeddings|/audio/(?:speech|transcriptions)|/api/embed)$", "", path.rstrip("/"))
        document = json.loads(self._http(entry, "GET", llm.models_path(family, path)))
        if family == "gemini":
            rows = [item.get("name", "").removeprefix("models/") for item in document.get("models", [])
                    if "embedContent" in (item.get("supportedGenerationMethods") or [])]
            return {"models": sorted(filter(None, rows))[:400]}
        return {"models": llm.model_ids(family, document)}

    def test(self, body):
        """One tiny real request. Uses the given draft, or a stored model by ID."""
        entry = self.get(body.get("id")) if isinstance(body, dict) and set(body) == {"id"} else normalize(body, "0" * 12)
        if entry is None:
            raise ApiError(404, "custom_model_not_found", "Model was not found")
        started = time.perf_counter()
        capability = entry["capability"]
        inputs = {
            "vision": {"prompt": "What single colour fills this image? Answer with one English word.", "image": {"mime": "image/png", "base64": VISION_PROBE}},
            "embedding": {"texts": ["こんにちは", "hello"]},
            "tts": {"text": "テストです。"},
            "asr": {"audio": {"mime": "audio/wav", "base64": silence()}},
        }[capability]
        output = self.run(entry, inputs)
        detail, ok = None, True
        if capability == "vision":
            ok = bool(re.search(r"\bred\b|赤|红", output["text"], re.I))
        elif capability == "embedding":
            vectors = output["vectors"]
            ok = len(vectors) == 2 and all(isinstance(v, list) and len(v) == output["dimensions"] and
                                           all(type(n) in (int, float) and math.isfinite(n) for n in v) for v in vectors)
            detail = output["dimensions"]
        elif capability == "tts":
            ok = len(output["audio"]["base64"]) > 200
        else:
            ok = isinstance(output["text"], str)
        return {"ok": ok, "detail": detail, "latencyMs": round((time.perf_counter() - started) * 1000, 1)}


def silence():
    out = io.BytesIO()
    with wave.open(out, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        writer.writeframes(struct.pack("<h", 0) * 8000)
    return base64.b64encode(out.getvalue()).decode("ascii")
