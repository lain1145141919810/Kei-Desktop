import json
import math
import os
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

from kei_sdk import Context

TAGS = ("集中", "調査", "確認")
DURATIONS = (1, 25, 45)
BREAK_SECONDS = 300


def empty_state():
    return {
        "revision": 0,
        "nextTask": 1,
        "tasks": [],
        "sprint": {"phase": "idle"},
        "days": {},
        "lastCompletion": None,
    }


def day_at(timestamp):
    return datetime.fromtimestamp(timestamp).date().isoformat()


def day_entry(state, day):
    return state["days"].setdefault(day, {"focusSeconds": 0.0, "completed": 0})


def credit_interval(state, start, end):
    current = start
    while current < end:
        local = datetime.fromtimestamp(current)
        midnight = (local.replace(hour=0, minute=0, second=0, microsecond=0)
                    + timedelta(days=1)).timestamp()
        boundary = min(end, midnight)
        day_entry(state, local.date().isoformat())["focusSeconds"] += boundary - current
        current = boundary


def running(phase, seconds, now):
    return {
        "phase": phase,
        "paused": False,
        "durationSeconds": seconds,
        "remainingSeconds": seconds,
        "startedAt": now,
        "endsAt": now + seconds,
        "focusedSeconds": 0.0,
    }


