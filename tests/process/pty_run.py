"""Runs a command with a real pseudo-terminal, as a person's shell does, and prints what came out as one JSON object.

usage: pty_run.py '<json>'  with {"argv": [...], "env": {...}, "cwd": "...", "tty": ["stdin", "stdout", "stderr"],
                                  "answers": [["text to wait for", "keys to send"]], "timeout": 30}
A stream not named in "tty" is a pipe (stdin: closed). The streams that are terminals are returned as "terminal".
"""
import fcntl
import json
import os
import select
import struct
import subprocess
import sys
import termios
import time

spec = json.loads(sys.argv[1])
master, slave = os.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", *spec.get("size", [40, 120]), 0, 0))
tty = spec["tty"]
child = subprocess.Popen(
    spec["argv"], env=spec["env"], cwd=spec["cwd"], start_new_session=True,
    stdin=slave if "stdin" in tty else subprocess.DEVNULL,
    stdout=slave if "stdout" in tty else subprocess.PIPE,
    stderr=slave if "stderr" in tty else subprocess.PIPE,
)
os.close(slave)
seen = {"terminal": b"", "stdout": b"", "stderr": b""}
streams = {master: "terminal"}
if child.stdout:
    streams[child.stdout.fileno()] = "stdout"
if child.stderr:
    streams[child.stderr.fileno()] = "stderr"
answers = list(spec.get("answers", []))
deadline = time.monotonic() + spec.get("timeout", 30)
timed_out = False
while streams:
    if time.monotonic() > deadline:
        timed_out = True
        child.kill()
        break
    ready, _, _ = select.select(list(streams), [], [], 0.1)
    for descriptor in ready:
        try:
            data = os.read(descriptor, 65536)
        except OSError:  # Linux: the terminal's last writer is gone
            data = b""
        if data:
            seen[streams[descriptor]] += data
        else:
            del streams[descriptor]
    if answers and answers[0][0].encode() in seen["terminal"]:
        os.write(master, answers.pop(0)[1].encode())
    if child.poll() is not None and not ready:  # macOS keeps the terminal readable after the child has gone
        break
code = child.wait()
print(json.dumps({"code": code, "timedOut": timed_out, **{name: text.decode("utf-8", "replace") for name, text in seen.items()}}))
