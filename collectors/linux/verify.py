"""Optional validation tools, never run during benchmarking."""
import subprocess
from collections import defaultdict


def command(args):
    # Avoid top's user settings and any localized number formats.
    env = dict(os.environ, LC_ALL="C", HOME="/nonexistent", XDG_CONFIG_HOME="/nonexistent")
    return subprocess.Popen(args, stdout=subprocess.PIPE, env=env,
                            text=True, encoding="utf-8", errors="replace")


def output(proc, limit=10):
    try:
        data, _ = proc.communicate(timeout=limit)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        raise
    if proc.returncode:
        raise RuntimeError("%s failed" % proc.args[0])
    return data


def parse_pmon(data):
    fields = None
    result = {}
    for line in data.splitlines():
        parts = line.split()
        if not parts:
            continue
        if parts[0] == "#":
            if parts[1:2] == ["gpu"]:
                fields = parts[1:]
            continue
        if not fields:
            raise ValueError("missing pmon header")
        row = dict(zip(fields, parts))
        if row["pid"] == "-":
            continue
        sm = None if row["sm"] == "-" else int(row["sm"])
        fb = None if row["fb"] == "-" else int(row["fb"])
        result[int(row["gpu"]), int(row["pid"])] = (fb, sm)
    if not fields:
        raise ValueError("empty pmon output")
    return result


def top_users(text, uids):
    frames = text.split("top - ")[1:]
    if len(frames) != 2:
        raise ValueError("expected two top snapshots")
    cores = defaultdict(float)
    header = None
    for line in frames[-1].splitlines():
        parts = line.split()
        if not parts:
            continue
        if parts[0] == "PID":
            header = parts
        elif header and parts[0].isdigit():
            row = dict(zip(header, parts))
            pct = float(row["%CPU"])
            if pct > 0:
                cores[uids.get(int(row["PID"]))] += pct / 100
    if not header or "%CPU" not in header:
        raise ValueError("unsupported top output")
    return cores


class Reference:
    def start(self, duration):
        import threading
        self.duration = duration
        self.seconds = defaultdict(float)
        self.elapsed = 0
        self.top = command(["top", "-b", "-w", "160", "-n", "2", "-d", str(duration)])
        # Drain the first frame immediately or top will block on its stdout pipe.
        self.top_data = []
        self.reader = threading.Thread(target=lambda: self.top_data.append(
            output(self.top, duration + 15)), daemon=True)
        self.reader.start()

    def compare(self, frame, last):
        # Separate tools with independent reads. Do not export process command lines.
        pmon = command(["nvidia-smi", "pmon", "-s", "um", "-c", "1"])
        ps = output(command(["ps", "-e", "-o", "pid=,euid="]))
        uids = dict(tuple(map(int, line.split())) for line in ps.splitlines())
        ref = parse_pmon(output(pmon))
        actual = {(c["index"], p["pid"]): p for c in frame["cards"] for p in c["processes"]}
        shared = ref.keys() & actual.keys()
        sm_diff, mem_diff = [], []
        ref_mib, ours_mib = defaultdict(int), {}
        for (index, pid), (fb, sm) in ref.items():
            if fb is not None:
                ref_mib[uids.get(pid), index] += fb
        for user in frame["users"]:
            self.seconds[user["uid"]] += user["cpu_cores"] * frame["elapsed_s"]
            for idx, gpu in user["gpus"].items():
                ours_mib[user["uid"], int(idx)] = gpu["vram_bytes"] / 1048576
        self.elapsed += frame["elapsed_s"]
        for key in shared:
            proc = actual[key]
            fb, sm = ref[key]
            if fb is not None and proc["vram_bytes"] is not None:
                mem_diff.append(abs(proc["vram_bytes"] // 1048576 - fb))
            if sm is not None and proc["sm_pct"] is not None:
                sm_diff.append(abs(proc["sm_pct"] - sm))
        result = dict(shared=len(shared), only_reference=len(ref.keys() - actual.keys()),
            only_collector=len(actual.keys() - ref.keys()),
            uid_errors=sum(uids.get(pid) is None or uids.get(pid) != actual[i,pid]["uid"]
                           for i,pid in shared),
            fb_checked=len(mem_diff), fb_errors=sum(v != 0 for v in mem_diff),
            user_card_pairs=len(ref_mib.keys() | ours_mib.keys()),
            user_card_max_mib=round(max((abs(ours_mib.get(k,0) - ref_mib.get(k,0))
               for k in ours_mib.keys() | ref_mib.keys()), default=0),4),
            sm_abs_pp=sm_diff, sm_ref=sum(sm is not None for fb,sm in ref.values()),
            sm_actual=sum(p["sm_pct"] is not None for p in actual.values()))
        if last:
            self.reader.join(15)
            if not self.top_data:
                raise RuntimeError("top reference unavailable")
            baseline = top_users(self.top_data[0], uids)
            result["cpu_window_s"] = round(self.elapsed, 3)
            result["cpu"] = [dict(name=username(uid),
                collector=round(self.seconds[uid] / self.elapsed, 4),
                top=round(baseline[uid], 4))
                for uid in sorted(baseline.keys() | self.seconds.keys(),
                                  key=lambda k: -baseline.get(k, 0))]
        return result
