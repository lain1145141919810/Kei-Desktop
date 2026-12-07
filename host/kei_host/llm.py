"""Wire formats for chat models. Pure request/response translation; no network and no secrets on disk."""
import json
import re
from urllib.parse import quote

# id -> (label, path appended to a base URL, default base URL)
API_FORMATS = {
    "openai-chat": {"label": "OpenAI Chat Completions 互換", "base": "https://api.openai.com/v1"},
    "openai-responses": {"label": "OpenAI Responses", "base": "https://api.openai.com/v1"},
    "anthropic-messages": {"label": "Anthropic Messages", "base": "https://api.anthropic.com"},
    "gemini": {"label": "Google Gemini", "base": "https://generativelanguage.googleapis.com"},
    "ollama": {"label": "Ollama（ネイティブ）", "base": "http://127.0.0.1:11434"},
}
DEFAULT_FORMAT = "openai-chat"
ANTHROPIC_VERSION = "2023-06-01"
DEFAULT_MAX_TOKENS = 4096
_VERSIONED = re.compile(r"/v\d+[a-z0-9]*$")


class Incomplete(ValueError):
    """The provider stopped before the reply was complete."""


def request_path(fmt, path, model, *, stream=False, exact=False):
    """Path (and provider-required query) for one request.

    `exact` keeps endpoints saved before formats existed byte-for-byte.
    """
    path = (path or "").rstrip("/")
    if fmt == "gemini":
        verb = ":streamGenerateContent" if stream else ":generateContent"
        path = re.sub(r":(?:stream)?generateContent$", "", path, flags=re.I)
        if "/models/" not in path:
            if not _VERSIONED.search(path):
                path += "/v1beta"
            path += "/models/" + quote(model.removeprefix("models/"), safe="")
        return path + verb + ("?alt=sse" if stream else "")
    if exact:
        return path or "/"
    if fmt == "ollama":
        return path if path.endswith("/api/chat") else (path + "/chat" if path.endswith("/api") else path + "/api/chat")
    tail = {"openai-chat": "/chat/completions", "openai-responses": "/responses", "anthropic-messages": "/messages"}[fmt]
    if path.endswith(tail):
        return path
    # ".../anthropic" and bare hosts need the version; ".../v1", ".../v4" style bases already have one.
    if not _VERSIONED.search(path) and (not path or fmt == "anthropic-messages"):
        path += "/v1"
    return path + tail


def models_path(fmt, path):
    """Path that lists models for a base or complete endpoint."""
    path = (path or "").rstrip("/")
    path = re.sub(r"/(?:chat/completions|completions|responses|messages)$", "", path)
    if fmt == "ollama":
        return re.sub(r"/api(?:/chat)?$", "", path) + "/api/tags"
    if fmt == "gemini":
        path = re.sub(r"/models(?:/.*)?$", "", path)
        return (path if _VERSIONED.search(path) else path + "/v1beta") + "/models"
    if not _VERSIONED.search(path) and (not path or fmt == "anthropic-messages"):
        path += "/v1"
    return path + "/models"


def headers(fmt, token):
    result = {"Content-Type": "application/json", "Accept": "application/json"}
    if fmt == "anthropic-messages":
        result["anthropic-version"] = ANTHROPIC_VERSION
        if token:
            result["x-api-key"] = token
    elif token and fmt == "gemini":
        result["x-goog-api-key"] = token
    elif token:
        result["Authorization"] = "Bearer " + token
    return result


def _parts(content):
    """OpenAI-style content -> [(kind, value)]. Images are data: URLs."""
    if isinstance(content, str):
        return [("text", content)]
    out = []
    for part in content:
        if part.get("type") == "text":
            out.append(("text", part["text"]))
        elif part.get("type") == "image_url":
            head, data = part["image_url"]["url"].split(",", 1)
            out.append(("image", (head[5:].split(";", 1)[0], data)))
    return out


def _split_system(messages):
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system" and isinstance(m["content"], str))
    turns = []
    for message in messages:
        if message["role"] == "system":
            continue
        parts = _parts(message["content"])
        if turns and turns[-1][0] == message["role"]:
            turns[-1][1].extend(parts)     # formats that require strict alternation
        else:
            turns.append((message["role"], parts))
    while turns and turns[0][0] != "user":
        turns.pop(0)
    if not turns:
        turns = [("user", [("text", "…")])]
    return system, turns


