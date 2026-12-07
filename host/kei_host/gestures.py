"""Deterministic help for explicit gesture requests (「手を振って」「挥挥手」「raise your left hand」).

Only catalog IDs that are currently available are ever returned; nothing is invented.
"""
import re

_REQUEST = re.compile(
    r"て(?:ください|下さい|くれ|みて|ほしい|欲しい|もらえ|よ|ね)?[。！!？?〜~、\s]*$|てみ|できる|できます|お願い|"
    r"吗|嘛|吧|请|帮|给我|跟我|和我|对我|能不能|可以|能|一下|试|做|来|"
    r"\b(?:please|can you|could you|would you|will you|let me see|show me|try)\b", re.I)
_NEGATED = re.compile(r"(?:振ら|上げ|挙げ|動かさ|し|うなずか|頷か)ないで|しなくて|不要|不用|别|不许|don'?t|do not|stop", re.I)
_LEFT = re.compile(r"左|\bleft\b", re.I)
_RIGHT = re.compile(r"右|\bright\b", re.I)
_REPEAT = re.compile(r"^(?:もう(?:一度|一回|いっかい)|もっかい|再(?:来|做|试|試)?(?:一|1)?(?:遍|次|下)|又一次|again|once more|one more time)", re.I)

# (name, pattern, head gesture, builder(side) -> ordered catalog candidates [(id, variant)])
_WAVE = lambda side: ([("left-挥手打招呼", None), ("greeting-wave", "left-gentle")] if side == "left" else
                      [("greeting-wave", "right-cheerful"), ("right-挥手打招呼", None), ("kei-greet-composed", None)])
_RAISE = lambda side: [(f"{side or 'right'}-向上举过头部", None), (f"{side or 'right'}-向上抬到头部高度", None), (f"{side or 'right'}-向上抬高", None)]
_LOWER = lambda side: [(f"{side or 'right'}-向下放低", None)]
_SWING = lambda side: [(f"{side or 'right'}-摆动手臂", None)]
_LEG = lambda side: [(f"{side or 'right'}-抬腿", None)]
_POINT = lambda side: [("indicate-direction", f"{side or 'right'}-indicate")]
_TABLE = (
    ("wave", re.compile(r"手を?(?:振|ふ)|バイバイ|挥(?:一?挥|下|个)?手|揮手|招手|打个?招呼|\bwav(?:e|ing)\b", re.I), None, _WAVE),
    ("raise", re.compile(r"(?:手|腕)を?(?:上|挙|あ)げ|挙手|[抬举舉](?:起|高|一?下)?(?:你的|一下)?(?:左|右|双)?(?:手|胳膊|手臂)|(?:raise|lift|put up) (?:your |the )?(?:left |right )?(?:hand|arm)", re.I), None, _RAISE),
    ("lower", re.compile(r"(?:手|腕)を?(?:下|さ|お)(?:げ|ろ)|放下(?:左|右)?手|lower (?:your )?(?:left |right )?(?:hand|arm)", re.I), None, _LOWER),
    ("swing", re.compile(r"腕を?(?:振|回)|摆(?:动)?(?:左|右)?(?:手臂|胳膊)|swing (?:your )?(?:left |right )?arm", re.I), None, _SWING),
    ("leg", re.compile(r"(?:足|脚)を?(?:上|あ)げ|抬(?:起)?(?:左|右)?(?:腿|脚)|(?:raise|lift) (?:your )?(?:left |right )?(?:leg|foot)", re.I), None, _LEG),
    ("point", re.compile(r"指[さ差]|指(?:一下|向|着|左|右)|\bpoint (?:to|at|left|right)", re.I), None, _POINT),
    ("shake", re.compile(r"首を?横に?振|摇(?:摇|一下|个)?头|shake your head", re.I), "shake", lambda side: []),
    ("nod", re.compile(r"うなず|頷|点(?:点|一下|个)?头|\bnod\b", re.I), "nod", lambda side: [("ack-nod", "gentle-nod")]),
    ("tilt", re.compile(r"首を?(?:かし|傾)|歪(?:歪|一下|个)?头|tilt your head", re.I), "tilt", lambda side: []),
    ("think", re.compile(r"考えるポーズ|悩むポーズ|思考的?(?:动作|姿势)|thinking pose", re.I), None, lambda side: [("hesitate-pause", "right-chin-think")]),
    ("explain", re.compile(r"手を?広げ|(?:摊|攤)(?:开|手)|张开(?:双)?手|open your (?:hands|palms)", re.I), None, lambda side: [("explain-open-palm", "both-warm")]),
    ("listen", re.compile(r"聞くポーズ|倾听(?:的)?姿势|listening pose", re.I), None, lambda side: [("kei-listen-attentive", None)]),
)


def detect(question):
    """Name and side of an explicitly requested gesture, or None."""
    if not isinstance(question, str):
        return None
    text = re.sub(r'「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"', "", question).strip()
    if not text or len(text) > 120 or _NEGATED.search(text):
        return None
    for name, pattern, head, build in _TABLE:
        if pattern.search(text) and (len(text) <= 12 or _REQUEST.search(text)):
            side = "left" if _LEFT.search(text) else "right" if _RIGHT.search(text) else None
            return {"name": name, "side": side, "head": head, "candidates": build(side)}
    return None


def is_repeat(question):
    return isinstance(question, str) and len(question) <= 30 and bool(_REPEAT.search(question.strip()))


def requested(question, history):
    """The gesture for this turn; 「もう一回」 repeats the most recent requested one."""
    found = detect(question)
    if found or not is_repeat(question):
        return found
    for old in reversed(history[-4:]):
        found = detect(old.get("question"))
        if found:
            return found
        if not is_repeat(old.get("question")):
            return None
    return None


def ensure(performance, gesture, available):
    """Fill a missing explicit gesture. `available` is the live ordered list of catalog IDs."""
    if not gesture:
        return performance
    result = dict(performance) if performance else {"face": "smallSmile", "motion": "none", "body": [], "source": "gesture-request"}
    if any("plan" in step for step in result.get("body") or []):
        return result       # she composed the requested motion herself
    wanted = {ident for ident, _variant in gesture["candidates"]}
    if any(step["motion"] in wanted for step in result.get("body") or []):
        return result
    ids = set(available)
    for ident, variant in gesture["candidates"]:
        if ident in ids:
            # The user asked for this motion, so it replaces an unrelated one. It is not pinned
            # to a spoken phrase: it must still happen when speech is unavailable.
            step = {"motion": ident, "speed": 1.0, "strength": 0.9}
            if variant:
                step["variant"] = variant
            result["body"] = [step]
            result["source"] = "gesture-request"
            return result
    if gesture["head"] and result.get("motion") == "none":
        result["motion"] = gesture["head"]
        result["source"] = "gesture-request"
    return result
