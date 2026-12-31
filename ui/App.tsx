import { useCallback, useState, useEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  Plus,
  Sun,
  Moon,
  Monitor,
  Server,
  Ellipsis,
  Pause,
  Play,
  RefreshCw,
  Clock3,
  Trash2,
  ChevronDown,
  ServerCog,
  X,
  Info,
  Bell,
  BellOff,
} from "lucide-react";
import {
  useMonitor,
  setTheme,
  setHostOrder,
  select,
  save,
  remove,
  reconnect,
  notify,
} from "./store";
import { useReorder } from "./useReorder";
import { ServerMenu, type MenuTarget } from "./ServerMenu";
import { Navigation } from "./Navigation";
import { Dashboard } from "./Dashboard";
import { NotificationHistory } from "./Notifications";
import { Fleet, Preferences } from "./Fleet";
import { Button, Modal } from "./Modal";
import { realtime, clock, isFresh, type Host, type NavKey } from "./model";
import { About, SetupSteps } from "./About";
import { connectionHint } from "./release";
import logo from "../logo.svg";

const status = {
  stale: "采样过期",
  online: "在线",
  connecting: "连接中",
  paused: "已暂停",
  retry: "连接异常",
};
const intervals = [1, 2, 5, 10];
function useSshAliases(enabled: boolean) {
  const [aliases, setAliases] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || !isTauri()) return;
    let closed = false;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const next = await invoke<string[]>("ssh_aliases");
        if (closed) return;
        setAliases((prev) =>
          prev.length === next.length && prev.every((a, i) => a === next[i])
            ? prev
            : next,
        );
        setFailed(false);
      } catch {
        if (!closed) setFailed(true);
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    window.addEventListener("focus", refresh);
    return () => {
      closed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled]);
  return { aliases, failed };
}

