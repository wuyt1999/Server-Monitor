"""Read Linux counters. The SSH launcher concatenates nvidia.py before this file."""
import json
import os
import time
from functools import lru_cache


def read_stat(raw):
    # The process name in parentheses may itself contain spaces and ')'.
    fields = raw.rsplit(b")", 1)[1].split()
    return int(fields[19]), int(fields[11]) + int(fields[12])


def host_ticks():
    with open("/proc/stat", "rb") as src:
        values = list(map(int, src.readline().split()[1:9]))
    return sum(values), values[3] + values[4]


def host_usage(old, new):
    total = new[0] - old[0]
    if total <= 0:
        return None
    return round(100 * max(0, min(1, 1 - (new[1] - old[1]) / total)), 2)


def ram():
    with open("/proc/meminfo", "rb") as src:
        fields = {line.split()[0]: int(line.split()[1]) * 1024 for line in src
                  if line.startswith((b"MemTotal:", b"MemAvailable:"))}
    total = fields.get(b"MemTotal:")
    available = fields.get(b"MemAvailable:")
    return dict(total_bytes=total, used_bytes=total - available
                if total and available is not None else None)


def scan_cpu():
    start = time.monotonic()
    totals = {}
    denied = 0
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            with open("/proc/%s/stat" % pid, "rb") as src:
                totals[int(pid)] = read_stat(src.read())
        except PermissionError:
            denied += 1
        except (OSError, ValueError, IndexError):
            continue  # e.g. a process exited while being read
    return (start + time.monotonic()) / 2, totals, denied


def owner(pid, start):
    try:
        with open("/proc/%d/status" % pid, "rb") as src:
            uid = next(int(line.split()[2]) for line in src if line.startswith(b"Uid:"))
        with open("/proc/%d/stat" % pid, "rb") as src:
            if read_stat(src.read())[0] == start:
                return uid
    except (OSError, StopIteration):
        pass
    return None


@lru_cache(maxsize=4096)
def username(uid):
    import pwd
    if uid is None:
        return "<unknown>"
    try:
        return pwd.getpwuid(uid).pw_name
    except KeyError:
        return str(uid)


def aggregate(previous, current, cards, hz, cores, resolve=owner):
    elapsed = current[0] - previous[0]
    users = {}
    owners = {}

    def user(pid):
        # A PID may appear in /proc and on multiple GPUs in the same frame.
        if pid in owners:
            return owners[pid]
        stat = current[1].get(pid)
        uid = resolve(pid, stat[0]) if stat else None
        if uid not in users:
            users[uid] = dict(uid=uid, name=username(uid), cpu_ticks=0, process_count=0,
                              vram_bytes=0, missing_vram=0, gpus={})
        row = users[uid]
        row["process_count"] += 1
        owners[pid] = row
        return row

    for pid, (start, ticks) in current[1].items():
        row = user(pid)
        old = previous[1].get(pid)
        if old and old[0] == start and ticks > old[1]:
            row["cpu_ticks"] += ticks - old[1]
    for card in cards:
        for proc in card["processes"]:
            row = user(proc["pid"])
            proc["uid"] = row["uid"]
            device = row["gpus"].setdefault(str(card["index"]),
                dict(vram_bytes=0, missing_vram=0, sm_samples_pct=[]))
            for target in (row, device):
                if proc["vram_bytes"] is None:
                    target["missing_vram"] += 1
                else:
                    target["vram_bytes"] += proc["vram_bytes"]
            if proc["sm_pct"] is not None:
                device["sm_samples_pct"].append(proc["sm_pct"])
    for row in users.values():
        usage = row.pop("cpu_ticks") / hz / elapsed
        row.update(cpu_cores=round(usage, 5), host_pct=round(usage * 100 / cores, 5))
    return sorted(users.values(), key=lambda x: -x["cpu_cores"])


def regular_uid_min():
    try:
        with open("/etc/login.defs", "rb") as src:
            for line in src:
                fields = line.split()
                if len(fields) >= 2 and fields[0] == b"UID_MIN" and fields[1].isdigit():
                    return int(fields[1])
    except OSError:
        pass
    return 1000


def run(interval, count, verify=None):
    import resource
    hz, cores = os.sysconf("SC_CLK_TCK"), os.cpu_count()
    uid_min = regular_uid_min()
    gpu_error = None
    try:
        gpu = Nvidia()
    except (AttributeError, OSError, RuntimeError) as exc:
        gpu, gpu_error = None, str(exc)
    if verify:
        verify.start(interval * count)
    previous = scan_cpu()
    ticks = host_ticks()
    deadline = time.monotonic()
    cpu = time.process_time()
    try:
        import itertools
        for seq in (range(1, count + 1) if count else itertools.count(1)):
            deadline += interval
            time.sleep(max(0, deadline - time.monotonic()))
            started = time.monotonic()
            cards = gpu.read() if gpu else []
            current = scan_cpu()
            next_ticks = host_ticks()
            rows = aggregate(previous, current, cards, hz, cores)
            frame = dict(seq=seq, time_ms=time.time_ns() // 1000000,
                         cpu_pct=host_usage(ticks, next_ticks), ram=ram(),
                         elapsed_s=round(current[0] - previous[0], 6),
                         logical_cpus=cores, pids=len(current[1]), denied=current[2],
                         gpu_error=gpu_error, cards=cards, users=rows, uid_min=uid_min)
            previous = current
            ticks = next_ticks
            now_cpu = time.process_time()
            frame["cost"] = dict(cpu_ms=round((now_cpu - cpu) * 1000, 3),
                scan_ms=round((time.monotonic() - started) * 1000, 3),
                peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
            cpu = now_cpu
            if verify:
                frame["reference"] = verify.compare(frame, seq == count)
            print(json.dumps(frame, separators=(",", ":"), allow_nan=False), flush=True)
            deadline = max(deadline, started)
    finally:
        if gpu:
            gpu.close()
