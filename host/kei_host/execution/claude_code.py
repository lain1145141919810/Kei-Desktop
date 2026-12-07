"""Claude Code driver: one headless stream-json session per task.

Permission prompts arrive as `can_use_tool` control requests. They are answered only by the
user (approval "ask") or refused (approval "never"); Kei never approves one on its own.
"""
import asyncio
import contextlib
import json
import os
import signal
import subprocess

from . import agents
from .owned_process import OwnedJob, executor_environment
from .rpc import ExecutorError, rules, visible_final

READ_TOOLS = ("Read", "Glob", "Grep")
WEB_TOOLS = ("WebFetch", "WebSearch")
# Deny rules win over anything the user's own Claude settings already allow.
WRITE_TOOLS = ("Bash", "PowerShell", "Edit", "Write", "NotebookEdit")


def arguments(agent, resume=None):
    permission = agent["permission"]
    args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--permission-prompt-tool", "stdio", "--strict-mcp-config"]
    allowed, denied = [], []
    mode = permission["mode"]
    if mode == "read-only":
        # dontAsk denies whatever is not listed, so nothing can write or run.
        args += ["--permission-mode", "dontAsk"]
        allowed += READ_TOOLS
        denied += WRITE_TOOLS
    elif mode == "workspace-write" or permission["approval"] == "ask":
        args += ["--permission-mode", "acceptEdits"]
    else:
        args += ["--permission-mode", "bypassPermissions"]
    if permission["network"]:
        allowed += WEB_TOOLS
    else:
        denied += WEB_TOOLS
    if denied:
        args += ["--disallowedTools", ",".join(denied)]
    if allowed:
        args += ["--allowedTools", ",".join(allowed)]
    if agent["model"]:
        args += ["--model", agent["model"]]
    if resume:
        args += ["--resume", resume]
    return args + agent["args"]


def describe_tool(request):
    tool = str(request.get("tool_name") or request.get("display_name") or "tool")[:60]
    value = request.get("input") if isinstance(request.get("input"), dict) else {}
    detail = next((str(value[key]) for key in ("command", "file_path", "notebook_path", "url", "query", "pattern", "description")
                   if isinstance(value.get(key), str) and value[key].strip()), "")
    if not detail and value:
        detail = json.dumps(value, ensure_ascii=False)
    return tool, detail[:1200]


async def execute(agent, executable, context, prompt, resume, capture_native):
    env = executor_environment(agent["credentialRefs"])
    # A task is a new client, not a nested tool call of whatever launched Kei.
    for name in list(env):
        if name == "CLAUDECODE" or name.startswith("CLAUDE_CODE_"):
            env.pop(name)
    try:
        argv = agents.launch(executable, arguments(agent, resume))
    except ValueError as error:
        raise ExecutorError("unsafe_agent_argument") from error
    process = await asyncio.create_subprocess_exec(
        *argv, cwd=context.request["workspace"], env=env, stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, limit=8 * 1024 * 1024,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), start_new_session=os.name != "nt")
    job = None

    async def send(message):
        process.stdin.write((json.dumps(message, ensure_ascii=True) + "\n").encode("ascii"))
        await process.stdin.drain()

    try:
        job = OwnedJob(process.pid)
        await send({"type": "user", "message": {"role": "user", "content": [
            {"type": "text", "text": rules(agent["permission"]) + "\n\nUser request:\n" + prompt}]}})
        context.progress({"stage": "cli_ready"})
        while line := await process.stdout.readline():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            kind = event.get("type") if isinstance(event, dict) else None
            if kind == "system" and event.get("subtype") == "init" and isinstance(event.get("session_id"), str):
                capture_native(event["session_id"])
            elif kind == "assistant":
                for block in (event.get("message") or {}).get("content") or []:
                    if isinstance(block, dict) and block.get("type") == "tool_use":
                        context.progress({"stage": "tool", "message": str(block.get("name", ""))[:80]})
            elif kind == "control_request":
                request = event.get("request") or {}
                if request.get("subtype") == "can_use_tool":
                    allow = False
                    if agent["permission"]["approval"] == "ask":
                        tool, detail = describe_tool(request)
                        allow = await context.approve(str(event.get("request_id")), f"{agent['name']} が {tool} の許可を求めています：\n{detail}")
                    answer = ({"behavior": "allow", "updatedInput": request.get("input") or {}} if allow
                              else {"behavior": "deny", "message": "The user did not allow this action."})
                    response = {"subtype": "success", "request_id": event.get("request_id"), "response": answer}
                else:
                    response = {"subtype": "error", "request_id": event.get("request_id"), "error": "Unsupported request"}
                await send({"type": "control_response", "response": response})
            elif kind == "result":
                if event.get("is_error") or event.get("subtype") != "success":
                    raise ExecutorError("claude_" + {"error_max_turns": "max_turns"}.get(event.get("subtype"), "turn_not_completed"))
                return visible_final(event.get("result"))
        raise ExecutorError("worker_disconnected")
    except (BrokenPipeError, ConnectionResetError) as error:
        raise ExecutorError("worker_disconnected") from error
    finally:
        with contextlib.suppress(Exception):
            process.stdin.close()
        if process.returncode is None:
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(process.wait(), 2)
        if job:
            job.close()
        if os.name != "nt":
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
        if process.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
            await process.wait()
