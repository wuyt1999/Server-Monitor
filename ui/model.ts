export type Metric = "cpu" | "ram" | "gpu" | "vram";
export type Point = { t: number } & Record<Metric, number | null>;
export type User = {
  uid: number | null;
  name: string;
  process_count: number;
  cpu_cores: number;
  host_pct: number;
  vram_bytes: number;
  missing_vram: number;
  gpus: Record<
    string,
    { vram_bytes: number; missing_vram: number; sm_samples_pct: number[] }
  >;
};
export type Card = {
  index: number;
  uuid: string;
  name: string;
  temp_c?: number;
  busy_pct?: number;
  total_bytes?: number;
  used_bytes?: number;
  free_bytes?: number;
  availability?: "idle" | "checking" | "busy" | "unknown";
  errors: string[];
  processes: {
    pid: number;
    uid: number | null;
    sm_pct: number | null;
    vram_bytes: number | null;
  }[];
};
export type Frame = {
  uid_min?: number;
  logical_cpus: number;
  pids: number;
  denied: number;
  ram: { total_bytes: number; used_bytes: number | null };
  cards: Card[];
  users: User[];
  gpu_error: string | null;
  cost: { scan_ms: number };
};
export type Host = {
  host: string;
  label: string;
  interval: number;
  paused: boolean;
};
export type Live = {
  state: "online" | "connecting" | "paused" | "retry";
  frame?: Frame;
  point?: Point;
  error?: string;
  warning?: string | null;
  points: Point[];
  alerts?: string[];
  notificationError?: string | null;
};
export type Settings = {
  closeToTray: boolean;
  enabled: boolean;
  toast: boolean;
  floating: boolean;
  sound: boolean;
  history: boolean;
  maxBusy: number;
  minFree: number;
  seconds: number;
};
export const defaults: Settings = {
  closeToTray: true,
  enabled: true,
  toast: true,
  floating: true,
  sound: true,
  history: true,
  maxBusy: 5,
  minFree: 8,
  seconds: 30,
};
export const realtime = (s: Settings) =>
  s.enabled && (s.toast || s.floating || s.sound);
export type Delivery = { name: string; error: string | null };
export function isFresh(h: Host, data: Live | undefined, now: number) {
  return (
    !h.paused &&
    data?.state === "online" &&
    !!data.frame &&
    !!data.point &&
    now - data.point.t <= (2 * h.interval + 2) * 1000
  );
}
export function inventory(
  hosts: Host[],
  live: Record<string, Live>,
  now: number,
) {
  return hosts.flatMap((host) => {
    const data = live[host.host];
    if (!isFresh(host, data, now) || !data.frame) return [];
    return data.frame.cards.map((card) => ({
      host,
      card,
      users: data.frame!.users,
    }));
  });
}
export const GIB = 2 ** 30;
export const metrics: Metric[] = ["cpu", "ram", "gpu", "vram"];
export const labels = { cpu: "CPU", ram: "内存", gpu: "GPU", vram: "显存" };
export const colors = {
  cpu: "#3979f6",
  ram: "#0cb49e",
  gpu: "#8861f6",
  vram: "#f09a35",
};
export function memory(bytes?: number | null) {
  if (bytes == null) return "—";
  if (bytes > 0 && bytes < GIB / 10)
    return ((bytes * 1024) / GIB).toFixed(1) + " MiB";
  return (bytes / GIB).toFixed(1) + " GiB";
}
export function clock(t: number) {
  return new Date(t).toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
// Only the ranking combines accounts. Device details still use the original UIDs.
export function rankingUsers(users: User[], uidMin = 1000) {
  const rows: User[] = [];
  const other: User = {
    uid: null,
    name: "other",
    process_count: 0,
    cpu_cores: 0,
    host_pct: 0,
    vram_bytes: 0,
    missing_vram: 0,
    gpus: {},
  };
  for (const u of users) {
    const service =
      u.uid == null ||
      u.uid < uidMin ||
      u.uid === 65534 ||
      u.name === "_apt" ||
      u.name === "_rpc";
    if (u.uid === 0 || !service) {
      rows.push(u);
      continue;
    }
    other.process_count += u.process_count;
    other.cpu_cores += u.cpu_cores;
    other.host_pct += u.host_pct;
    other.vram_bytes += u.vram_bytes;
    other.missing_vram += u.missing_vram;
    for (const [id, gpu] of Object.entries(u.gpus)) {
      const target = (other.gpus[id] ??= {
        vram_bytes: 0,
        missing_vram: 0,
        sm_samples_pct: [],
      });
      target.vram_bytes += gpu.vram_bytes;
      target.missing_vram += gpu.missing_vram;
      target.sm_samples_pct.push(...gpu.sm_samples_pct);
    }
  }
  if (rows.length !== users.length) rows.push(other);
  return rows;
}

export function gpuUsage(u: User) {
  const devices = Object.values(u.gpus);
  if (!devices.length) return 0;
  let total: number | null = null;
  for (const device of devices) {
    for (const sample of device.sm_samples_pct) total = (total ?? 0) + sample;
  }
  return total;
}
const rankValues = {
  processes: (u: User) => u.process_count,
  cpu: (u: User) => u.cpu_cores,
  host: (u: User) => u.host_pct,
  gpu: gpuUsage,
  vram: (u: User) => u.vram_bytes,
};
export type RankKey = "name" | keyof typeof rankValues;
export function rank(users: User[], key: RankKey, ascending = key === "name") {
  const direction = ascending ? 1 : -1;
  return [...users].sort((a, b) => {
    if (key !== "name") {
      const left = rankValues[key](a);
      const right = rankValues[key](b);
      // Unavailable samples sort last in both directions.
      if (left !== right) {
        if (left == null) return 1;
        if (right == null) return -1;
        return direction * (left - right);
      }
    }
    return (
      (key === "name" ? direction : 1) * a.name.localeCompare(b.name) ||
      (a.uid ?? -1) - (b.uid ?? -1)
    );
  });
}
export function owners(users: User[], index: number) {
  return users
    .filter((u) => u.gpus[index])
    .sort((a, b) => b.gpus[index].vram_bytes - a.gpus[index].vram_bytes);
}
export const defaultNav = [
  "fleet",
  "home",
  "gpu",
  "users",
  "history",
  "alerts",
] as const;
export type NavKey = (typeof defaultNav)[number];
export function normalizeNav(input: unknown): NavKey[] {
  const valid = Array.isArray(input)
    ? input.filter((k): k is NavKey => defaultNav.includes(k))
    : [];
  return [...new Set([...valid, ...defaultNav])];
}
export function moveItem<T>(order: T[], from: number, to: number) {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= order.length ||
    to >= order.length
  )
    return order;
  const result = order.slice();
  result.splice(to, 0, ...result.splice(from, 1));
  return result;
}

