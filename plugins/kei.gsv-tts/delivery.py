"""Small, per-utterance timing changes relative to the owner's configured Aqua voice."""
import math

# Maximum deviation is five percent. Keep voice identity/reference consistent across clauses.
DELIVERY = {
    "neutral": (1.0, 0.0), "warm": (.99, .008), "shy": (.965, .018),
    "sad": (.955, .022), "serious": (1.012, -.008), "happy": (1.025, -.009),
    "surprised": (1.02, .004), "angry": (1.025, -.008), "excited": (1.045, -.012),
}


def phrasing(tuning, tone):
    if tone not in DELIVERY:
        return tuning
    rate, pause = DELIVERY[tone]
    result = dict(tuning)
    for key, scale, offset, low, high in (("speed", rate, 0, .85, 1.25),
                                          ("pause_second", 1, pause, .08, .40)):
        base = tuning.get(key)
        if type(base) in (int, float) and math.isfinite(base):
            result[key] = round(max(low, min(high, base * scale + offset)), 3)
    return result

