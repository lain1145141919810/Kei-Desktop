"""Bilibili link parser, MCP companion bridge, and interactive panel backend."""
import json
import re
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from kei_sdk import MCPCallError

BV_RE = re.compile(r"(?<![0-9A-Za-z])(BV1[0-9A-Za-z]{9})(?![0-9A-Za-z])")
BV_LOOSE_RE = re.compile(r"(?<![0-9A-Za-z])(BV[0-9A-Za-z]{10})(?![0-9A-Za-z])", re.I)
AV_RE = re.compile(r"(?:bilibili\.com/video/|(?<![0-9A-Za-z]))av(\d{1,16})(?![0-9A-Za-z])", re.I)
B23_RE = re.compile(r"(?:https?://)?b23\.tv/([A-Za-z0-9_-]{4,32})", re.I)
SPACE_RE = re.compile(r"space\.bilibili\.com/(\d{1,16})", re.I)
SAFE_SERVER = re.compile(r"[a-z][a-z0-9_-]{0,59}")

VALID_ORDERS = {"totalrank", "click", "pubdate", "dm"}
VALID_RANK_CATS = {
    "all", "original", "rookie", "douga", "music", "dance", "game",
    "knowledge", "technology", "sports", "car", "life", "food",
    "animal", "fashion", "ent", "cinephile",
}
WRITE_TOOLS = {
    "comment": "bili_reply",
    "dynamic": "bili_send_dynamic",
}

# Standard Bilibili av -> BV algorithm (2024+ 58-base table)
_XOR_CODE = 23442827791579
_MAX_AID = 1 << 51
_BASE = 58
_ALPHABET = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf"


def av2bv(aid):
    aid = int(aid)
    if aid <= 0 or aid >= _MAX_AID:
        raise InvalidRequest("有効な av 番号ではありません")
    bytes_list = ["B", "V", "1", "0", "0", "0", "0", "0", "0", "0", "0", "0"]
    bv_index = len(bytes_list) - 1
    tmp = (_MAX_AID | aid) ^ _XOR_CODE
    while tmp != 0:
        bytes_list[bv_index] = _ALPHABET[tmp % _BASE]
        tmp //= _BASE
        bv_index -= 1
    bytes_list[3], bytes_list[9] = bytes_list[9], bytes_list[3]
    bytes_list[4], bytes_list[7] = bytes_list[7], bytes_list[4]
    return "".join(bytes_list)


class InvalidRequest(ValueError):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _resolve_b23(slug):
    if not slug or not re.fullmatch(r"[A-Za-z0-9_-]{4,32}", slug):
        return None
    opener = urllib.request.build_opener(_NoRedirect())
    req = urllib.request.Request(
        f"https://b23.tv/{slug}",
        method="GET",
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) KeiDesktop/1.0"},
    )
    try:
        with opener.open(req, timeout=2.5) as resp:
            return resp.geturl()
    except urllib.error.HTTPError as err:
        if err.code in (301, 302, 303, 307, 308):
            return err.headers.get("Location")
        return None
    except Exception:
        return None


def _extract_target(raw):
    m = BV_RE.search(raw)
    if m:
        return {"kind": "video", "bvid": m.group(1)}
    m = BV_LOOSE_RE.search(raw)
    if m:
        return {"kind": "video", "bvid": "BV" + m.group(1)[2:]}
    m = AV_RE.search(raw)
    if m:
        return {"kind": "video", "bvid": av2bv(m.group(1))}
    m = SPACE_RE.search(raw)
    if m:
        return {"kind": "user", "uid": int(m.group(1))}
    return None


def parse_input(raw):
    if not isinstance(raw, str) or not raw.strip() or len(raw) > 1200:
        raise InvalidRequest("Bilibili のリンク・BV ID・検索語を入力してください")
    text = raw.strip()
    found = _extract_target(text)
    if found:
        return found
    b23 = B23_RE.search(text)
    if b23:
        location = _resolve_b23(b23.group(1))
        if location:
            found = _extract_target(location)
            if found:
                return found
        raise InvalidRequest("b23.tv 短縮リンクを展開できませんでした。通常の bilibili.com リンクまたは BV ID を貼ってください")
    return {"kind": "search", "keyword": text[:180]}


