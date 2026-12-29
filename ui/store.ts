import { create } from "zustand";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Host, Live, Point, Settings } from "./model";
import {
  validHost,
  appendPoint,
  metrics,
  type Metric,
  normalizeNav,
  type NavKey,
  defaults,
  defaultStrength,
  validSmoothingStrength,
  validTrendMinutes,
} from "./model";

type Theme = "light" | "dark" | "system";
type Config = {
  hosts: Host[];
  selected: string;
  theme: Theme;
  smoothing: boolean;
  smoothingStrength: number;
  trendMinutes: number;
  trendMetrics: Metric[];
  rankLimit: number;
  navOrder: NavKey[];
};
type State = Config & {
  appearance: "light" | "dark";
  live: Record<string, Live>;
  aliases: string[];
  ready: boolean;
  notice: string;
  settings: Settings;
  tray: boolean;
  recent: { host: string; t: number; messages: string[] }[];
};
const key = "server-monitor.v1";
export const rankLimits = [1, 3, 5, 10, 15, 20, 30, 50, 100, 0];
function validTrendMetrics(value: unknown) {
  if (!Array.isArray(value)) return metrics;
  const visible = metrics.filter((metric) => value.includes(metric));
  return visible.length ? visible : metrics;
}
export function loadConfig(): Config {
  try {
    const c = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      c &&
      Array.isArray(c.hosts) &&
      c.hosts.every((h: Host) => validHost(h.host))
    )
      return {
        ...c,
        navOrder: normalizeNav(c.navOrder),
        smoothing: c.smoothing !== false,
        smoothingStrength: validSmoothingStrength(c.smoothingStrength),
        trendMinutes: validTrendMinutes(c.trendMinutes),
        trendMetrics: validTrendMetrics(c.trendMetrics),
        rankLimit: rankLimits.includes(c.rankLimit) ? c.rankLimit : 10,
      };
  } catch {
    /* start with an empty list if preferences were corrupted */
  }
  return {
    hosts: [],
    selected: "",
    theme: "system",
    smoothing: true,
    smoothingStrength: defaultStrength,
    trendMinutes: 5,
    trendMetrics: metrics,
    rankLimit: 10,
    navOrder: normalizeNav([]),
  };
}
export const useMonitor = create<State>(() => ({
  ...loadConfig(),
  appearance: "light",
  live: {},
  ready: false,
  aliases: [],
  notice: "",
  settings: defaults,
  tray: false,
  recent: [],
}));
const get = useMonitor.getState;
const set = useMonitor.setState;
const generation = new Map<string, number>();
function update(host: string, patch: Partial<Live>) {
  const live = get().live;
  set({
    live: {
      ...live,
      [host]: {
        ...(live[host] ?? { points: [], state: "connecting" }),
        ...patch,
      },
    },
  });
}
function config(change: Partial<Config>) {
  set(change);
  const {
    hosts,
    theme,
    selected,
    smoothing,
    smoothingStrength,
    trendMinutes,
    trendMetrics,
    rankLimit,
    navOrder,
  } = get();
  localStorage.setItem(
    key,
    JSON.stringify({
      hosts,
      theme,
      selected,
      smoothing,
      smoothingStrength,
      trendMinutes,
      trendMetrics,
      rankLimit,
      navOrder,
    }),
  );
}
export const setHostOrder = (hosts: Host[]) => config({ hosts });
export const setRankLimit = (rankLimit: number) => config({ rankLimit });
export const setNavOrder = (navOrder: NavKey[]) => config({ navOrder });
export const setSmoothing = (smoothing: boolean) => config({ smoothing });
export const setSmoothingStrength = (n: number) =>
  config({ smoothingStrength: validSmoothingStrength(n) });
export const setTrendMinutes = (n: number) =>
  config({ trendMinutes: validTrendMinutes(n) });
