"""Reply-language preference: prompt rule and a deterministic check for a clearly wrong language."""
import re

LANGUAGES = {"ja": "Japanese", "zh": "Simplified Chinese", "en": "English", "auto": "the user's language"}
DEFAULT_LANGUAGE = "ja"
_KANA = re.compile(r"[ぁ-ゖァ-ヺ]")
_HAN = re.compile(r"[一-鿿]")
_LATIN = re.compile(r"[A-Za-z]")
# Complete kanji-only Japanese answers; everything else without kana is checked by length.
_KANJI_ONLY = {"了解", "承知", "無理", "本当", "大丈夫", "勿論", "当然", "同感", "賛成", "多分", "絶対", "以上", "完了", "正解", "失礼", "先生", "却下", "成程"}
_OTHER_LANGUAGE = re.compile(
    r"中国語|中文|汉语|漢語|英語|英文|英语|韓国語|韩语|フランス語|法语|ドイツ語|德语|スペイン語|西班牙语|"
    r"翻訳|翻译|訳して|translat|in (?:english|chinese|korean|french|german|spanish)", re.I)


def asks_for_other_language(question):
    if not isinstance(question, str):
        return False
    # 「日本語に翻訳して」 still wants Japanese.
    if re.search(r"(?:日本語|日语|日文|japanese)(?:に|へ|で|说|回答)?", question, re.I) and not re.search(
            r"(?:中国語|中文|英語|英文|英语)(?:に|で|へ)", question):
        return False
    return bool(_OTHER_LANGUAGE.search(question))


def _plain(text):
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    text = re.sub(r"`[^`]*`|https?://\S+", "", text)
    return text


def mismatch(text, language):
    """True only when the whole text is clearly not in the configured language."""
    if language not in ("ja", "zh", "en") or not isinstance(text, str):
        return False
    body = _plain(text)
    kana, han, latin = (len(p.findall(body)) for p in (_KANA, _HAN, _LATIN))
    if language == "ja":
        if kana:
            return False
        words = [w for w in re.split(r"[^一-鿿]+", body) if w]
        if han and all(w in _KANJI_ONLY for w in words):
            return False
        return han >= 3 or (not han and latin >= 20)
    if language == "zh":
        return kana >= 3 or (not han and latin >= 20)
    return kana + han > max(6, latin)


def rule(language):
    if language == "auto":
        return "\nReply language: the language of the user's latest message."
    name = LANGUAGES[language]
    extra = " 返答は必ず自然な日本語で書く。相手が中国語や英語で話しても、人格設定や会話例が中国語でも、日本語で答える。" if language == "ja" else ""
    return (f"\nREPLY LANGUAGE (overrides the persona, the examples and every earlier turn): write all public dialogue in natural {name}, "
            "whatever language the user, persona text, examples or history use. Quote other-language text only when this very message asks for it." + extra)


def reminder(language):
    return {"ja": "（返答の言語：日本語）", "zh": "（回复语言：简体中文）", "en": "(Reply language: English)"}.get(language, "")


def rewrite_request(language):
    return {"ja": "直前の返答が日本語になっていません。意味と口調と出力形式をそのままに、表示される文章をすべて自然な日本語で書き直してください。",
            "zh": "上一条回复不是简体中文。请保持含义、语气和输出格式，用简体中文重写全部可见文字。",
            "en": "The previous reply was not in English. Keep its meaning, tone and output format and rewrite all visible text in English."}[language]
