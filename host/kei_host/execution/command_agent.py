"""Any other command-line agent: one process per task, request on stdin or as {prompt}."""
import asyncio
import contextlib
import os
import signal
import subprocess

from . import agents
from .owned_process import OwnedJob, executor_environment
from .rpc import ExecutorError, visible_final

MAX_OUTPUT = 2 * 1024 * 1024


def arguments(agent, prompt, workspace):
    values = {"{prompt}": prompt, "{workspace}": workspace, "{model}": agent["model"],
              "{permission}": agent["permission"]["mode"]}
    out = []
    for item in agent["args"]:
        # One pass over the template: text inside the prompt is never expanded again.
        parts, rest = [], item
        while rest:
            hits = [(rest.index(key), key) for key in values if key in rest]
            if not hits:
                parts.append(rest)
                break
            at, key = min(hits)
            parts += [rest[:at], values[key]]
            rest = rest[at + len(key):]
        out.append("".join(parts))
    return out


async def execute(agent, executable, context, prompt):
    via_stdin = agent["promptVia"] == "stdin"
    try:
        argv = agents.launch(executable, arguments(agent, prompt, context.request["workspace"]))
    except ValueError as error:
        raise ExecutorError("unsafe_agent_argument") from error
    process = await asyncio.create_subprocess_exec(
        *argv, cwd=context.request["workspace"], env=executor_environment(agent["credentialRefs"]),
        stdin=asyncio.subprocess.PIPE if via_stdin else asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), start_new_session=os.name != "nt")
    job = None
    try:
        job = OwnedJob(process.pid)
        context.progress({"stage": "cli_ready"})
        if via_stdin:
            with contextlib.suppress(BrokenPipeError, ConnectionResetError):
                process.stdin.write(prompt.encode("utf-8"))
                await process.stdin.drain()
            process.stdin.close()
        output = bytearray()
        while part := await process.stdout.read(65536):
            output += part
            if len(output) > MAX_OUTPUT:
                raise ExecutorError("agent_output_too_large")
        if await process.wait():
            raise ExecutorError("adapter_exited")
        text = output.decode("utf-8", "replace")
        return visible_final(text[-12000:] if len(text) > 12000 else text)
    finally:
        if job:
            job.close()
        if os.name != "nt":
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
        if process.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
            await process.wait()
