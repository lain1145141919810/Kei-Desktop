"""Private daily-install compatibility for the classic focus to-do list."""
import time
from uuid import uuid4

def validated(raw):
    if not isinstance(raw, dict) or not isinstance(raw.get("tasks"), list):
        raise ValueError("Invalid task list")
    seen = set()
    out = []
    for row in raw["tasks"]:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not isinstance(row.get("text"), str):
            raise ValueError("Invalid task entry")
        if row["id"] in seen or not row["text"].strip():
            raise ValueError("Duplicate or blank task")
        seen.add(row["id"])
        out.append({k: row[k] for k in ("id", "text", "created", "done", "delegated", "blocks")})
    focus = raw.get("focusId")
    if focus is not None and not any(row["id"] == focus and not row["done"] for row in out):
        raise ValueError("Invalid focused task")
    return {"tasks": out, "focusId": focus}

def state(timer):
    return timer.state.setdefault("legacyTasks", {"tasks": [], "focusId": None})

def credit(timer):
    current = state(timer)
    for row in current["tasks"]:
        if row["id"] == current["focusId"] and not row["done"]:
            row["blocks"] += 1
            break

def change(timer, args):
    current = state(timer)
    rows = current["tasks"]
    action = args.get("operation")
    if action == "add":
        text = " ".join(str(args.get("text", "")).split()).strip()
        if not text or len(text)>200 or sum(not r["done"] for r in rows)>=50:
            raise ValueError("Invalid task text or limit")
        row = dict(id="t"+uuid4().hex, text=text, created=int(time.time()*1000), done=False, delegated=False, blocks=0)
        rows.append(row)
        if current["focusId"] is None:
            current["focusId"] = row["id"]
        return
    if action == "clear-done":
        current["tasks"] = [r for r in rows if not r["done"]]
        return
    row = next((r for r in rows if r["id"]==args.get("id")), None)
    if row is None:
        raise ValueError("Unknown task")
    if action == "toggle":
        row["done"] = not row["done"]
        if row["done"] and row["id"]==current["focusId"]:
            current["focusId"] = next((r["id"] for r in rows if not r["done"]), None)
    elif action == "focus" and not row["done"]:
        current["focusId"] = None if current["focusId"]==row["id"] else row["id"]
    elif action == "remove":
        rows.remove(row)
        if row["id"] == current["focusId"]:
            current["focusId"] = None
    else:
        raise ValueError("Unsupported task operation")