def clean_text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise InvalidRequest("入力を確認してください")
    return value.strip()


def valid_bvid(value):
    s = clean_text(value, 32)
    m = BV_LOOSE_RE.fullmatch(s)
    if not m or not s.startswith("BV"):
        raise InvalidRequest("有効な BV ID が必要です（例：BV1xx411c7mD）")
    return s


def req_id(data, prefix):
    val = data.get("requestId") if isinstance(data, dict) else None
    if isinstance(val, str) and val.strip() and len(val) <= 100:
        return val.strip()
    return f"{prefix}-{int(time.time() * 1000)}"


def unwrap_mcp(receipt):
    result = receipt.get("result") or {}
    is_error = bool(result.get("isError"))
    structured = result.get("structuredContent")
    texts = []
    parsed = None
    for item in result.get("content", []):
        if isinstance(item, dict) and isinstance(item.get("text"), str):
            texts.append(item["text"])
            if parsed is None:
                try:
                    parsed = json.loads(item["text"])
                except (ValueError, RecursionError):
                    pass
    raw_text = "\n".join(texts)
    payload = parsed if parsed is not None else (structured if structured is not None else {"raw": raw_text})
    auth_needed = False
    if any(p in raw_text[:500] for p in ("凭证可能已过期", "凭据已过期", "登录已失效", "未登录", "请先登录")):
        auth_needed = True
    if isinstance(payload, dict) and (payload.get("logged_in") is False or payload.get("code") in ("auth_expired", "unauthorized", "account_required")):
        auth_needed = True
    return payload, raw_text, is_error, auth_needed


def _trim(s, limit):
    if not isinstance(s, str):
        return ""
    s = re.sub(r"[\x00-\x08\x0b-\x1f]", " ", s).strip()
    return s[:limit]


