import { test } from "node:test";
import assert from "node:assert/strict";
import {
  owners,
  gpuUsage,
  rankingUsers,
  rank,
  series,
  gapLinks,
  smoothSeries,
  smoothingWindowMs,
  smoothingStrengths,
  validSmoothingStrength,
  formatWindow,
  validHost,
  validTrendMinutes,
  trendDurations,
  formatDuration,
  appendPoint,
  plotIndices,
  defaultNav,
  normalizeNav,
  moveItem,
} from "../ui/model.ts";
test("trend minutes default to five for missing or invalid preferences", () => {
  for (const v of [1, 7, 15, 60, 65, 180, 360, 720, 1440])
    assert.equal(validTrendMinutes(v), v);
  for (const v of [undefined, null, "10", 0, 61, 2.5, NaN])
    assert.equal(validTrendMinutes(v), 5);
});
test("ranks whole user and per-card totals independently", () => {
  const a = {
    name: "a",
    vram_bytes: 100,
    cpu_cores: 1,
    gpus: { 0: { vram_bytes: 30 }, 1: { vram_bytes: 70 } },
  };
  const b = {
    name: "b",
    vram_bytes: 50,
    cpu_cores: 2,
    gpus: { 0: { vram_bytes: 50 } },
  };
  const input = [a, b];
  assert.equal(rank(input, "vram")[0], a);
  assert.equal(rank(input, "cpu")[0], b);
  assert.equal(rank(input, "cpu", true)[0], a);
  assert.equal(rank(input, "name", false)[0], b);
  const first = { ...a, host_pct: 80 };
  assert.equal(rank([first, { ...b, host_pct: 10 }], "host")[0], first);
  const many = { ...a, process_count: 9 };
  assert.equal(rank([{ ...b, process_count: 1 }, many], "processes")[0], many);
  assert.deepEqual(owners(input, 0), [b, a]);
  assert.deepEqual(owners(input, 1), [a]);
  assert.deepEqual(input, [a, b]);
});
test("GPU owners use per-card SM totals, then memory, then stable names", () => {
  const user = (name, vram_bytes, sm_samples_pct) => ({
    name,
    gpus: { 0: { vram_bytes, sm_samples_pct } },
  });
  const a = user("a", 12, [50]);
  const b = user("b", 4, [25, 40]);
  const c = user("c", 8, [65]);
  const idle = user("idle", 14, [0]);
  const missing = user("missing", 16, []);
  a.gpus[1] = { vram_bytes: 10, sm_samples_pct: [100] };
  const input = [a, b, c, idle, missing];
  assert.deepEqual(owners(input, 0), [c, b, a, missing, idle]);
  assert.deepEqual(owners(input, 0, "vram"), [missing, idle, a, c, b]);
  assert.deepEqual(owners(input, 1), [a]);
  const d = user("d", 8, [65]);
  assert.deepEqual(owners([d, c], 0), [c, d]);
  assert.deepEqual(owners([user("e", 1, []), missing], 0)[0], missing);
});
test("equal VRAM ranks do not change when CPU activity changes", () => {
  const a = { name: "alice", vram_bytes: 0, cpu_cores: 2 };
  const b = { name: "bob", vram_bytes: 0, cpu_cores: 1 };
  assert.deepEqual(rank([a, b], "vram"), [a, b]);
  b.cpu_cores = 4;
  assert.deepEqual(rank([b, a], "vram"), [a, b]);
  assert.deepEqual(rank([a, b], "cpu"), [b, a]);
});
test("ranking merges services and unknown before sorting while keeping raw owners", () => {
  const user = (uid, name) => ({
    uid,
    name,
    process_count: 2,
    cpu_cores: 1.5,
    host_pct: 3,
    vram_bytes: 100,
    missing_vram: 1,
    gpus: { 0: { vram_bytes: 100, missing_vram: 1, sm_samples_pct: [50] } },
  });
  const root = user(0, "root"),
    scientist = user(500, "_lab");
  const raw = [
    root,
    scientist,
    user(44, "_apt"),
    user(45, "_rpc"),
    user(null, "<unknown>"),
    user(65534, "nobody"),
    user(499, "daemon"),
  ];
  const rows = rankingUsers(raw, 500);
  assert.deepEqual(
    rows.map((u) => u.name),
    ["root", "_lab", "other"],
  );
  const other = rank(rows, "gpu")[0];
  assert.equal(other.name, "other");
  assert.equal(other.process_count, 10);
  assert.equal(other.cpu_cores, 7.5);
  assert.equal(other.host_pct, 15);
  assert.equal(other.vram_bytes, 500);
  assert.equal(other.missing_vram, 5);
  assert.equal(gpuUsage(other), 250);
  assert.equal(gpuUsage(raw[2]), 50);
  assert.deepEqual(rankingUsers([root, scientist], 500), [root, scientist]);
});
test("GPU percentage sums processes across cards and keeps missing samples last", () => {
  const u = (samples) => ({
    gpus: { 0: { sm_samples_pct: samples } },
    cpu_cores: 0,
  });
  const a = u([60, 60]),
    b = u([80]),
    c = u([]),
    d = u([0]);
  const two = u([100]);
  two.gpus[1] = { sm_samples_pct: [100] };
  assert.equal(gpuUsage(two), 200);
  assert.equal(gpuUsage(a), 120);
  assert.equal(gpuUsage(c), null);
  assert.equal(gpuUsage({ gpus: {} }), 0);
  assert.deepEqual(rank([c, a, b, d], "gpu"), [a, b, d, c]);
  assert.deepEqual(rank([c, a, b, d], "gpu", true), [d, b, a, c]);
});
test("chart drops expired points and breaks gaps", () => {
  const points = [
    { t: 1, cpu: 1 },
    { t: 40000, cpu: 0 },
    { t: 42000, cpu: null },
    { t: 70000, cpu: 85 },
  ];
  assert.deepEqual(series(points, "cpu", 1), [
    [40000, 0],
    [42000, null],
    [43000, null],
    [70000, 85],
  ]);
});
test("smoothing strength uses fine steps and scales with the visible duration", () => {
  assert.equal(smoothingStrengths[0], 0.1);
  assert.equal(smoothingStrengths.at(-1), 10);
  for (const [i, v] of smoothingStrengths.entries()) {
    assert.equal(validSmoothingStrength(v), v);
    if (i) assert.ok(v > smoothingStrengths[i - 1]);
  }
  for (const v of [null, undefined, "3", NaN, 0, 31, -1, 2.01])
    assert.equal(validSmoothingStrength(v), 2);
  assert.equal(smoothingWindowMs(5, 2), 6000);
  assert.equal(formatWindow(smoothingWindowMs(1, 2)), "1.2 秒");
  assert.equal(formatWindow(smoothingWindowMs(1440, 2)), "28 分 48 秒");
  assert.equal(formatWindow(smoothingWindowMs(1440, 10)), "2 小时 24 分");
});
test("time windows handle mixed sampling intervals and protect short ranges", () => {
  for (const seconds of [1, 2, 5, 10]) {
    const data = Array.from({ length: 61 }, (_, i) => [
      i * seconds * 1000,
      i === 30 ? 100 : 0,
    ]);
    assert.equal(smoothSeries(data, 60)[30][1], 50);
    assert.equal(smoothSeries(data, 60000)[30][1], 100 / (30 / seconds + 1));
  }
  const jitter = [0, 500, 2000, 3000, 5000].map((t, i) => [
    t + 1700000000000,
    i === 2 ? 100 : 0,
  ]);
  // At 2 s, the triangular weights for a 4 s span are 1.5, 2, 3.5, 2.5.
  assert.equal(smoothSeries(jitter, 4000)[2][1], 350 / 9.5);
});
test("edge smoothing keeps the raw reading separate from the trend", () => {
  const data = [0, 100, 0, 20, 80].map((v, i) => [i * 1000, v]);
  const original = structuredClone(data);
  assert.deepEqual(smoothSeries(data, 2000), [
    [0, 100 / 3, 0],
    [1000, 50, 100],
    [2000, 30, 0],
    [3000, 30, 20],
    [4000, 60, 80],
  ]);
  assert.deepEqual(data, original);
  assert.deepEqual(smoothSeries([], 2000), []);
  assert.deepEqual(smoothSeries([[1, 12]], 2000), [[1, 12, 12]]);
});
test("triangular smoothing normalizes only available weights at gaps", () => {
  const data = [0, 0, 90, 0, 0, null, 90, 90, 90].map((v, i) => [i, v]);
  const five = smoothSeries(data, 4);
  assert.deepEqual(
    five.map(([, value]) => value),
    [15, 22.5, 30, 22.5, 15, null, 90, 90, 90],
  );
  assert.equal(five[2][2], 90);
  assert.equal(smoothSeries(data, 31)[4][1], 18);
  const spike = Array.from({ length: 31 }, (_, i) => [i, i === 15 ? 80 : 0]);
  assert.equal(smoothSeries(spike, 30)[15][1], 5);
});
test("a short reconnect does not amplify edge spikes or invent samples", () => {
  const points = Array.from({ length: 7201 }, (_, i) => ({
    t: i * 1000,
    gpu: i === 1200 || i === 7200 ? 100 : i < 1200 ? 40 : 70,
  })).filter((p) => p.t <= 1200000 || p.t >= 1226000);
  const raw = series(points, "gpu", 120);
  const values = smoothSeries(raw, 720000, plotIndices([raw], 120));
  const gap = values.findIndex((p) => p[1] == null);
  const before = values[gap - 1],
    after = values[gap + 1];
  assert.equal(before[2], 100);
  assert.ok(before[1] > 40 && before[1] < 41);
  assert.equal(after[1], 70);
  assert.equal(values.at(-1)[2], 100);
  assert.ok(values.at(-1)[1] < 71);
  assert.deepEqual(gapLinks(values, 120), [
    [{ coord: before.slice(0, 2) }, { coord: after.slice(0, 2) }],
  ]);
  assert.deepEqual(gapLinks(values, 5), []);
  assert.deepEqual(
    gapLinks(
      [
        [0, 10],
        [1000, null],
        [61000, 20],
      ],
      1440,
    ),
    [],
  );
  assert.deepEqual(
    gapLinks(
      [
        [0, 10],
        [1000, null],
        [2000, 20],
      ],
      120,
    ),
    [],
  );
});
test("trend smoothing never blends across missing readings or offline periods", () => {
  const points = [
    { t: 0, gpu: 0 },
    { t: 1000, gpu: 80 },
    { t: 2000, gpu: null },
    { t: 3000, gpu: 10 },
    { t: 4000, gpu: 90 },
    { t: 29000, gpu: 5 },
    { t: 30000, gpu: 75 },
  ];
  const raw = series(points, "gpu", 5);
  assert.deepEqual(
    smoothSeries(raw, 8640000).map(([t, v]) => [t, v]),
    raw,
  );
});
test("reject SSH flags and shell syntax", () => {
  for (const bad of ["-oProxyCommand=echo", "a;id", "a b", "-V", ""])
    assert.equal(validHost(bad), false);
  for (const good of ["user@host", "my-server", "192.168.1.1"])
    assert.equal(validHost(good), true);
});

