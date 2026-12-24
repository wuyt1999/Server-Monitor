"""Summarize JSONL from the CLI without retaining any user or process data."""
import json
import math
import statistics
import sys
from collections import Counter


def stats(values):
    return {"mean": round(statistics.mean(values), 4),
            "p95": round(sorted(values)[math.ceil(len(values) * .95) - 1], 4),
            "max": max(values)}


def measure(stream):
    cpu, wall, periods, sizes, pids = [], [], [], [], []
    peak = bad = 0
    warnings = Counter()
    for line in stream:
        frame = json.loads(line)
        if "reference" in frame:
            raise ValueError("omit --verify for an isolated measurement")
        cost = frame["cost"]
        cpu.append(cost["cpu_ms"])
        wall.append(cost["scan_ms"])
        periods.append(frame["elapsed_s"])
        sizes.append(len(line.rstrip(b"\r\n")) + 1)
        pids.append(frame["pids"])
        peak = max(peak, cost["peak_rss_kib"])
        flags = set()
        if frame["denied"]:
            flags.add("access_denied")
        if frame["gpu_error"] or not frame["cards"]:
            flags.add("gpu_unavailable")
        for card in frame["cards"]:
            flags.update(card["errors"])
        for user in frame["users"]:
            if user["uid"] is None:
                flags.add("unknown_gpu_owner" if user["gpus"] else "unknown_cpu_owner")
            if user["missing_vram"]:
                flags.add("missing_vram")
        warnings.update(flags)
        bad += bool(flags)
    if not periods:
        raise ValueError("No samples")
    pct = sum(cpu) / (10 * sum(periods))
    return dict(samples=len(periods), logical_cpus=frame["logical_cpus"],
                gpu_count=len(frame["cards"]), pids=[min(pids),max(pids)],
                duration_s=round(sum(periods), 3), interval_s=stats(periods),
                scan_ms=stats(wall), cpu_ms=stats(cpu), cpu_one_core_pct=round(pct, 4),
                host_cpu_pct=round(pct/frame["logical_cpus"], 5),
                peak_rss_mib=round(peak / 1024, 3), bytes_per_sample=stats(sizes),
                payload_kib_s=round(sum(sizes) / 1024 / sum(periods), 3),
                frames_with_warnings=bad, warnings_by_type=warnings)


if __name__ == "__main__":
    print(json.dumps(measure(sys.stdin.buffer), indent=2))