function Editor({
  old,
  close,
  removing = false,
}: {
  old?: Host;
  close: () => void;
  removing?: boolean;
}) {
  const [name, setName] = useState(old?.label || "");
  const [dest, setDest] = useState(old?.host || "");
  const [interval, delay] = useState(old?.interval || 2);
  const [confirm, ask] = useState(removing);
  const { aliases, failed } = useSshAliases(!confirm);
  const [error, fail] = useState("");
  const [busy, run] = useState(false);
  const changed = old && dest.trim() !== old.host;
  return (
    <Modal
      close={close}
      title={confirm ? "移除服务器" : old ? "管理服务器" : "添加服务器"}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          run(true);
          try {
            if (confirm && old) await remove(old.host);
            else
              await save(
                {
                  host: dest.trim(),
                  label: name.trim() || dest.trim(),
                  interval,
                  paused: old?.paused ?? false,
                },
                old,
              );
            close();
          } catch (e) {
            fail(String(e));
            run(false);
          }
        }}
      >
        {confirm ? (
          <p>
            移除「{old?.label}
            」并清除本机保存的该服务器历史？远端文件不会受到影响。
          </p>
        ) : (
          <>
            <label className="field">
              SSH 地址
              <input
                required
                maxLength={240}
                value={dest}
                onChange={(e) => setDest(e.target.value)}
                placeholder="SSH 别名或 user@host"
                list="aliases"
              />
            </label>
            <datalist id="aliases">
              {aliases.map((a) => (
                <option value={a} key={a} />
              ))}
            </datalist>
            {failed && (
              <p className="warn" role="status">
                暂时无法读取 .ssh/config，正在重试。仍可手动输入 SSH 地址。
              </p>
            )}
            <p className="help">
              复用 Windows OpenSSH 配置。请先在终端验证主机指纹，并配置密钥或
              ssh-agent 登录。
            </p>
            <label className="field">
              显示名称
              <input
                maxLength={48}
                placeholder="默认使用 SSH 地址"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field">
              采样间隔
              <select
                value={interval}
                onChange={(e) => delay(Number(e.target.value))}
              >
                {intervals.map((n) => (
                  <option key={n} value={n}>
                    {n} 秒
                  </option>
                ))}
              </select>
            </label>
            {changed && (
              <p className="warn">更换 SSH 地址后将清除原地址的本地历史。</p>
            )}
          </>
        )}
        {error && <p className="warn">{error}</p>}
        <div className="flex items-center gap-3 mt-6">
          {old && !confirm && (
            <button type="button" className="delete" onClick={() => ask(true)}>
              <Trash2 size={15} />
              移除
            </button>
          )}
          <Button
            type="button"
            className="ml-auto"
            onClick={() => (confirm && !removing ? ask(false) : close())}
          >
            取消
          </Button>
          <Button
            type="submit"
            disabled={busy}
            variant={confirm ? "danger" : "primary"}
          >
            {confirm ? "确认移除" : old ? "保存" : "添加并连接"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function App() {
  const { hosts, selected, live, theme, ready, notice, settings } =
    useMonitor();
  const sort = useReorder(hosts, setHostOrder);
  const [page, navigate] = useState<NavKey>("home");
  const [about, setAbout] = useState(false);
  const [preferences, showPreferences] = useState(false);
  const [edit, editor] = useState<Host | "add">();
  const [menu, setMenu] = useState<MenuTarget>();
  const dismiss = useCallback(() => setMenu(undefined), []);
  const [removing, setRemoving] = useState(false);
  const pane = useRef<HTMLElement>(null);
  const current = hosts.find((x) => x.host === selected);
  const data = live[selected];
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 2000);
    return () => window.clearInterval(timer);
  }, []);
  const now = Date.now();
  function connection(h: Host) {
    const d = live[h.host];
    return d?.state === "online" && !isFresh(h, d, now)
      ? "stale"
      : (d?.state ?? "connecting");
  }
  const state = current ? connection(current) : "connecting";
  const online = hosts.filter((h) => connection(h) === "online").length;
  useEffect(() => {
    pane.current?.scrollTo(0, 0);
  }, [page, selected]);
  return (
    <div className="shell">
      <aside>
        <button
          className="brand"
          title="关于 Server Monitor"
          aria-label="关于 Server Monitor"
          onClick={() => setAbout(true)}
        >
          <img src={logo} alt="" width={32} />
          Server Monitor
          <Info className="ml-auto" size={16} />
        </button>
        <Navigation page={page} navigate={navigate} />
        <div className="servers-title">
          <span>服务器</span>
          <span className="count">
            {online}/{hosts.length}
          </span>
          <button
            className="icon ml-auto"
            title="添加服务器"
            aria-label="新建服务器"
            onClick={() => editor("add")}
          >
            <Plus size={17} />
          </button>
        </div>
        <div className={sort.dragging ? "servers reordering" : "servers"}>
          {hosts.map((h, index) => (
            <div
              {...sort.row(index)}
              data-menu={menu?.host.host === h.host || undefined}
              onContextMenu={(e) => {
                e.preventDefault();
                if (sort.dragging) return;
                const trigger = e.currentTarget.querySelector("button")!;
                const box = trigger.getBoundingClientRect();
                const keyboard = e.clientX === 0 && e.clientY === 0;
                setMenu({
                  host: h,
                  trigger,
                  x: keyboard ? box.left + 16 : e.clientX,
                  y: keyboard ? box.bottom : e.clientY,
                });
              }}
              className={
                "server " +
                (h.host === selected && page !== "fleet" && page !== "alerts"
                  ? "selected"
                  : "")
              }
              key={h.host}
            >
              <button
                className="host"
                aria-haspopup="menu"
                aria-expanded={menu?.host.host === h.host}
                title={
                  h.host +
                  " · " +
                  status[connection(h)] +
                  (hosts.length > 1
                    ? " · 拖动排序，或按 Alt + ↑ / ↓ 调整位置"
                    : "")
                }
                {...sort.handle(index, () => {
                  select(h.host);
                  if (page === "fleet" || page === "alerts") navigate("home");
                })}
              >
                <span className={"dot " + connection(h)} />
                <span className="truncate">{h.label}</span>
              </button>
              <button
                className="icon edit"
                aria-label={"管理 " + h.label}
                onClick={() => editor(h)}
              >
                <Ellipsis size={17} />
              </button>
            </div>
          ))}
          <button className="add" onClick={() => editor("add")}>
            <Plus size={16} />
            添加服务器
          </button>
        </div>
        <div className="sidefoot">
          <button
            className="navitem preferences"
            onClick={() => showPreferences(true)}
          >
            {realtime(settings) ? <Bell size={17} /> : <BellOff size={17} />}
            通知与托盘
          </button>
          <div className="switch theme">
            {(
              [
                ["light", Sun, "浅色"],
                ["dark", Moon, "深色"],
                ["system", Monitor, "系统"],
              ] as const
            ).map(([id, I, t]) => (
              <button
                key={id}
                aria-pressed={theme === id}
                onClick={() => setTheme(id)}
                title={t}
              >
                <I size={14} />
                {t}
              </button>
            ))}
          </div>
        </div>
      </aside>
      <main ref={pane}>
        {notice && (
          <div className="warn flex justify-between">
            {notice}
            <button onClick={() => notify("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {page === "alerts" ? (
          <NotificationHistory preferences={() => showPreferences(true)} />
        ) : page === "fleet" ? (
          <Fleet
            now={now}
            open={(host) => {
              select(host);
              navigate("gpu");
            }}
            preferences={() => showPreferences(true)}
          />
        ) : current ? (
          <>
            <header>
              <div className="flex items-center gap-3 min-w-0">
                <h1 title={current.host} className="truncate">
                  {current.label}
                </h1>
                <span className={"badge " + state}>
                  <i className={"dot " + state} />
                  {status[state]}
                </span>
              </div>
              <div className="controls">
                {data?.point && (
                  <span className="updated">更新于 {clock(data.point.t)}</span>
                )}
                <label className="interval">
                  <Clock3 size={15} />
                  <span>{current.interval} 秒</span>
                  <ChevronDown size={13} />
                  <select
                    aria-label="采样间隔"
                    value={current.interval}
                    onChange={(e) =>
                      void save(
                        { ...current, interval: Number(e.target.value) },
                        current,
                      )
                    }
                  >
                    {intervals.map((n) => (
                      <option key={n} value={n}>
                        {n} 秒
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  onClick={() =>
                    void save({ ...current, paused: !current.paused }, current)
                  }
                >
                  {current.paused ? <Play size={15} /> : <Pause size={15} />}
                  {current.paused ? "继续" : "暂停"}
                </Button>
                <Button
                  title="管理服务器"
                  aria-label="管理服务器"
                  className="settings"
                  onClick={() => editor(current)}
                >
                  <ServerCog size={17} />
                </Button>
              </div>
            </header>
            {data?.error && (
              <div className="warn flex items-center justify-between gap-3">
                <div className="min-w-0">
                  SSH 连接失败，15 秒后重试。{connectionHint(data.error)}
                  <details className="ssh-details">
                    <summary>错误详情</summary>
                    {data.error}
                  </details>
                </div>
                <Button onClick={() => reconnect(current)}>
                  <RefreshCw size={14} />
                  重连
                </Button>
              </div>
            )}
            {data?.warning && (
              <div className="warn">历史保存失败 · {data.warning}</div>
            )}
            {data && (
              <Dashboard
                key={selected}
                live={data}
                page={page}
                navigate={navigate}
              />
            )}
          </>
        ) : (
          ready && (
            <section className="welcome">
              <div className="welcomeicon">
                <Server size={34} />
              </div>
              <h1>连接第一台服务器</h1>
              <SetupSteps />
              <Button variant="primary" onClick={() => editor("add")}>
                <Plus size={17} />
                添加服务器
              </Button>
            </section>
          )
        )}
      </main>
      {menu && (
        <ServerMenu
          target={menu}
          dismiss={dismiss}
          edit={() => editor(menu.host)}
          remove={() => {
            setRemoving(true);
            editor(menu.host);
          }}
        />
      )}
      {about && <About close={() => setAbout(false)} />}
      {preferences && <Preferences close={() => showPreferences(false)} />}
      {edit && (
        <Editor
          old={edit === "add" ? undefined : edit}
          removing={removing}
          close={() => {
            editor(undefined);
            setRemoving(false);
          }}
        />
      )}
    </div>
  );
}
