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
  clock,
  inventory,
  isFresh,
  memory,
  owners,
  type Settings,
  realtime,
  type Delivery,
} from "./model";
const states = {
  idle: "空闲",
  busy: "占用中",
  checking: "确认中",
  unknown: "数据不足",
};
const order = { idle: 0, checking: 1, busy: 2, unknown: 3 };
type Availability = keyof typeof states;
type Option = "all" | Availability;
function rule(s: Settings) {
  return (
    "利用率 ≤ " +
    s.maxBusy +
    "% · 可用显存 ≥ " +
    s.minFree +
    " GiB · 持续 " +
    s.seconds +
    " 秒"
  );
}
export function Preferences({ close }: { close: () => void }) {
  const { settings, tray } = useMonitor();
  const [value, setValue] = useState(settings);
  const [message, feedback] = useState("");
  const [saving, save] = useState(false);
  const [testing, preview] = useState(false);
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
          {toggle("sound", "提示音", "每组提醒播放一次 Windows 系统通知音。", Volume2)}
          {toggle(
            "history",
            "通知历史记录",
            "仅在本机保存，关闭后停止新增。",
            History,
          )}
        </div>
        <div className="rules">
          <b>所有服务器的空闲条件</b>
          {(
            [
              ["maxBusy", "最高利用率", "%", 0, 100],
              ["minFree", "最低可用显存", "GiB", 1, 1024],
              ["seconds", "连续满足时长", "秒", 5, 3600],
            ] as const
          ).map(([key, name, unit, min, max]) => (
            <label key={key}>
              {name}
              <input
                aria-label={name}
                type="number"
                required
                min={min}
                max={max}
                step={1}
                value={Number.isNaN(value[key]) ? "" : value[key]}
                onChange={(e) =>
                  setValue({ ...value, [key]: e.target.valueAsNumber })
                }
              />
              <span>{unit}</span>
            </label>
          ))}
        </div>
        <p className="help">
          首次连接已空闲的卡不会提醒。每张卡在一次连接中 5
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
            disabled={testing || !realtime(value)}
            onClick={test}
          >
            <Send size={14} /> 测试通知
          </button>
          <Button type="button" className="ml-auto" onClick={close}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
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
  const { hosts, live, settings, recent } = useMonitor();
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
            {(["all", "idle", "checking", "busy", "unknown"] as const).map(
              (s) => (
                <button
                  key={s}
                  aria-pressed={s === status}
                  onClick={() => filter(s)}
                >
                  {s === "all" ? "全部" : states[s]}
                </button>
              ),
            )}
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
          <SlidersHorizontal size={13} />
          空闲条件　{rule(settings)}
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
              <th>利用率</th>
              <th>可用显存</th>
              <th>温度</th>
              <th>主要用户</th>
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
                    <span className={"state " + state}>{states[state]}</span>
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
      {!!recent.length && (
        <section className="panel recent">
          <h2>
            <Bell />
            本次运行的空闲提醒
          </h2>
          {recent.map((r, i) => (
            <div key={r.host + r.t + i}>
              <span>
                {clock(r.t)}　{r.host}
              </span>
              <span>{r.messages.join("，")}</span>
            </div>
          ))}
        </section>
      )}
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