def request_body(fmt, model, messages, *, stream=False, json_mode=False, max_tokens=None, extra=None):
    extra = dict(extra or {})
    limit = max_tokens or extra.pop("max_tokens", None)
    extra.pop("max_tokens", None)
    if fmt == "openai-chat":
        body = {"model": model, "messages": messages, "stream": stream, **extra}
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        if limit:
            body["max_tokens"] = limit
        return body
    system, turns = _split_system(messages)
    sampling = {k: extra[k] for k in ("temperature", "top_p") if k in extra}
    if fmt == "openai-responses":
        items = [{"role": role, "content": [
            {"type": "output_text" if role == "assistant" else "input_text", "text": value} if kind == "text"
            else {"type": "input_image", "image_url": f"data:{value[0]};base64,{value[1]}"} for kind, value in parts]}
            for role, parts in turns]
        body = {"model": model, "input": items, "stream": stream, "store": False, **sampling}
        if system:
            body["instructions"] = system
        if "reasoning_effort" in extra:
            body["reasoning"] = {"effort": extra["reasoning_effort"]}
        if json_mode:
            body["text"] = {"format": {"type": "json_object"}}
            # The API requires the word JSON in the input itself.
            for item in items[-1:]:
                item["content"].append({"type": "input_text", "text": "(Reply as one JSON object.)"})
        if limit:
            body["max_output_tokens"] = max(16, limit)
        return body
    if fmt == "anthropic-messages":
        body = {"model": model, "max_tokens": limit or DEFAULT_MAX_TOKENS, "stream": stream, **sampling,
                "messages": [{"role": role, "content": [
                    {"type": "text", "text": value} if kind == "text" else
                    {"type": "image", "source": {"type": "base64", "media_type": value[0], "data": value[1]}}
                    for kind, value in parts]} for role, parts in turns]}
        if system:
            body["system"] = system
        if "thinking" in extra:
            body["thinking"] = extra["thinking"]
        return body
    if fmt == "gemini":
        config = {**({"temperature": sampling["temperature"]} if "temperature" in sampling else {}),
                  **({"topP": sampling["top_p"]} if "top_p" in sampling else {})}
        if json_mode:
            config["responseMimeType"] = "application/json"
        if limit:
            config["maxOutputTokens"] = limit
        body = {"contents": [{"role": "model" if role == "assistant" else "user", "parts": [
            {"text": value} if kind == "text" else {"inlineData": {"mimeType": value[0], "data": value[1]}}
            for kind, value in parts]} for role, parts in turns]}
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        if config:
            body["generationConfig"] = config
        return body
    if fmt == "ollama":
        rows = [{"role": "system", "content": system}] if system else []
        for role, parts in turns:
            row = {"role": role, "content": "\n".join(v for k, v in parts if k == "text")}
            images = [v[1] for k, v in parts if k == "image"]
            rows.append({**row, "images": images} if images else row)
        options = {**sampling, **({"num_predict": limit} if limit else {})}
        body = {"model": model, "messages": rows, "stream": False}
        if "enable_thinking" in extra:
            body["think"] = extra["enable_thinking"]
        if json_mode:
            body["format"] = "json"
        if options:
            body["options"] = options
        return body
    raise ValueError("Unknown API format")


def reply_text(fmt, document):
    """Public reply text of a complete response. Reasoning parts are never included."""
    if fmt == "openai-chat":
        return document["choices"][0]["message"]["content"]
    if fmt == "openai-responses":
        if document.get("status") not in (None, "completed"):
            raise Incomplete("Incomplete response")
        return "".join(part["text"] for item in document["output"] if item.get("type") == "message"
                       for part in item.get("content", []) if part.get("type") == "output_text")
    if fmt == "anthropic-messages":
        if document.get("stop_reason") in ("max_tokens", "refusal"):
            raise Incomplete("Incomplete response")
        return "".join(part["text"] for part in document["content"] if part.get("type") == "text")
    if fmt == "gemini":
        candidate = document["candidates"][0]
        if candidate.get("finishReason") not in (None, "STOP"):
            raise Incomplete("Incomplete response")
        return "".join(part["text"] for part in candidate["content"]["parts"] if "text" in part and not part.get("thought"))
    if fmt == "ollama":
        return document["message"]["content"]
    raise ValueError("Unknown API format")


def stream_event(fmt, event):
    """(text, finished) for one SSE data object. Raises Incomplete for a truncated or failed reply."""
    if fmt == "openai-chat":
        choices = event.get("choices") or []
        if not choices:
            return "", False
        reason = choices[0].get("finish_reason")
        if reason and reason != "stop":
            raise Incomplete("Incomplete reply")
        token = (choices[0].get("delta") or {}).get("content")
        return token if isinstance(token, str) else "", reason == "stop"
    kind = event.get("type")
    if fmt == "openai-responses":
        if kind in ("response.failed", "response.incomplete", "error"):
            raise Incomplete("Incomplete reply")
        return (event["delta"] if kind == "response.output_text.delta" else ""), kind == "response.completed"
    if fmt == "anthropic-messages":
        if kind == "error":
            raise Incomplete("Incomplete reply")
        delta = event.get("delta") or {}
        if kind == "message_delta" and delta.get("stop_reason") in ("max_tokens", "refusal"):
            raise Incomplete("Incomplete reply")
        return (delta.get("text", "") if kind == "content_block_delta" and delta.get("type") == "text_delta" else ""), kind == "message_stop"
    if fmt == "gemini":
        candidates = event.get("candidates") or []
        if not candidates:
            return "", False
        reason = candidates[0].get("finishReason")
        if reason and reason != "STOP":
            raise Incomplete("Incomplete reply")
        parts = (candidates[0].get("content") or {}).get("parts") or []
        return "".join(p["text"] for p in parts if "text" in p and not p.get("thought")), reason == "STOP"
    raise ValueError("Streaming is unavailable for this API format")


def streams(fmt):
    return fmt != "ollama"


def model_ids(fmt, document):
    if fmt == "ollama":
        rows = [item.get("name") for item in document.get("models", [])]
    elif fmt == "gemini":
        rows = [item.get("name", "").removeprefix("models/") for item in document.get("models", [])
                if "generateContent" in (item.get("supportedGenerationMethods") or ["generateContent"])]
    else:
        rows = [item.get("id") for item in document.get("data", [])]
    return sorted({row for row in rows if isinstance(row, str) and 0 < len(row) <= 120})[:400]


def dumps(body):
    return json.dumps(body, ensure_ascii=False).encode("utf-8")
