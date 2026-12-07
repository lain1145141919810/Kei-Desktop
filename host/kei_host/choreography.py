"""Motions the language model composes itself.

The model writes a few key poses in plain anatomical terms. This module only bounds the shape and
the numbers; HAST-SEC solves the actual joints and may still refuse the motion.
"""
import json
import math

COMPOSE_ID = "hast.compose"
MODES = ("compose", "library")
DEFAULT_MODE = "compose"
MAX_KEYS = 8
PLACES = ("rest", "hip", "belly", "chest", "heart", "chin", "cheek", "mouth", "ear", "forehead", "crown", "behindHead", "side",
          "low", "front", "frontLow", "frontHigh", "up", "upOut", "wave", "across", "open", "offer", "together")
SHAPES = ("relaxed", "open", "fist", "point", "peace", "thumb")
PALMS = ("in", "down", "up", "front", "back")
HEAD = {"pitch": (-30, 35), "yaw": (-50, 50), "roll": (-25, 25)}
TORSO = {"lean": (-10, 24), "turn": (-35, 35), "side": (-16, 16)}
NUDGE = {"dx": (-.4, .4), "dy": (-.4, .4), "dz": (-.4, .4)}


def _number(value, low, high):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError("number")
    return round(float(min(high, max(low, value))), 3)


def _fields(raw, limits):
    if not isinstance(raw, dict):
        raise ValueError("object")
    # Unknown fields are dropped: a decorative extra must not cost the whole motion.
    return {key: _number(raw[key], *limit) for key, limit in limits.items() if key in raw}


def _arm(raw):
    if isinstance(raw, str):
        raw = {"hand": raw}
    arm = _fields(raw, NUDGE)
    hand, shape, palm = raw.get("hand", "rest"), raw.get("shape", "relaxed"), raw.get("palm", "in")
    if hand not in PLACES:
        raise ValueError("hand")
    arm["hand"] = hand
    arm["shape"] = shape if shape in SHAPES else "relaxed"
    arm["palm"] = palm if palm in PALMS else "in"
    return arm


def normalize(raw):
    """Bounded copy of a plan, or None when it describes no motion."""
    try:
        if not isinstance(raw, dict) or not isinstance(raw.get("keys"), list) or not 1 <= len(raw["keys"]) <= MAX_KEYS:
            return None
        keys, last = [], 0.0
        for index, item in enumerate(raw["keys"]):
            if not isinstance(item, dict):
                return None
            at = _number(item.get("at", (index + 1) / (len(raw["keys"]) + 1)), .05, .95)
            key = {"at": round(max(at, last + .04), 3)}
            if key["at"] > .97:
                return None
            last = key["at"]
            if "head" in item:
                key["head"] = _fields(item["head"], HEAD)
            if "torso" in item:
                key["torso"] = _fields(item["torso"], TORSO)
            for side in ("left", "right"):
                if side in item:
                    key[side] = _arm(item[side])
            keys.append(key)
        if not any(len(key) > 1 for key in keys):
            return None
        keys = [{**key, "at": min(key["at"], .95)} for key in keys]
        if any(b["at"] <= a["at"] for a, b in zip(keys, keys[1:])):
            return None
        return {"seconds": _number(raw.get("seconds", 2), .8, 6), "keys": keys}
    except (ValueError, TypeError, OverflowError):
        return None


def available(catalog):
    return any(item.get("id") == COMPOSE_ID for item in (catalog or {}).get("motions") or [])


def prompt():
    example = {"motion": COMPOSE_ID, "plan": {"seconds": 2.2, "keys": [
        {"at": .3, "right": {"hand": "chin", "shape": "relaxed"}, "head": {"roll": 8, "pitch": 6}},
        {"at": .75, "right": {"hand": "offer", "shape": "open", "palm": "up"}, "head": {"roll": 0}}]}}
    return (
        " COMPOSE YOUR OWN BODY MOTION: you are the performer. Invent the motion that fits what you are saying and feeling now "
        "instead of reusing a stock clip; vary it from turn to turn. Write it as a body step "
        + json.dumps(example, separators=(",", ":"))
        + ". plan.seconds 0.8-6; keys 1-8, at is the moment as a fraction of the whole (increasing, 0.05-0.95); the body starts and ends at rest; "
        "parts not mentioned keep their previous pose. left/right are HER OWN hands. hand is one of " + ",".join(PLACES)
        + "; shape " + ",".join(SHAPES) + "; palm " + ",".join(PALMS)
        + "; optional dx (outward) dy (up) dz (forward) -0.4..0.4 nudge the hand. head degrees: pitch + looks down, yaw + turns to her left, "
        "roll + tilts to her right. torso degrees: lean + forward, turn + to her left, side + to her right. "
        "Repeat a key with opposite dx or yaw for waving or shaking. Use 2-4 keys normally, at least 0.3 s between keys, one composed step per reply. "
        "The physical solver enforces joint limits and balance. Legs cannot be composed; use a library motion for legs.")
