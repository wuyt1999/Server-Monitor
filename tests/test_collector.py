import unittest
from unittest.mock import mock_open, patch
from collectors.linux import collector as c
from collectors.linux.nvidia import Process, merge_memory, U64
from collectors.linux.verify import parse_pmon, top_users


class TestCollector(unittest.TestCase):
    def test_regular_uid_min(self):
        with patch("builtins.open", mock_open(read_data=b"# UID_MIN 1000\nUID_MIN 500\n")):
            self.assertEqual(c.regular_uid_min(), 500)
        with patch("builtins.open", side_effect=OSError):
            self.assertEqual(c.regular_uid_min(), 1000)

    def test_host_cpu_uses_interval(self):
        self.assertEqual(c.host_usage((100, 30), (200, 105)), 25)
        self.assertIsNone(c.host_usage((1, 0), (1, 0)))

    def test_stat_parentheses_and_ticks(self):
        stat = b"44 (worker (0) a) R " + b"0 " * 10 + b"42 12 " + b"0 " * 6 + b"891 0"
        self.assertEqual(c.read_stat(stat), (891, 54))

    def test_double_context(self):
        compute = [Process(10, 1250, 0, 0), Process(11, U64(-1).value, 0, 0)]
        graphics = [Process(10, 1250, 0, 0), Process(12, 11, 0, 0)]
        self.assertEqual(merge_memory([compute, graphics]), {10: 1250, 11: None, 12: 11})

    @patch.object(c, "username", str)
    def test_cpu_and_multiple_cards(self):
        old = (2, {1: (10, 100), 2: (10, 0), 3: (12, 10), 4: (100, 400)}, 0)
        new = (4, {1: (10, 400), 2: (10, 100), 3: (13, 900), 5: (20, 200)}, 0)
        cards = [dict(index=0, processes=[dict(pid=1, vram_bytes=30, sm_pct=80),
                                         dict(pid=2, vram_bytes=3, sm_pct=65)]),
                 dict(index=1, processes=[dict(pid=1, vram_bytes=4, sm_pct=None),
                                         dict(pid=99, vram_bytes=None, sm_pct=None)])]
        rows = c.aggregate(old, new, cards, 100, 8, resolve=lambda pid,start: 42)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["process_count"], 4)
        self.assertEqual(rows[1]["process_count"], 1)
        self.assertEqual(rows[0]["cpu_cores"], 2)
        self.assertEqual(rows[0]["host_pct"], 25)
        self.assertEqual(rows[0]["vram_bytes"], 37)
        self.assertEqual(rows[0]["gpus"]["0"]["sm_samples_pct"], [80, 65])
        self.assertEqual(rows[0]["gpus"]["1"]["sm_samples_pct"], [])
        self.assertIsNone(rows[1]["uid"])
        self.assertEqual(rows[1]["missing_vram"], 1)

    @patch.object(c, "username", str)
    def test_idle_processes_remain_visible(self):
        sample = {1: (10, 0), 2: (11, 7)}
        rows = c.aggregate((1, sample, 0), (2, sample, 0), [], 100, 8,
                           resolve=lambda pid, start: 42)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["process_count"], 2)
        self.assertEqual(rows[0]["cpu_cores"], 0)

    def test_pmon_dynamic_columns(self):
        result = parse_pmon("""# gpu pid type sm mem fb command
# Idx # C/G % % MB name
0 10 C+G 87 40 23 app
1 - - - - - -
2 12 G - - 4 app""")
        self.assertEqual(result, {(0,10): (23,87), (2,12): (4,None)})

    def test_top_warmup_and_euid(self):
        data = """top - first
PID USER %CPU
1 alice 99
top - second
PID USER %CPU
1 alice 25
2 alice 125
3 bob 8"""
        self.assertEqual(top_users(data, {1: 9, 2: 9}), {9: 1.5, None: .08})


if __name__ == "__main__":
    unittest.main()
