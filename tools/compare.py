"""Reduce --verify --json output to a repeatable accuracy report."""
import json
import statistics
import sys


def summary(stream):
    records = [json.loads(line)["reference"] for line in stream]
    if not records or "cpu" not in records[-1]:
        raise ValueError("Missing final reference frame. Run with --verify --json")
    result = {key: sum(r[key] for r in records) for key in (
        "shared", "only_reference", "only_collector", "uid_errors", "fb_checked",
        "fb_errors", "user_card_pairs", "sm_ref", "sm_actual")}
    sm = [x for r in records for x in r["sm_abs_pp"]]
    result.update(samples=len(records), user_card_max_mib=max(
        r["user_card_max_mib"] for r in records),
        sm_matched=len(sm), sm_mean_abs_pp=round(statistics.mean(sm), 4) if sm else None,
        sm_max_abs_pp=max(sm, default=None), cpu_window_s=records[-1]["cpu_window_s"])
    cpu = records[-1]["cpu"]
    active = [r for r in cpu if max(r["top"], r["collector"]) >= .1 and r["name"] != "<unknown>"]
    errors = [abs(r["top"]-r["collector"]) for r in active]
    result.update(active_users=len(active),
                  cpu_mean_abs_cores=round(statistics.mean(errors), 4) if errors else None,
                  cpu_max_abs_cores=round(max(errors), 4) if errors else None,
                  cpu_users=cpu)
    return result


if __name__ == "__main__":
    print(json.dumps(summary(sys.stdin.buffer), indent=2))