def initialize(ctx: Context):
    path = Path(ctx.data_dir) / "workboard.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = threading.RLock()

    def load():
        try:
            with path.open("r", encoding="utf-8") as stream:
                return json.load(stream)
        except FileNotFoundError:
            return empty_state()

    state = load()

    def save():
        temp = path.with_suffix(".tmp")
        with temp.open("w", encoding="utf-8", newline="\n") as stream:
            json.dump(state, stream, ensure_ascii=False, allow_nan=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)

    def commit(reason):
        nonlocal state
        state["revision"] += 1
        try:
            save()
        except OSError:
            state = load()
            raise
        sprint = state["sprint"]
        ctx.emit("workboard.changed", {
            "revision": state["revision"],
            "phase": sprint["phase"],
            "paused": sprint.get("paused", False),
            "reason": reason,
        })

    def close_focus(sprint, now):
        if sprint["phase"] != "working" or sprint["paused"]:
            return
        start = sprint["startedAt"]
        end = min(sprint["endsAt"], now)
        if start < end:
            credit_interval(state, start, end)
            sprint["focusedSeconds"] += end - start

    def finish(now, next_phase):
        sprint = state["sprint"]
        if sprint["phase"] == "working":
            close_focus(sprint, now)
            day_entry(state, day_at(now))["completed"] += 1
            state["lastCompletion"] = {
                "id": state["revision"] + 1,
                "seconds": math.floor(sprint["focusedSeconds"]),
                "at": now,
                "announced": False,
            }
        state["sprint"] = (running("break", BREAK_SECONDS, now)
                           if next_phase == "break" else {"phase": "idle"})

    def settle(now):
        sprint = state["sprint"]
        ends = sprint.get("endsAt")
        if ends is not None and now >= ends:
            finish(ends, "idle")
            commit("expired")

    def view(now):
        sprint = state["sprint"]
        phase = sprint["phase"]
        paused = sprint.get("paused", False)
        ends = sprint.get("endsAt")
        remaining = (max(0, ends - now) if ends is not None
                     else sprint.get("remainingSeconds", 0))
        today = day_at(now)
        totals = state["days"].get(today, {})
        focus = totals.get("focusSeconds", 0.0)
        if phase == "working" and not paused:
            local = datetime.fromtimestamp(now)
            midnight = local.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
            focus += max(0, min(ends, now) - max(midnight, sprint["startedAt"]))
        return {
            "revision": state["revision"],
            "tasks": [dict(task) for task in state["tasks"]],
            "sprint": {
                "phase": phase, "paused": paused,
                "durationSeconds": sprint.get("durationSeconds", 0),
                "remainingSeconds": math.ceil(remaining),
            },
            "today": {"date": today, "focusSeconds": math.floor(focus),
                      "completed": totals.get("completed", 0)},
        }

    def status(_arguments):
        with lock:
            now = time.time()
            settle(now)
            return view(now)

    def add_task(arguments):
        raw_title, tag = arguments.get("title"), arguments.get("tag")
        if not isinstance(raw_title, str) or tag not in TAGS:
            raise ValueError("タスク名とタグを選んでください。")
        title = " ".join(raw_title.split())
        if not 1 <= len(title) <= 100:
            raise ValueError("タスク名は1文字から100文字です。")
        with lock:
            now = time.time()
            settle(now)
            if len(state["tasks"]) >= 200:
                raise ValueError("タスクは200件まで登録できます。")
            task = {"id": f't{state["nextTask"]}', "title": title, "tag": tag, "done": False}
            state["nextTask"] += 1
            state["tasks"].append(task)
            commit("task.add")
            return view(now)

    def change_task(arguments, remove=False):
        with lock:
            now = time.time()
            settle(now)
            task = next((task for task in state["tasks"] if task["id"] == arguments.get("id")), None)
            if task is None:
                return view(now)
            if remove:
                state["tasks"].remove(task)
            else:
                requested = arguments.get("done")
                if type(requested) is not bool:
                    raise ValueError("完了状態を指定してください。")
                if task["done"] == requested:
                    return view(now)
                task["done"] = requested
            commit("task.delete" if remove else "task.toggle")
            return view(now)

    def toggle_task(arguments):
        return change_task(arguments)

    def delete_task(arguments):
        return change_task(arguments, remove=True)

    def start(arguments):
        minutes = arguments.get("minutes", 25)
        if type(minutes) is not int or minutes not in DURATIONS:
            raise ValueError("1分、25分、45分から選んでください。")
        with lock:
            now = time.time()
            settle(now)
            if state["sprint"]["phase"] != "idle":
                return view(now)
            state["sprint"] = running("working", minutes * 60, now)
            commit("start")
            return view(now)

    def pause(_arguments):
        with lock:
            now = time.time()
            settle(now)
            sprint = state["sprint"]
            if sprint["phase"] == "idle" or sprint["paused"]:
                return view(now)
            close_focus(sprint, now)
            sprint.update(paused=True, remainingSeconds=max(0, sprint["endsAt"] - now),
                          startedAt=None, endsAt=None)
            commit("pause")
            return view(now)

    def resume(_arguments):
        with lock:
            now = time.time()
            sprint = state["sprint"]
            if not sprint.get("paused"):
                return view(now)
            sprint.update(paused=False, startedAt=now, endsAt=now + sprint["remainingSeconds"])
            commit("resume")
            return view(now)

    def begin_break(_arguments):
        with lock:
            now = time.time()
            settle(now)
            if state["sprint"]["phase"] == "break":
                return view(now)
            finish(now, "break")
            commit("break")
            return view(now)

    def complete(_arguments):
        with lock:
            now = time.time()
            settle(now)
            if state["sprint"]["phase"] == "idle":
                return view(now)
            finish(now, "idle")
            commit("complete")
            return view(now)

    def take_notice(_arguments):
        with lock:
            now = time.time()
            settle(now)
            completion = state["lastCompletion"]
            if completion is None or completion["announced"] or now - completion["at"] > 120:
                return None
            completion["announced"] = True
            try:
                save()
            except OSError:
                completion["announced"] = False
                raise
            return {"id": completion["id"], "seconds": completion["seconds"]}

    ctx.register("status", status)
    ctx.register("task.add", add_task)
    ctx.register("task.toggle", toggle_task)
    ctx.register("task.delete", delete_task)
    ctx.register("sprint.start", start)
    ctx.register("sprint.pause", pause)
    ctx.register("sprint.resume", resume)
    ctx.register("sprint.break", begin_break)
    ctx.register("sprint.complete", complete)
    ctx.register("notice.take", take_notice)