def initialize(context):
    cfg = context.config or {}
    server = str(cfg.get("server_id", "bilibili") or "bilibili").strip()
    if not SAFE_SERVER.fullmatch(server):
        raise InvalidRequest("MCP サービス ID が無効です")

    state_file = context.data_dir / "state-v1.json"

    def default_state():
        return {
            "seq": 1,
            "active": None,
            "history": [],
            "prefs": {
                "tell_kei": bool(cfg.get("default_tell_kei", True)),
                "auto_remark": bool(cfg.get("default_auto_remark", True)),
            },
            "remark_request": None,
        }

    def load_state():
        if not state_file.exists():
            return default_state()
        try:
            raw = json.loads(state_file.read_text("utf-8"))
            if not isinstance(raw, dict):
                return default_state()
            base = default_state()
            base["seq"] = int(raw.get("seq", 1))
            base["active"] = raw.get("active") if isinstance(raw.get("active"), dict) else None
            base["history"] = raw.get("history") if isinstance(raw.get("history"), list) else []
            if isinstance(raw.get("prefs"), dict):
                base["prefs"]["tell_kei"] = bool(raw["prefs"].get("tell_kei", base["prefs"]["tell_kei"]))
                base["prefs"]["auto_remark"] = bool(raw["prefs"].get("auto_remark", base["prefs"]["auto_remark"]))
            base["remark_request"] = raw.get("remark_request") if isinstance(raw.get("remark_request"), dict) else None
            return base
        except (OSError, ValueError):
            return default_state()

    store = load_state()

    def save_state(emit=True):
        store["seq"] = int(store.get("seq", 0)) + 1
        tmp = state_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
        tmp.replace(state_file)
        if emit:
            context.emit("bilibili.changed", {"seq": store["seq"]})

    def public_state():
        return {
            "serverId": server,
            "seq": store["seq"],
            "active": store["active"],
            "history": store["history"][:20],
            "prefs": dict(store["prefs"]),
            "remarkRequest": store["remark_request"],
        }

    def push_history(video_obj):
        entry = {
            "bvid": video_obj["bvid"],
            "title": video_obj["title"],
            "author": video_obj["author"],
            "duration": video_obj["duration"],
            "views": (video_obj.get("stat") or {}).get("view", 0),
            "at": int(time.time()),
        }
        items = [h for h in store["history"] if isinstance(h, dict) and h.get("bvid") != entry["bvid"]]
        store["history"] = [entry, *items][:20]

    def mcp_call(tool, args, request_id, *, confirmation=None, require_confirmation=False):
        receipt = context.call_mcp(
            server, tool, args, request_id,
            confirmation=confirmation, require_confirmation=require_confirmation,
        )
        payload, raw_text, is_error, auth_needed = unwrap_mcp(receipt)
        return payload, raw_text, is_error, auth_needed

    def act_state(_data):
        return public_state()

    def act_settings(data):
        if isinstance(data, dict):
            if "tell_kei" in data and isinstance(data["tell_kei"], bool):
                store["prefs"]["tell_kei"] = data["tell_kei"]
            if "auto_remark" in data and isinstance(data["auto_remark"], bool):
                store["prefs"]["auto_remark"] = data["auto_remark"]
            save_state()
        return public_state()

    def act_clear(_data):
        store["active"] = None
        store["remark_request"] = None
        save_state()
        return public_state()

    def act_remark_ask(data):
        active = store.get("active")
        if not active:
            raise InvalidRequest("先に Bilibili の動画を開いてください")
        store["remark_request"] = {
            "seq": store["seq"] + 1,
            "bvid": active["bvid"],
            "manual": True,
            "at": int(time.time()),
        }
        save_state()
        return public_state()

    def act_inspect(data):
        raw = data.get("input") if isinstance(data, dict) else None
        target = parse_input(raw)
        rid = req_id(data, "inspect")
        if target["kind"] == "search":
            return act_search({"keyword": target["keyword"], "order": "totalrank", "count": 12, "requestId": rid})
        if target["kind"] == "user":
            return act_user({"uid": target["uid"], "requestId": rid})
        bvid = target["bvid"]
        payload, raw_text, is_error, auth_needed = mcp_call("bili_video_info", {"bvid": bvid}, rid + "-info")
        if is_error or not isinstance(payload, dict) or not payload.get("title"):
            msg = payload.get("error") if isinstance(payload, dict) else raw_text[:200]
            return {"error": {"code": "video_fetch_failed", "message": msg or "動画情報を取得できませんでした"}}
        active = {
            "bvid": payload.get("bvid") or bvid,
            "aid": payload.get("aid"),
            "url": f"https://www.bilibili.com/video/{payload.get('bvid') or bvid}",
            "title": _trim(payload.get("title", ""), 200),
            "author": _trim(payload.get("author", ""), 80),
            "description": _trim(payload.get("description", ""), 2000),
            "duration": int(payload.get("duration") or 0),
            "pages": int(payload.get("pages") or 1),
            "tags": [_trim(t, 40) for t in (payload.get("tags") or [])[:12] if isinstance(t, str)],
            "stat": payload.get("stat") if isinstance(payload.get("stat"), dict) else {},
            "subtitle": None,
            "subtitle_lang": "",
            "subtitle_segments": 0,
            "subtitle_status": "loading",
            "comments": [],
            "comments_status": "loading",
            "danmakus": [],
            "danmakus_status": "loading",
            "loaded_at": int(time.time()),
        }
        store["active"] = active
        push_history(active)
        save_state()
        return {"kind": "video", "status": "account_required" if auth_needed else "received", "active": active, "state": public_state()}

    def act_detail_extra(data):
        bvid = valid_bvid(data.get("bvid"))
        part = data.get("part")
        if part not in ("subtitle", "comments", "danmaku"):
            raise InvalidRequest("part は subtitle / comments / danmaku のいずれかを指定してください")
        rid = req_id(data, f"extra-{part}")
        active = store.get("active")
        is_current = isinstance(active, dict) and active.get("bvid") == bvid

        if part == "subtitle":
            payload, raw_text, is_error, auth_needed = mcp_call("bili_subtitle", {"bvid": bvid}, rid)
            text_val = payload.get("text") if isinstance(payload, dict) and isinstance(payload.get("text"), str) else ""
            lang = payload.get("language", "") if isinstance(payload, dict) else ""
            segs = int(payload.get("segments", 0) or 0) if isinstance(payload, dict) else 0
            msg = payload.get("message") or payload.get("error") if isinstance(payload, dict) else ""
            status = "ready" if text_val.strip() else ("account_required" if auth_needed else "empty")
            trimmed = text_val[:24000]
            if is_current:
                active["subtitle"] = trimmed
                active["subtitle_lang"] = _trim(lang, 40)
                active["subtitle_segments"] = segs
                active["subtitle_status"] = status
                if store["prefs"].get("auto_remark") and (
                    not store["remark_request"] or store["remark_request"].get("bvid") != bvid
                ):
                    store["remark_request"] = {
                        "seq": store["seq"] + 1,
                        "bvid": bvid,
                        "manual": False,
                        "at": int(time.time()),
                    }
                save_state()
            return {"part": "subtitle", "bvid": bvid, "status": status, "language": lang, "segments": segs, "text": trimmed, "message": msg}

        if part == "comments":
            payload, _raw, is_error, auth_needed = mcp_call("bili_comments", {"bvid": bvid, "num": 15}, rid)
            raw_list = payload.get("comments", []) if isinstance(payload, dict) and isinstance(payload.get("comments"), list) else []
            cleaned = []
            for c in raw_list[:15]:
                if not isinstance(c, dict):
                    continue
                item = {
                    "rpid": c.get("rpid", 0),
                    "user": _trim(c.get("user", ""), 60),
                    "content": _trim(c.get("content", ""), 500),
                    "like": int(c.get("like", 0) or 0),
                    "reply_count": int(c.get("reply_count", 0) or 0),
                    "top_replies": [
                        {"user": _trim(s.get("user", ""), 50), "content": _trim(s.get("content", ""), 260), "like": int(s.get("like", 0) or 0)}
                        for s in (c.get("top_replies") or [])[:2] if isinstance(s, dict)
                    ],
                }
                cleaned.append(item)
            status = "ready" if cleaned else ("account_required" if auth_needed else "empty")
            if is_current:
                active["comments"] = cleaned
                active["comments_status"] = status
                save_state()
            return {"part": "comments", "bvid": bvid, "status": status, "comments": cleaned}

        payload, _raw, is_error, auth_needed = mcp_call("bili_danmaku", {"bvid": bvid, "num": 40}, rid)
        raw_dm = payload.get("danmakus", []) if isinstance(payload, dict) and isinstance(payload.get("danmakus"), list) else []
        cleaned_dm = [
            {"text": _trim(d.get("text", ""), 120), "time": round(float(d.get("time", 0) or 0), 1)}
            for d in raw_dm[:40] if isinstance(d, dict) and isinstance(d.get("text"), str) and d.get("text").strip()
        ]
        status = "ready" if cleaned_dm else ("account_required" if auth_needed else "empty")
        if is_current:
            active["danmakus"] = cleaned_dm
            active["danmakus_status"] = status
            save_state()
        return {"part": "danmaku", "bvid": bvid, "status": status, "danmakus": cleaned_dm}

    def act_search(data):
        keyword = clean_text(data.get("keyword"), 180)
        order = data.get("order", "totalrank")
        if order not in VALID_ORDERS:
            order = "totalrank"
        count = data.get("count", 12)
        if type(count) is not int or not 1 <= count <= 30:
            count = 12
        payload, raw_text, is_error, auth_needed = mcp_call(
            "bili_search", {"keyword": keyword, "num": count, "order": order}, req_id(data, "search"),
        )
        if is_error:
            return {"error": {"code": "search_failed", "message": raw_text[:200] or "検索に失敗しました"}}
        videos = payload.get("videos", []) if isinstance(payload, dict) and isinstance(payload.get("videos"), list) else []
        return {"kind": "search", "keyword": keyword, "order": order, "status": "account_required" if auth_needed else "received", "videos": videos}

    def act_feed(data):
        kind = data.get("kind", "hot")
        rid = req_id(data, f"feed-{kind}")
        if kind == "hot":
            payload, raw_text, is_error, auth_needed = mcp_call("bili_hot_videos", {"pn": 1, "ps": 20}, rid)
            videos = payload.get("videos", []) if isinstance(payload, dict) else []
            return {"kind": "hot", "status": "account_required" if auth_needed else "received", "videos": videos}
        if kind == "rank":
            cat = str(data.get("category", "all") or "all").lower()
            if cat not in VALID_RANK_CATS:
                cat = "all"
            payload, raw_text, is_error, auth_needed = mcp_call("bili_rank", {"category": cat, "day": 3}, rid)
            videos = payload.get("videos", []) if isinstance(payload, dict) else []
            return {"kind": "rank", "category": cat, "status": "account_required" if auth_needed else "received", "videos": videos}
        if kind == "buzz":
            payload, raw_text, is_error, auth_needed = mcp_call("bili_hot_buzzwords", {"page_num": 1, "page_size": 20}, rid)
            return {"kind": "buzz", "status": "account_required" if auth_needed else "received", "data": payload}
        if kind == "favorites":
            payload, raw_text, is_error, auth_needed = mcp_call("bili_favorite_lists", {"uid": 0}, rid)
            return {"kind": "favorites", "status": "account_required" if auth_needed else "received", "data": payload}
        if kind == "messages":
            payload, raw_text, is_error, auth_needed = mcp_call("bili_unread_messages", {}, rid)
            return {"kind": "messages", "status": "account_required" if auth_needed else "received", "data": payload}
        raise InvalidRequest("不明なフィード種別です")

    def act_user(data):
        uid = data.get("uid")
        if type(uid) is not int or uid < 1 or uid > 2**53 - 1:
            raise InvalidRequest("有効な UID が必要です")
        keyword = str(data.get("keyword", "") or "").strip()[:80]
        rid = req_id(data, "user")
        info, _r1, _e1, auth1 = mcp_call("bili_user_info", {"uid": uid}, rid + "-info")
        vids, _r2, _e2, auth2 = mcp_call("bili_user_videos", {"uid": uid, "pn": 1, "ps": 20, "order": "pubdate", "keyword": keyword}, rid + "-vids")
        return {
            "kind": "user",
            "uid": uid,
            "status": "account_required" if (auth1 or auth2) else "received",
            "info": info if isinstance(info, dict) else {},
            "videos": vids.get("videos", []) if isinstance(vids, dict) and isinstance(vids.get("videos"), list) else [],
        }

    def act_account(data):
        payload, raw_text, is_error, auth_needed = mcp_call("bili_check_credential", {}, req_id(data, "account"))
        return {
            "serverId": server,
            "loggedIn": bool(isinstance(payload, dict) and payload.get("logged_in") is True),
            "uid": payload.get("uid") if isinstance(payload, dict) else None,
            "username": payload.get("username", "") if isinstance(payload, dict) else "",
            "message": payload.get("message", raw_text[:200]) if isinstance(payload, dict) else raw_text[:200],
            "status": "account_required" if auth_needed else "received",
        }

    def act_login(data):
        payload, raw_text, is_error, _auth = mcp_call("bili_login", {}, req_id(data, "login"))
        if not isinstance(payload, dict):
            return {"status": "error", "message": raw_text[:200]}
        out = {
            "status": payload.get("status", "unknown"),
            "message": payload.get("message", ""),
        }
        img = payload.get("qrcode_image")
        if isinstance(img, str) and img.startswith("data:image/png;base64,") and len(img) <= 200000:
            out["qrcodeImage"] = img
        return out

    def act_login_check(data):
        payload, raw_text, is_error, _auth = mcp_call("bili_login_check", {}, req_id(data, "login-check"))
        if not isinstance(payload, dict):
            return {"status": "unknown", "message": raw_text[:200]}
        return {"status": payload.get("status", "unknown"), "message": payload.get("message", "")}

    def act_prepare(data):
        operation = data.get("operation")
        if operation not in WRITE_TOOLS:
            raise InvalidRequest("対応していない投稿操作です")
        if operation == "comment":
            args = {"bvid": valid_bvid(data.get("bvid")), "text": clean_text(data.get("text"), 800)}
            rpid = data.get("rpid", 0)
            root = data.get("root", 0)
            if type(rpid) is int and rpid > 0:
                args["rpid"] = rpid
                if type(root) is int and root > 0:
                    args["root"] = root
        else:
            args = {"text": clean_text(data.get("text"), 1300)}
        return {
            "serverId": server,
            "pluginId": "kei.bilibili",
            "toolName": WRITE_TOOLS[operation],
            "arguments": args,
            "requestId": req_id(data, f"write-{operation}"),
        }

    def act_interact(data):
        draft = act_prepare(data)
        confirmation = data.get("confirmation")
        if not isinstance(confirmation, str) or not confirmation:
            return {"error": {"code": "confirmation_required", "message": "操作の確認が必要です"}}
        payload, raw_text, is_error, auth_needed = mcp_call(
            draft["toolName"], draft["arguments"], draft["requestId"],
            confirmation=confirmation, require_confirmation=True,
        )
        return {
            "status": "account_required" if auth_needed else ("failed" if is_error else "received"),
            "result": payload,
            "message": payload.get("message") or payload.get("error") if isinstance(payload, dict) else raw_text[:200],
        }

    def guarded(handler):
        def call(data):
            try:
                return handler(data if isinstance(data, dict) else {})
            except InvalidRequest as error:
                return {"error": {"code": "invalid_bilibili_request", "message": str(error)}}
            except MCPCallError as error:
                details = error.details or {}
                if error.code == "mcp_server_not_found":
                    return {
                        "error": {
                            "code": error.code,
                            "details": details,
                            "message": f"MCP サーバー「{server}」が見つかりません。mcp-servers.json の設定を反映するため Kei を再起動するか、設定のサーバー ID を確認してください。",
                        }
                    }
                if error.code == "mcp_scope_denied":
                    return {
                        "error": {
                            "code": error.code,
                            "details": details,
                            "message": f"kei.bilibili に MCP サーバー「{server}」のツール実行権限がありません（mcp-servers.json の pluginAccess を確認してください）。",
                        }
                    }
                if details.get("mayHaveRun"):
                    return {
                        "status": "outcome_unknown",
                        "error": {
                            "code": error.code,
                            "details": details,
                            "message": "結果を確認できません。再送する前に Bilibili 側を確認してください。",
                        },
                    }
                return {"error": {"code": error.code, "message": str(error), "details": details}}
        return call

    for name, handler in {
        "state": act_state,
        "inspect": act_inspect,
        "detail.extra": act_detail_extra,
        "search": act_search,
        "feed": act_feed,
        "user": act_user,
        "account": act_account,
        "login": act_login,
        "login.check": act_login_check,
        "settings": act_settings,
        "remark.ask": act_remark_ask,
        "clear": act_clear,
        "prepare": act_prepare,
        "interact": act_interact,
    }.items():
        context.register(name, guarded(handler))
