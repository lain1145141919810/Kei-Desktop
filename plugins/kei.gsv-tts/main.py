"""Connect to an already-running loopback GPT-SoVITS v2 /tts service."""

import base64
import http.client
import json
from urllib.parse import urlencode

MAX_WAV = 562_500
OPTIONS = {
    "ref_audio_path", "prompt_text", "prompt_lang", "aux_ref_audio_paths", "text_lang",
    "top_k", "top_p", "temperature", "text_split_method", "batch_size",
    "batch_threshold", "split_bucket", "speed_factor", "fragment_interval",
    "seed", "parallel_infer", "repetition_penalty",
}


def initialize(context):
    settings = context.config or {}
    port = settings.get("port", 9880)
    parameters = json.loads(settings.get("parameters", "{}"))
    if not isinstance(parameters, dict) or set(parameters) - OPTIONS:
        raise ValueError("Invalid GPT-SoVITS synthesis options")

    native = settings.get("protocol") == "kei"
    if native:
        from delivery import phrasing
        try:
            from emotion_policy import EmotionVoicePolicy
        except ModuleNotFoundError as exc:
            if exc.name != "emotion_policy":
                raise
            style_policy = None
        else:
            style_policy = EmotionVoicePolicy()

    def synthesize(message):
        params = {**parameters, "text": message["input"]["text"], "media_type": "wav", "streaming_mode": False}
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=17)
        try:
            if native:
                # Reproduce the original desktop voice registry and one-reference-per-reply policy.
                hint = str(message["input"].get("voice", "")).split(":")
                turn = hint[2] if len(hint) == 3 and hint[0] in ("kei-style", "kei-delivery") else None
                label = hint[1] if turn else None
                emotion = {"voice_emotion":label, "emotion_source":"llm"} if style_policy and label in style_policy.config["styles"] else {}
                chosen = style_policy.select(params["text"], emotion, turn_id=turn) if style_policy else {"voice":"kei", "tts_tuning":{}}
                tuning = phrasing(chosen["tts_tuning"], label) if hint[0] == "kei-delivery" else chosen["tts_tuning"]
                allowed = {"top_k", "top_p", "temperature", "speed", "pause_second", "cut_method"}
                query = {"text":params["text"], "voice":chosen["voice"], "text_language":"日文", "preset":"balanced"}
                query.update({k:v for k,v in tuning.items() if k in allowed})
                connection.request("POST", "/tts/file?" + urlencode(query))
            else:
                connection.request("GET", "/tts?" + urlencode(params, doseq=True))
            response = connection.getresponse()
            if response.status != 200:
                raise RuntimeError("Local synthesis service returned HTTP " + str(response.status))
            raw = response.read(MAX_WAV + 1)
        finally:
            connection.close()
        if not 44 < len(raw) <= MAX_WAV or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
            raise RuntimeError("Local synthesis service did not return a supported WAV")
        return {"audio": {"mime": "audio/wav", "base64": base64.b64encode(raw).decode("ascii")}}

    context.register("tts.synthesize", synthesize)
