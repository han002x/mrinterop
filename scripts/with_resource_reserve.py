#!/usr/bin/env python3
"""Run a command while preserving free Linux memory and filesystem space."""

import argparse
import math
from pathlib import Path
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time

GIB = 1024**3


def available_memory():
    fields = dict(line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())
    available = int(fields["MemAvailable"].split()[0]) * 1024
    limit_file = Path("/sys/fs/cgroup/memory.max")
    used_file = limit_file.with_name("memory.current")
    if limit_file.exists() and used_file.exists():
        limit = limit_file.read_text().strip()
        if limit != "max":
            available = min(available, int(limit) - int(used_file.read_text()))
    return available


def free_resources(paths):
    return {"memory": available_memory(), **{
        f"disk {path}": shutil.disk_usage(path).free for path in paths
    }}


def storage_paths(specified):
    paths = [Path.cwd(), Path(tempfile.gettempdir()), *specified]
    if "microsoft" in Path("/proc/sys/kernel/osrelease").read_text().lower():
        # A WSL virtual disk can report free space that its host cannot supply.
        paths.extend(path for path in Path("/mnt").iterdir()
                     if len(path.name) == 1 and path.name.isalpha() and path.is_mount())
    return list(dict.fromkeys(paths))


def stop_child(child):
    if child.poll() is None:
        try:
            os.killpg(child.pid, signal.SIGTERM)
        except ProcessLookupError:
            child.wait()
            return
        try:
            child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reserve-gib", type=float, default=1.0)
    parser.add_argument("--headroom-mib", type=float, default=1024.0)
    parser.add_argument("--storage", type=Path, action="append", default=[])
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("supply a command after --")
    if not math.isfinite(args.reserve_gib) or args.reserve_gib < 1:
        parser.error("reserve must be at least 1 GiB")
    if not math.isfinite(args.headroom_mib) or args.headroom_mib < 0:
        parser.error("headroom must be nonnegative")
    threshold = args.reserve_gib * GIB + args.headroom_mib * 1024**2
    paths = storage_paths(args.storage)

    def violation():
        values = free_resources(paths)
        low = {name: round(value / GIB, 3) for name, value in values.items() if value < threshold}
        return f"Resource reserve reached: {low}; threshold {threshold / GIB:g} GiB" if low else None

    failure = violation()
    if failure:
        print(failure, file=sys.stderr, flush=True)
        return 75
    child = subprocess.Popen(command, start_new_session=True)

    def interrupted(signum, _frame):
        raise SystemExit(128 + signum)

    previous_handlers = {sig: signal.signal(sig, interrupted) for sig in (signal.SIGTERM, signal.SIGHUP)}
    try:
        while child.poll() is None:
            failure = violation()
            if failure:
                print(failure + "; stopping this command's process group", file=sys.stderr, flush=True)
                stop_child(child)
                return 75
            time.sleep(0.25)
    except KeyboardInterrupt:
        stop_child(child)
        return 130
    except BaseException:
        stop_child(child)
        raise
    finally:
        for sig, handler in previous_handlers.items():
            signal.signal(sig, handler)
    return child.returncode if child.returncode >= 0 else 128 - child.returncode


if __name__ == "__main__":
    raise SystemExit(main())
