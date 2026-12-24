"""Minimal NVML bindings for 64-bit Linux. No third-party Python packages."""
import ctypes as ct
import time

U32 = ct.c_uint
U64 = ct.c_ulonglong


class Process(ct.Structure):
    _fields_ = [("pid", U32), ("used", U64), ("gi", U32), ("ci", U32)]


class Sample(ct.Structure):
    _fields_ = [("pid", U32), ("timestamp", U64), ("sm", U32),
                ("mem", U32), ("enc", U32), ("dec", U32)]


class Memory(ct.Structure):
    _fields_ = [("total", U64), ("free", U64), ("used", U64)]


class Rates(ct.Structure):
    _fields_ = [("gpu", U32), ("memory", U32)]


def check(code):
    if code:
        raise RuntimeError("NVML error %d" % code)


def query_array(fn, device, row, *extra):
    size = 64
    while size <= 65536:
        count = U32(size)
        data = (row * size)()
        args = (data, ct.byref(count)) if row is Sample else (ct.byref(count), data)
        code = fn(device, *args, *extra)
        if code == 7:  # NVML_ERROR_INSUFFICIENT_SIZE
            size = max(size * 2, count.value)
            continue
        if code == 6 and row is Sample:  # NVML_ERROR_NOT_FOUND
            return []
        check(code)
        return data[:count.value]
    raise RuntimeError("NVML result too large")


def merge_memory(groups):
    # A CUDA process can also have a graphics context on this device.
    by_pid = {}
    for group in groups:
        for p in group:
            if p.used != U64(-1).value:
                by_pid[p.pid] = p.used
            else:
                by_pid.setdefault(p.pid, None)
    return by_pid


class Nvidia:
    def __init__(self):
        self.lib = lib = ct.CDLL("libnvidia-ml.so.1")
        check(lib.nvmlInit_v2())
        count = U32()
        check(lib.nvmlDeviceGetCount_v2(ct.byref(count)))
        self.cards = []
        for index in range(count.value):
            device = ct.c_void_p()
            check(lib.nvmlDeviceGetHandleByIndex_v2(index, ct.byref(device)))
            uuid = ct.create_string_buffer(96)
            check(lib.nvmlDeviceGetUUID(device, uuid, U32(len(uuid))))
            name = ct.create_string_buffer(128)
            lib.nvmlDeviceGetName(device, name, U32(len(name)))
            self.cards.append((device, uuid.value.decode(), name.value.decode(errors="replace")))
        self.since = [time.time_ns() // 1000] * count.value

    def read(self):
        lib = self.lib
        cards = []
        for index, (dev, uuid, name) in enumerate(self.cards):
            card = dict(index=index, uuid=uuid, name=name, processes=[], errors=[])
            temp = U32()
            if not lib.nvmlDeviceGetTemperature(dev, U32(0), ct.byref(temp)):
                card["temp_c"] = temp.value
            cards.append(card)
            mem, rates = Memory(), Rates()
            if not lib.nvmlDeviceGetMemoryInfo(dev, ct.byref(mem)):
                card.update(used_bytes=mem.used, total_bytes=mem.total, free_bytes=mem.free)
            else:
                card["errors"].append("memory")
            if not lib.nvmlDeviceGetUtilizationRates(dev, ct.byref(rates)):
                card["busy_pct"] = rates.gpu
            else:
                card["errors"].append("utilization")
            groups = []
            for kind in ("Compute", "Graphics"):
                try:
                    fn = getattr(lib, "nvmlDeviceGet%sRunningProcesses_v3" % kind)
                    groups.append(query_array(fn, dev, Process))
                except (AttributeError, RuntimeError) as exc:
                    card["errors"].append("%s: %s" % (kind, exc))
            latest = {}
            try:
                now = time.time_ns() // 1000
                samples = query_array(lib.nvmlDeviceGetProcessUtilization, dev,
                                      Sample, U64(self.since[index]))
                self.since[index] = now
                for s in samples:
                    if s.pid not in latest or latest[s.pid].timestamp < s.timestamp:
                        latest[s.pid] = s
            except (AttributeError, RuntimeError) as exc:
                card["errors"].append("sm: %s" % exc)
            for pid, used in sorted(merge_memory(groups).items()):
                s = latest.get(pid)
                card["processes"].append(dict(pid=pid, vram_bytes=used,
                    sm_pct=s.sm if s and s.sm <= 100 else None,
                    sm_time_us=s.timestamp if s else None))
        return cards

    def close(self):
        self.lib.nvmlShutdown()