test("time scale keeps minute steps through one hour and reaches 24 hours", () => {
  assert.equal(trendDurations.length, 120);
  assert.deepEqual(
    trendDurations.slice(0, 60),
    Array.from({ length: 60 }, (_, i) => i + 1),
  );
  assert.equal(trendDurations.at(-1), 1440);
  for (let i = 1; i < trendDurations.length; i++)
    assert.ok(trendDurations[i] > trendDurations[i - 1]);
  assert.equal(formatDuration(65), "1 小时 5 分");
  assert.equal(formatDuration(1440), "24 小时");
});
test("one day of one-second points stays bounded, per-series peaks and gaps survive", () => {
  const day = 86400000;
  const input = Array.from({ length: 86401 }, (_, i) => ({
    t: i * 1000,
    cpu: i === 5001 ? 100 : 1,
    gpu: i === 5012 ? 89 : i === 6000 ? null : 0,
  }));
  const next = appendPoint(input, { t: day + 1000, cpu: 1, gpu: 1 });
  assert.equal(next.length, 86401);
  assert.equal(next[0].t, 1000);
  assert.equal(
    appendPoint(next, { t: day + 1000, cpu: 2 }).length,
    next.length,
  );
  assert.equal(series(next, "cpu", 5).length, 301);
  const data = ["cpu", "gpu"].map((m) => series(next, m, 1440));
  const keep = plotIndices(data, 1440);
  assert.ok(keep.length < 4100);
  for (const i of [0, 5000, 5011, 5998, 5999, 6000, 86400])
    assert.ok(keep.includes(i));
  const smoothed = smoothSeries(data[0], smoothingWindowMs(1440, 2), keep);
  assert.equal(smoothed[keep.indexOf(5000)][2], 100);
  assert.equal(smoothed[keep.indexOf(5000)][1], 1 + 99 / 865);
  assert.deepEqual(smoothed.at(-1), [day + 1000, 1, 1]);
});
test("navigation order ignores obsolete ids, deduplicates and retains all pages", () => {
  assert.deepEqual(normalizeNav(null), defaultNav);
  assert.deepEqual(normalizeNav(["alerts", "alerts", "unknown"]), [
    "alerts",
    ...defaultNav.slice(0, -1),
  ]);
  assert.deepEqual(moveItem([...defaultNav], 0, 5), [
    ...defaultNav.slice(1),
    "fleet",
  ]);
});