const dayMinutes = 24 * 60;
export const trendDurations = [
  ...Array.from({ length: 60 }, (_, i) => i + 1),
  ...Array.from({ length: 24 }, (_, i) => 60 + (i + 1) * 5),
  ...Array.from({ length: 12 }, (_, i) => 180 + (i + 1) * 15),
  ...Array.from({ length: 12 }, (_, i) => 360 + (i + 1) * 30),
  ...Array.from({ length: 12 }, (_, i) => 720 + (i + 1) * 60),
];
export function formatDuration(minutes: number) {
  if (minutes < 60) return minutes + " 分钟";
  const hours = Math.floor(minutes / 60);
  return hours + " 小时" + (minutes % 60 ? " " + (minutes % 60) + " 分" : "");
}

// Points are sorted by timestamp. A short viewport should not scan a day's samples.
function lowerBound(points: Point[], t: number) {
  let lo = 0,
    hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function appendPoint(points: Point[], next: Point) {
  const start = lowerBound(points, next.t - dayMinutes * 60000);
  const kept = points.slice(start, lowerBound(points, next.t));
  kept.push(next);
  return kept;
}
type Sample = [time: number, value: number | null];
export function series(points: Point[], metric: Metric, minutes: number) {
  const min = (points.at(-1)?.t ?? 0) - minutes * 60000;
  const values: Sample[] = [];
  for (let i = lowerBound(points, min); i < points.length; i++) {
    const p = points[i];
    const last = values.at(-1)?.[0];
    if (last != null && p.t - last > 15500) values.push([last + 1000, null]);
    values.push([p.t, p[metric]]);
  }
  return values;
}
export const durationRange = { min: 1, max: trendDurations.length, step: 1 };
export const pointRange = { min: 3, max: 31, step: 2 };
export function validTrendMinutes(value: unknown) {
  return typeof value === "number" && trendDurations.includes(value)
    ? value
    : 5;
}
export function validSmoothingPoints(value: unknown) {
  return typeof value === "number" &&
    value >= pointRange.min &&
    value <= pointRange.max &&
    (value - pointRange.min) % pointRange.step === 0
    ? value
    : pointRange.min;
}

// Keep the same timestamps for every line so the tooltip can compare metrics.
// Only thin the drawing, and retain both sides of missing runs and local peaks.
export function plotIndices(columns: Sample[][], minutes: number) {
  const count = columns[0]?.length ?? 0;
  if (count <= 4000) return undefined;
  const bucketMs = Math.ceil((minutes * 60000) / 500);
  const keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  for (const samples of columns) {
    let end = 0,
      low = -1,
      high = -1;
    for (let i = 0; i < count; i++) {
      const sample = samples[i],
        v = sample[1];
      if (i > 0 && (v == null) !== (samples[i - 1][1] == null))
        keep[i - 1] = keep[i] = 1;
      if (sample[0] >= end) {
        if (low >= 0) keep[low] = keep[high] = 1;
        low = high = -1;
        end = (Math.floor(sample[0] / bucketMs) + 1) * bucketMs;
      }
      if (v == null) continue;
      if (low < 0 || v < samples[low][1]!) low = i;
      if (high < 0 || v > samples[high][1]!) high = i;
    }
    if (low >= 0) keep[low] = keep[high] = 1;
  }
  const indices: number[] = [];
  for (let i = 0; i < count; i++) if (keep[i]) indices.push(i);
  return indices;
}

// Sum nested symmetric windows to get triangular weights (e.g. 1:2:3:2:1).
// Stop at either boundary so the latest reading is always the actual sample.
export function smoothSeries(
  samples: Sample[],
  points = 3,
  indices?: number[],
) {
  const radius = (validSmoothingPoints(points) - 1) / 2;
  function smoothAt(i: number) {
    const [t, raw] = samples[i];
    if (raw == null) return [t, null, null];
    let windowSum = raw;
    let weighted = raw;
    let weight = 1;
    for (let d = 1; d <= radius; d++) {
      const left = samples[i - d]?.[1];
      const right = samples[i + d]?.[1];
      if (left == null || right == null) break;
      windowSum += left + right;
      weighted += windowSum;
      weight += 2 * d + 1;
    }
    return [t, weighted / weight, raw];
  }
  return indices ? indices.map(smoothAt) : samples.map((_, i) => smoothAt(i));
}
export function validHost(s: string) {
  return /^[a-zA-Z0-9_.:][a-zA-Z0-9_.:@-]*$/.test(s);
}
