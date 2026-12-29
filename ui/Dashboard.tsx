import { useState } from "react";
import {
  Cpu,
  MemoryStick,
  Microchip,
  Database,
  ChevronRight,
  Thermometer,
  UsersRound,
  Search,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Layers3,
  AlertTriangle,
} from "lucide-react";
import { rankLimits, setRankLimit, useMonitor } from "./store";
import { Spark, Trends } from "./Chart";
import { Modal } from "./Modal";
import {
  colors,
  metrics,
  owners,
  ownerHint,
  gpuUsage,
  rankingUsers,
  rank,
  memory,
  GIB,
} from "./model";
import type { User, Frame, Live, Card, RankKey } from "./model";

export type Page = "home" | "gpu" | "users" | "history";
function Avatar({ name }: { name: string }) {
  const hue = [220, 161, 262, 25, 338, 190][
    Array.from(name).reduce((n, c) => n + c.charCodeAt(0), 0) % 6
  ];
  return (
    <span
      className="avatar"
      style={{
        background: "hsl(" + hue + " 80% 55% / .14)",
        color: "light-dark(hsl(" + hue + " 70% 41%), hsl(" + hue + " 85% 74%))",
      }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
function Summary({ frame, live }: { frame: Frame; live: Live }) {
  const { cards, ram } = frame;
  const total = cards.reduce((n, c) => n + (c.total_bytes ?? 0), 0);
  const used = cards.reduce((n, c) => n + (c.used_bytes ?? 0), 0);
  const icons = { cpu: Cpu, ram: MemoryStick, gpu: Microchip, vram: Database };
  const names = {
    cpu: "CPU 使用率",
    ram: "内存使用率",
    gpu: "GPU 平均使用率",
    vram: "显存使用率",
  };
  const hints = {
    cpu: frame.logical_cpus + " 逻辑核心",
    ram: memory(ram.used_bytes) + " / " + memory(ram.total_bytes),
    gpu: cards.length + " 张显卡",
    vram: memory(used) + " / " + memory(total),
  };
  return (
    <div className="grid-four">
      {metrics.map((m) => {
        const Icon = icons[m],
          v = live.point?.[m];
        return (
          <section className="panel metric" key={m}>
            <div className="flex items-center gap-2">
              <span
                className="metricicon"
                style={{ color: colors[m], background: colors[m] + "19" }}
              >
                <Icon size={17} />
              </span>
              {names[m]}
            </div>
            <div className="big">
              {v == null ? "—" : v.toFixed(1)}
              {v != null && <small>%</small>}
            </div>
            <div className="hint">{v != null ? hints[m] : "暂无数据"}</div>
            <Spark metric={m} points={live.points} />
          </section>
        );
      })}
    </div>
  );
}
function Meter({ value, color }: { value?: number; color: string }) {
  return (
    <div className="meter">
      <div
        style={{ width: Math.min(100, value ?? 0) + "%", background: color }}
      />
    </div>
  );
}
function GpuTile({
  card: c,
  users,
  open,
}: {
  card: Card;
  users: User[];
  open: () => void;
}) {
  const who = owners(users, c.index);
  const v =
    c.total_bytes && c.used_bytes != null
      ? (c.used_bytes * 100) / c.total_bytes
      : undefined;
  const temp = c.temp_c;
  return (
    <button
      className="panel tile"
      onClick={open}
      aria-label={"查看 GPU " + c.index + " 详情"}
    >
      <div className="flex items-center gap-2">
        <strong>GPU {c.index}</strong>
        <span className="model truncate" title={c.name}>
          {c.name.replace(/^NVIDIA (GeForce )?/, "")}
        </span>
        <span className={"temp ml-auto " + ((temp ?? 0) >= 80 ? "hot" : "")}>
          <Thermometer size={14} />
          {temp != null ? temp + "°C" : "—"}
        </span>
      </div>
      <div className="meterlabel">
        <span>利用率</span>
        <b>{c.busy_pct == null ? "—" : c.busy_pct + "%"}</b>
      </div>
      <Meter value={c.busy_pct} color={colors.gpu} />
      <div className="meterlabel">
        <span>显存</span>
        {v == null ? (
          "—"
        ) : (
          <span>
            <b>{(c.used_bytes! / GIB).toFixed(1)}</b> /{" "}
            {(c.total_bytes! / GIB).toFixed(1)} GiB
          </span>
        )}
      </div>
      <Meter value={v} color={colors.vram} />
      <div className="tilefoot">
        {who.length ? (
          <>
            <Avatar name={who[0].name} />
            <span className="truncate" title={ownerHint}>
              {who[0].name}
            </span>
            {who.length > 1 && <span className="extra">+{who.length - 1}</span>}
          </>
        ) : (
          <span>{c.errors.length ? "数据不完整" : "无可见进程"}</span>
        )}
        {c.errors.length > 0 && <AlertTriangle size={14} className="hot" />}
        <ChevronRight className="ml-auto" size={15} />
      </div>
    </button>
  );
}
export function Detail({
  card: c,
  users,
  close,
  server,
}: {
  card: Card;
  users: User[];
  close: () => void;
  server?: string;
}) {
  return (
    <Modal
      wide
      title={(server ? server + " · " : "") + "GPU " + c.index + " · " + c.name}
      close={close}
    >
      <p className="detailhead">
        利用率 {c.busy_pct == null ? "—" : c.busy_pct + "%"}　显存{" "}
        {memory(c.used_bytes)} / {memory(c.total_bytes)}　温度{" "}
        {c.temp_c == null ? "—" : c.temp_c + "°C"}
      </p>
      {c.errors.length > 0 && <p className="warn">{c.errors.join(" · ")}</p>}
      <table>
        <thead>
          <tr>
            <th>用户</th>
            <th>PID</th>
            <th>显存</th>
            <th>进程 SM</th>
          </tr>
        </thead>
        <tbody>
          {[...c.processes]
            .sort((a, b) => (b.vram_bytes ?? 0) - (a.vram_bytes ?? 0))
            .map((p) => (
              <tr key={p.pid}>
                <td>{users.find((u) => u.uid === p.uid)?.name || "未知"}</td>
                <td>{p.pid}</td>
                <td>{memory(p.vram_bytes)}</td>
                <td>{p.sm_pct == null ? "N/A" : p.sm_pct + "%"}</td>
              </tr>
            ))}
        </tbody>
      </table>
      {!c.processes.length && <p className="empty">没有可见进程</p>}
      <p className="help mt-4">
        SM 为进程的最近有效采样。N/A
        表示驱动未提供采样。多个进程的百分比不能直接相加。
      </p>
    </Modal>
  );
}
function Devices({ frame, full }: { frame: Frame; full: boolean }) {
  const [current, show] = useState<string>();
  const [mode, filter] = useState("全部");
  const cards = frame.cards.filter(
    (c) =>
      mode === "全部" ||
      (mode === "高负载" ? (c.busy_pct ?? 0) >= 80 : c.busy_pct === 0),
  );
  const card = frame.cards.find((c) => c.uuid === current);
  return (
    <section>
      <div className="sectiontop">
        <h2>
          <Layers3 />
          GPU 设备 <span className="count">{frame.cards.length}</span>
        </h2>
        <div className="switch small">
          {["全部", "高负载", "零负载"].map((s) => (
            <button
              key={s}
              aria-pressed={mode === s}
              title={
                s === "高负载"
                  ? "利用率 ≥ 80%"
                  : s === "零负载"
                    ? "利用率为 0%，可能仍占用显存"
                    : "显示全部设备"
              }
              onClick={() => filter(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="grid-four">
        {cards.map((c) => (
          <GpuTile
            key={c.uuid}
            card={c}
            users={frame.users}
            open={() => show(c.uuid)}
          />
        ))}
      </div>
      {!cards.length && (
        <div className="panel empty">
          {frame.gpu_error
            ? "无法读取 NVIDIA 设备 · " + frame.gpu_error
            : frame.cards.length
              ? "没有符合筛选条件的显卡"
              : "未检测到 NVIDIA 显卡"}
        </div>
      )}
      {full &&
        cards.map((c) => (
          <section className="panel extra-card" key={c.uuid}>
            <h2>GPU {c.index} · 用户显存分配</h2>
            <div className="flex flex-wrap gap-3 mt-3">
              {owners(frame.users, c.index, "vram").map((u) => (
                <span key={u.name} className="owner">
                  <Avatar name={u.name} />
                  {u.name} · {memory(u.gpus[c.index].vram_bytes)}
                  {u.gpus[c.index].missing_vram ? "（部分）" : ""}
                </span>
              ))}
              {!c.processes.length && "无可见进程"}
            </div>
          </section>
        ))}
      {card && (
        <Detail card={card} users={frame.users} close={() => show(undefined)} />
      )}
    </section>
  );
}
function Ranking({
  frame,
  more,
  full = false,
}: {
  frame: Frame;
  more?: () => void;
  full?: boolean;
}) {
  const [{ by, ascending }, sort] = useState<{
    by: RankKey;
    ascending: boolean;
  }>({
    by: frame.cards.length ? "vram" : "cpu",
    ascending: false,
  });
  function header(key: RankKey, label: string, basis = label) {
    const active = by === key;
    const nextAscending = active ? !ascending : key === "name";
    const Icon = !active ? ArrowUpDown : ascending ? ArrowUp : ArrowDown;
    return (
      <th
        scope="col"
        aria-sort={
          active ? (ascending ? "ascending" : "descending") : undefined
        }
      >
        <button
          className="rank-sort"
          title={`按${basis}${nextAscending ? "升序" : "降序"}排列`}
          onClick={() => sort({ by: key, ascending: nextAscending })}
        >
          {label}
          <Icon size={12} aria-hidden="true" />
        </button>
      </th>
    );
  }
  const [q, search] = useState("");
  const rankLimit = useMonitor((s) => s.rankLimit);
  const limit = full ? rankLimit : 5;
  const query = q.trim().toLowerCase();
  const matches = rankingUsers(frame.users, frame.uid_min).filter((u) =>
    u.name.toLowerCase().includes(query),
  );
  const rows = rank(matches, by, ascending).slice(0, limit || undefined);
  const hasGpu = frame.cards.length > 0;
  return (
    <section className={full ? "panel ranking ranking-full" : "panel ranking"}>
      <div className="flex items-center gap-2">
        <h2>
          <UsersRound />
          用户排行
        </h2>
        <div className="flex items-center ml-auto gap-3">
          {full && (
            <select
              className="rank-limit"
              aria-label="显示人数"
              value={rankLimit}
              onChange={(e) => setRankLimit(Number(e.target.value))}
            >
              {rankLimits.map((n) => (
                <option key={n} value={n}>
                  {n ? `前 ${n} 名` : "全部用户"}
                </option>
              ))}
            </select>
          )}
          {full && (
            <label className="search">
              <Search size={15} />
              <input
                placeholder="搜索用户"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </label>
          )}
          {!full && (
            <button className="link" onClick={more}>
              全部 <ChevronRight size={14} />
            </button>
          )}
        </div>
      </div>
      <div
        className={full ? "rank-list" : undefined}
        style={
          full && limit
            ? {
                height: `min(${30 + 40 * limit}px, max(230px, 100dvh - 260px))`,
              }
            : undefined
        }
      >
        <table>
          <colgroup>
            <col style={{ width: full ? "20%" : "27%" }} />
            <col style={{ width: full ? "11%" : "14%" }} />
            <col style={{ width: full ? "17%" : "19%" }} />
            {full && <col style={{ width: "17%" }} />}
            <col style={{ width: full ? "17%" : "19%" }} />
            <col style={{ width: full ? "18%" : "21%" }} />
          </colgroup>
          <thead>
            <tr>
              {header("name", "用户", "用户名")}
              {header("processes", full ? "进程数" : "进程")}
              {header("cpu", "CPU 核数")}
              {full && header("host", "CPU 占比")}
              {header("gpu", "GPU 用量", "各进程 SM 采样之和")}
              {header("vram", full ? "显存用量" : "显存")}
            </tr>
          </thead>
          <tbody>
            {rows.map((u, i) => {
              const gpu = hasGpu ? gpuUsage(u) : null;
              return (
                <tr key={String(u.uid)}>
                  <td>
                    <div className="who">
                      <span className="ordinal">{i + 1}</span>
                      <Avatar name={u.name} />
                      <span
                        className="truncate"
                        title={
                          u.uid == null
                            ? "系统服务和无法确认归属的进程"
                            : u.name
                        }
                      >
                        {u.name}
                      </span>
                    </div>
                  </td>
                  <td>{u.process_count}</td>
                  <td>{u.cpu_cores.toFixed(2)}</td>
                  {full && <td>{u.host_pct.toFixed(2)}%</td>}
                  <td>{gpu == null ? "—" : gpu + "%"}</td>
                  <td title={u.missing_vram ? "仅包含已知显存" : undefined}>
                    {hasGpu
                      ? (u.vram_bytes / GIB).toFixed(2) +
                        " GiB" +
                        (u.missing_vram ? " *" : "")
                      : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="rank-empty help">暂无匹配的用户</p>}
      </div>
      {full && (
        <p className="help mt-4">
          进程数按可见 PID 去重。CPU 占比以整机为准。GPU 用量为各进程有效 SM
          采样之和，可超过 100%，不等同于整卡利用率。
        </p>
      )}
    </section>
  );
}
export function Dashboard({
  live,
  page,
  navigate,
}: {
  live: Live;
  page: Page;
  navigate: (page: Page) => void;
}) {
  const f = live.frame;
  if (page === "history")
    return (
      <>
        <Trends points={live.points} full />
        <p className="help">
          最长显示 24
          小时。点击图例可隐藏曲线。开启平滑时，虚线表示短暂缺测，末端圆点为最新实测值。
        </p>
      </>
    );
  if (!f)
    return (
      <section className="panel empty">
        {live.state === "connecting"
          ? "正在连接并采集首帧…"
          : live.state === "paused"
            ? "已暂停监控，点击继续开始采集"
            : "等待 SSH 连接恢复"}
      </section>
    );
  return (
    <>
      {(f.denied > 0 || f.cards.some((c) => c.errors.length)) && (
        <div className="warn">部分进程或设备数据不可用，统计可能不完整。</div>
      )}
      {page === "home" && <Summary frame={f} live={live} />}
      {page !== "users" && <Devices frame={f} full={page === "gpu"} />}
      {page === "home" && (
        <div className="bottom">
          <Trends points={live.points} />
          <Ranking frame={f} more={() => navigate("users")} />
        </div>
      )}
      {page === "users" && <Ranking frame={f} full />}
    </>
  );
}
