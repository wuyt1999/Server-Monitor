import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Bell,
  BellOff,
  AppWindow,
  History,
  Volume2,
  MessageSquare,
  CheckCircle2,
  ChevronRight,
  Database,
  Layers3,
  Monitor,
  Network,
  Server,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import { Button, Modal } from "./Modal";
import { Detail } from "./Dashboard";
import { configure, useMonitor } from "./store";
import {
  inventory,
  isFresh,
  memory,
  owners,
  ownerHint,
  realtime,
  type Delivery,
} from "./model";
const states = {
  idle: "空闲",
  busy: "占用中",
  low: "低负载",
  unknown: "数据不足",
};
const order = { idle: 0, low: 1, busy: 2, unknown: 3 };
type Availability = keyof typeof states;
type Option = "all" | Availability;
const fields = {
  statusWindow: ["状态平均窗口", "秒", 1, 300],
  idleBusy: ["空闲利用率上限", "%", 0, 100],
  idleMemory: ["空闲显存占比上限", "%", 0, 100],
  lowBusy: ["低负载利用率上限", "%", 0, 100],
  lowMemory: ["低负载显存占比上限", "%", 0, 100],
  alertWindow: ["通知平均窗口", "秒", 0, 300],
  maxBusy: ["最高利用率", "%", 0, 100],
  minFree: ["最低可用显存", "GiB", 1, 1024],
  seconds: ["连续满足时长", "秒", 5, 3600],
} as const;
export function Preferences({ close }: { close: () => void }) {
  const { settings, tray } = useMonitor();
  const [value, setValue] = useState(settings);
  const [message, feedback] = useState("");
  const [saving, save] = useState(false);
  const [testing, preview] = useState(false);
  const inconsistent =
    value.idleBusy > value.lowBusy || value.idleMemory > value.lowMemory;
  const field = (key: keyof typeof fields) => {
    const [name, unit, min, max] = fields[key];
    return (
      <label>
        {name}
        <input
          aria-label={name}
          title={`${min}–${max} ${unit}`}
          type="number"
          required
          min={min}
          max={max}
          step={1}
          value={Number.isNaN(value[key]) ? "" : value[key]}
          onChange={(e) => {
            feedback("");
            setValue({ ...value, [key]: e.target.valueAsNumber });
          }}
        />
        <span>{unit}</span>
      </label>
    );
  };
  const toggle = (
    key: "closeToTray" | "enabled" | "toast" | "floating" | "sound" | "history",
    label: string,
    hint: string,
    Icon: typeof Bell,
  ) => (
    <label className="settingrow">
      <Icon size={18} />
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={value[key]}
        disabled={testing || (key === "closeToTray" && !tray)}
        onChange={(e) => {
          feedback("");
          setValue({ ...value, [key]: e.target.checked });
        }}
      />
    </label>
  );
  async function test() {
    preview(true);
    try {
      const results = await invoke<Delivery[]>("test_notification", {
        settings: value,
      });
      feedback(
        results
          .map((r) => r.name + (r.error ? " · " + r.error : "已提交"))
          .join("，") +
          (value.toast ? "。Toast 横幅受系统通知和勿扰设置影响。" : "。"),
      );
    } catch (e) {
      feedback(String(e));
    } finally {
      preview(false);
    }
  }
  return (
    <Modal close={close} title="通知与托盘" wide>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          save(true);
          try {
            await configure(value);
            close();
          } catch (e) {
            feedback(String(e));
            save(false);
          }
        }}
      >
        {!tray && <p className="warn">系统托盘不可用，窗口关闭时将退出。</p>}
        <div className="notification-options">
          {toggle(
            "closeToTray",
            "关闭窗口时最小化到托盘",
            "左键恢复窗口，右键菜单可完全退出。",
            Monitor,
          )}
          {toggle(
            "enabled",
            "GPU 空闲通知",
            "控制三种实时提醒，不影响历史记录。",
            Bell,
          )}
          {toggle(
            "toast",
            "Windows 原生 Toast",
            "发送到 Windows 通知中心。",
            MessageSquare,
          )}
          {toggle(
            "floating",
            "悬浮通知窗口",
            "右上角显示 12 秒，点击打开主窗口。",
            AppWindow,
          )}
          {toggle(
            "sound",
            "提示音",
            "每组提醒播放一次 Windows 系统通知音。",
            Volume2,
          )}
          {toggle(
            "history",
            "通知历史记录",
            "仅在本机保存，关闭后停止新增。",
            History,
          )}
        </div>
        <div className="rules">
          <b>GPU 状态判定</b>
          {field("statusWindow")}
          {field("idleBusy")}
          {field("idleMemory")}
          {field("lowBusy")}
          {field("lowMemory")}
          <p className="help">
            所有服务器通用。平均利用率和当前显存占比都在上限内才符合该档，优先判断空闲，超过低负载上限则显示占用中。
          </p>
          {inconsistent && (
            <p role="alert" className="warn">
              空闲上限不能高于对应的低负载上限。
            </p>
          )}
        </div>
        <div className="rules">
          <b>空闲通知条件</b>
          {field("alertWindow")}
          {field("maxBusy")}
          {field("minFree")}
          {field("seconds")}
          <p className="help">
            通知独立判定，平均窗口设为 0
            秒时使用实时利用率。两项条件需连续满足指定时长。
          </p>
        </div>
        <p className="help">
          首次连接已满足条件的卡不会提醒。每张卡在一次连接中 5
          分钟内最多提醒一次。测试使用当前选择，不会写入历史。
        </p>
        {message && (
          <p role="status" className="help mt-3">
            {message}
          </p>
        )}
        <div className="flex items-center gap-2 mt-5">
          <button
            type="button"
            className="link"
            disabled={testing || inconsistent || !realtime(value)}
            onClick={(event) => {
              if (event.currentTarget.form?.reportValidity()) void test();
            }}
          >
            <Send size={14} /> 测试通知
          </button>
          <Button type="button" className="ml-auto" onClick={close}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={saving || inconsistent}
          >
            保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Fleet({
  now,
  open,
  preferences,
}: {
  now: number;
  open: (host: string) => void;
  preferences: () => void;
}) {
  const { hosts, live, settings } = useMonitor();
  const [status, filter] = useState<Option>("all");
  const [sort, orderBy] = useState("host");
  const [query, search] = useState("");
  const [selected, show] = useState<{ host: string; uuid: string }>();
  const all = inventory(hosts, live, now);
  const rows = all.filter(
    ({ host, card }) =>
      (status === "all" || (card.availability ?? "unknown") === status) &&
      [host.label, host.host, card.name, "GPU " + card.index].some((text) =>
        text.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  if (sort === "free")
    rows.sort((a, b) => (b.card.free_bytes ?? -1) - (a.card.free_bytes ?? -1));
  if (sort === "idle")
    rows.sort(
      (a, b) =>
        order[a.card.availability ?? "unknown"] -
        order[b.card.availability ?? "unknown"],
    );
  const idle = all.filter((r) => r.card.availability === "idle").length;
  const fresh = hosts.filter((h) => isFresh(h, live[h.host], now));
  const skipped = hosts.flatMap((h) => {
    const d = live[h.host];
    const why = h.paused
      ? "已暂停"
      : d?.state === "retry"
        ? "连接异常"
        : !d || d.state === "connecting"
          ? "连接中"
          : !isFresh(h, d, now)
            ? "采样过期"
            : !d.frame?.cards.length
              ? "无可见 GPU"
              : "";
    return why ? [h.label + "（" + why + "）"] : [];
  });
  const free = all.reduce(
    (max, { card }) => Math.max(max, card.free_bytes ?? -1),
    -1,
  );
  const selectedRow = all.find(
    (r) => r.host.host === selected?.host && r.card.uuid === selected.uuid,
  );
  const stats = [
    [Server, "在线服务器", fresh.length + " / " + hosts.length, "#3979f6"],
    [Layers3, "GPU 总数", all.length, "#8861f6"],
    [CheckCircle2, "空闲 GPU", idle, "#0aaa8e"],
    [Database, "最大可用显存", free >= 0 ? memory(free) : "—", "#de8a28"],
  ] as const;
  const enabled = realtime(settings);
  return (
    <>
      <header>
        <h1>跨服务器 GPU 总览</h1>
        <Button onClick={preferences}>
          {enabled ? <Bell size={15} /> : <BellOff size={15} />}空闲通知 ·{" "}
          {enabled ? "已开启" : "已关闭"}
        </Button>
      </header>
      <div className="grid-four">
        {stats.map(([Icon, name, val, color]) => (
          <section key={name} className="panel metric">
            <div className="flex items-center gap-2">
              <span
                className="metricicon"
                style={{ color, background: color + "19" }}
              >
                <Icon size={17} />
              </span>
              {name}
            </div>
            <div className="big">{val}</div>
          </section>
        ))}
      </div>
      <section className="panel fleet">
        <div className="fleet-tools">
          <h2>
            <Network />
            全部设备 <span className="count">{rows.length}</span>
          </h2>
          <div className="switch small">
            {(["all", "idle", "low", "busy", "unknown"] as const).map((s) => (
              <button
                key={s}
                aria-pressed={s === status}
                onClick={() => filter(s)}
              >
                {s === "all" ? "全部" : states[s]}
              </button>
            ))}
          </div>
          <label className="search">
            <input
              aria-label="搜索服务器或型号"
              placeholder="搜索服务器或型号"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select
            className="sort"
            aria-label="设备排序"
            value={sort}
            onChange={(e) => orderBy(e.target.value)}
          >
            <option value="host">按服务器</option>
            <option value="idle">空闲优先</option>
            <option value="free">可用显存优先</option>
          </select>
        </div>
        <button className="criteria" onClick={preferences}>
          <span>
            <SlidersHorizontal size={13} />
            空闲 · {settings.statusWindow} 秒平均利用率 ≤ {settings.idleBusy}% ·
            显存占比 ≤ {settings.idleMemory}%
          </span>
          <span>
            通知 ·{" "}
            {settings.alertWindow ? settings.alertWindow + " 秒平均" : "实时"}
            利用率 ≤ {settings.maxBusy}% · 可用显存 ≥ {settings.minFree} GiB ·
            持续 {settings.seconds} 秒
          </span>
        </button>
        {skipped.length > 0 && (
          <div className="help excluded">未计入 · {skipped.join("，")}</div>
        )}
        <table>
          <colgroup>
            {[16, 18, 11, 12, 16, 10, 12, 5].map((size, i) => (
              <col key={i} style={{ width: size + "%" }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th>服务器</th>
              <th>设备</th>
              <th>状态</th>
              <th title="当前采样值，状态按窗口内的平均利用率判定">
                实时利用率
              </th>
              <th>可用显存</th>
              <th>温度</th>
              <th title={ownerHint}>主要用户</th>
              <th aria-label="详情" />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ host, card, users }) => {
              const who = owners(users, card.index);
              const state = card.availability ?? "unknown";
              const detail = () => show({ host: host.host, uuid: card.uuid });
              return (
                <tr key={host.host + "/" + card.uuid}>
                  <td>
                    <button
                      title={host.host}
                      onClick={() => open(host.host)}
                      className="link"
                    >
                      <span className="truncate">{host.label}</span>
                      <ArrowUpRight size={13} />
                    </button>
                  </td>
                  <td title={card.name}>
                    <button className="device" onClick={detail}>
                      <b>GPU {card.index}</b>
                      <span className="truncate">
                        {card.name.replace(/^NVIDIA (GeForce )?/, "")}
                      </span>
                    </button>
                  </td>
                  <td>
                    <span
                      className={"state " + state}
                      title={
                        card.avg_busy_pct != null && card.memory_pct != null
                          ? `近 ${settings.statusWindow} 秒平均利用率 ${card.avg_busy_pct.toFixed(1)}% · 显存占比 ${card.memory_pct.toFixed(1)}%\n空闲上限 ${settings.idleBusy}% / ${settings.idleMemory}% · 低负载上限 ${settings.lowBusy}% / ${settings.lowMemory}%`
                          : "等待有效的利用率和显存数据"
                      }
                    >
                      {states[state]}
                    </span>
                  </td>
                  <td>{card.busy_pct != null ? card.busy_pct + "%" : "—"}</td>
                  <td>
                    <b>{memory(card.free_bytes)}</b>
                  </td>
                  <td>{card.temp_c != null ? card.temp_c + "°C" : "—"}</td>
                  <td title={who.map((u) => u.name).join(", ")}>
                    {who[0]?.name ?? "—"}
                  </td>
                  <td>
                    <button
                      className="icon ml-auto"
                      aria-label={host.label + " GPU " + card.index + " 详情"}
                      onClick={detail}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && (
          <div className="empty">
            {all.length ? "没有匹配的设备" : "暂无可用的 GPU 采样"}
          </div>
        )}
      </section>
      {selectedRow && (
        <Detail
          users={selectedRow.users}
          card={selectedRow.card}
          server={selectedRow.host.label}
          close={() => show(undefined)}
        />
      )}
    </>
  );
}