export function toggleTrendMetric(metric: Metric) {
  const visible = get().trendMetrics;
  if (visible.length === 1 && visible[0] === metric) return;
  config({
    trendMetrics: metrics.filter((m) => visible.includes(m) !== (m === metric)),
  });
}
export const select = (selected: string) => config({ selected });
export const setTheme = (theme: Theme) => config({ theme });
export function applyTheme(theme: Theme) {
  const dark =
    theme === "dark" ||
    (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const appearance = dark ? "dark" : "light";
  document.documentElement.dataset.theme = appearance;
  if (get().appearance !== appearance) set({ appearance });
  if (isTauri())
    void getCurrentWindow()
      .setTheme(theme === "system" ? null : theme)
      .catch(() => {});
}
export function notify(notice: string) {
  set({ notice });
}
export async function configure(settings: Settings) {
  await invoke("configure", { settings });
  const old = get().settings;
  if (
    old.statusWindow !== settings.statusWindow ||
    old.idleBusy !== settings.idleBusy ||
    old.idleMemory !== settings.idleMemory ||
    old.lowBusy !== settings.lowBusy ||
    old.lowMemory !== settings.lowMemory
  ) {
    for (const [host, data] of Object.entries(get().live)) {
      if (data.frame)
        update(host, {
          frame: {
            ...data.frame,
            cards: data.frame.cards.map((c) => ({
              ...c,
              availability: "unknown",
              avg_busy_pct: null,
              memory_pct: null,
            })),
          },
        });
    }
  }
  set({ settings });
}
async function listen(h: Host, restore = false) {
  const { host, paused, interval } = h;
  const token = (generation.get(host) ?? 0) + 1;
  generation.set(host, token);
  const current = () => generation.get(host) === token;
  update(host, { state: paused ? "paused" : "connecting", error: undefined });
  try {
    if (restore) {
      const points = await invoke<Point[]>("history", { host });
      if (!current()) return;
      update(host, { points });
    }
    if (paused) {
      await invoke("disconnect", { host, forget: false });
      return;
    }
    const events = new Channel<Omit<Live, "points">>();
    events.onmessage = (event) => {
      if (!current()) return;
      const p = event.point;
      if (!p) return update(host, event);
      if (event.alerts?.length) {
        set({
          recent: [
            { host, t: p.t, messages: event.alerts },
            ...get().recent,
          ].slice(0, 20),
        });
      }
      if (event.notificationError) notify(event.notificationError);
      const points = appendPoint(get().live[host].points, p);
      update(host, { ...event, error: undefined, points });
    };
    await invoke("connect", { host, interval, events });
  } catch (err) {
    if (current()) update(host, { state: "retry", error: String(err) });
  }
}
export async function remove(host: string) {
  generation.set(host, (generation.get(host) ?? 0) + 1);
  await invoke("disconnect", { host, forget: true });
  const hosts = get().hosts.filter((h) => h.host !== host);
  const live = { ...get().live };
  delete live[host];
  set({ live, recent: get().recent.filter((a) => a.host !== host) });
  config({
    hosts,
    selected: get().selected === host ? hosts[0]?.host || "" : get().selected,
  });
}
export async function save(h: Host, old?: Host) {
  if (!validHost(h.host)) throw Error("请输入 SSH 别名或 user@host 地址");
  if (old?.host !== h.host && get().hosts.some((x) => x.host === h.host))
    throw Error("该 SSH 地址已添加");
  const changed = old && old.host !== h.host;
  const active = !old || old.host === get().selected;
  if (changed) await remove(old.host);
  const fresh = !old || changed;
  config({
    hosts: fresh
      ? [...get().hosts, h]
      : get().hosts.map((x) => (x.host === h.host ? h : x)),
    selected: active ? h.host : get().selected,
  });
  if (fresh || h.paused !== old?.paused || h.interval !== old?.interval)
    void listen(h, fresh);
}
export const reconnect = (h: Host) =>
  h.paused ? save({ ...h, paused: false }, h) : listen(h);
export async function init() {
  try {
    if (!isTauri()) {
      notify("请在桌面应用中连接 SSH 服务器");
      return;
    }
    const data = await invoke<{
      aliases: string[];
      host: string | null;
      settings?: Settings;
      tray?: boolean;
    }>("profiles");
    set({
      aliases: data.aliases,
      settings: { ...defaults, ...data.settings },
      tray: data.tray ?? true,
    });
    if (data.tray === false) notify("系统托盘暂不可用，关闭窗口将退出程序。");
    if (data.host) {
      const host = data.host;
      const row = get().hosts.find((h) => h.host === host);
      config({
        selected: host,
        hosts: row
          ? get().hosts.map((h) =>
              h.host === host ? { ...h, paused: false } : h,
            )
          : [...get().hosts, { host, label: host, paused: false, interval: 2 }],
      });
    }
    if (!get().hosts.some((h) => h.host === get().selected))
      select(get().hosts[0]?.host || "");
    for (const h of get().hosts) void listen(h, true);
  } catch (e) {
    notify(String(e));
  } finally {
    set({ ready: true });
  }
}
