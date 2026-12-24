import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  History,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { Button, Modal } from "./Modal";
import { loadConfig, useMonitor } from "./store";
import { clock, type Delivery } from "./model";

type Entry = {
  id: number;
  t: number;
  host: string;
  messages: string[];
  delivery: Delivery[];
};
export function NotificationHistory({
  preferences,
}: {
  preferences: () => void;
}) {
  const { recent, settings, hosts } = useMonitor();
  const [items, setItems] = useState<Entry[]>();
  const [error, fail] = useState("");
  const [query, search] = useState("");
  const [through, confirm] = useState(0);
  useEffect(() => {
    let active = true;
    invoke<Entry[]>("notification_history")
      .then((rows) => {
        if (active) {
          setItems(rows);
          fail("");
        }
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [recent]);
  async function clear() {
    try {
      await invoke("clear_notifications", { through });
      useMonitor.setState({ recent: [] });
    } catch (e) {
      fail(String(e));
    }
    confirm(0);
  }
  const label = (r: Entry) =>
    hosts.find((h) => h.host === r.host)?.label ?? r.host;
  const rows = items?.filter((r) =>
    [label(r), r.host, ...r.messages]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <header>
        <h1>通知历史</h1>
        <Button onClick={preferences}>
          <SlidersHorizontal size={15} />
          提醒设置
        </Button>
      </header>
      <section className="panel notification-log">
        <div className="fleet-tools">
          <h2>
            <History />
            空闲记录 <span className="count">{rows?.length ?? 0}</span>
          </h2>
          <label className="search">
            <input
              placeholder="搜索服务器或 GPU 编号"
              aria-label="搜索通知"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <Button
            disabled={!items?.length}
            onClick={() => confirm(items?.[0]?.id ?? 0)}
          >
            <Trash2 size={14} />
            清空历史
          </Button>
        </div>
        <p className="help">
          {!settings.history && "已暂停记录。"}本机保留近 30 天的最新 500
          组提醒。已提交表示通道接受了请求。
        </p>
        {error && <p className="warn">{error}</p>}
        {rows?.map((r) => (
          <div key={r.id} className="log-entry">
            <div className="log-date">
              <b>{clock(r.t)}</b>
              <small>{new Date(r.t).toLocaleDateString("zh-CN")}</small>
            </div>
            <div className="min-w-0">
              <b className="flex items-center gap-2">
                <span className="truncate" title={r.host}>
                  {label(r)}
                </span>
                <span className="state idle">{r.messages.length} 张空闲</span>
              </b>
              {r.messages.map((msg, i) => (
                <div key={i}>{msg}</div>
              ))}
            </div>
            <div className="receipts">
              {!r.delivery.length
                ? "仅记录"
                : r.delivery.map((c) => (
                    <span key={c.name} className={c.error ? "failed" : ""}>
                      {c.error ? <X size={14} /> : <CheckCircle2 size={14} />}
                      {c.name}
                      {c.error ? " · " + c.error : "已提交"}
                    </span>
                  ))}
            </div>
          </div>
        ))}
        {!error && !rows?.length && (
          <div className="empty">
            {!items
              ? "读取中…"
              : items.length
                ? "没有匹配的通知"
                : "暂无通知记录"}
          </div>
        )}
      </section>
      {!!through && (
        <Modal title="清空通知历史" close={() => confirm(0)}>
          <p>
            清空所有服务器的通知记录？此操作无法撤销，不影响监控曲线和 Windows
            通知中心。
          </p>
          <div className="flex justify-end gap-2 mt-5">
            <Button onClick={() => confirm(0)}>取消</Button>
            <Button variant="danger" onClick={clear}>
              确认清空
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

type PopupData = { title: string; body: string };
export function Popup() {
  const [item, set] = useState<PopupData>();
  const advance = useRef((_open: boolean) => {});
  useEffect(() => {
    let pending = false,
      showing = false,
      again = false,
      timer = 0;
    const next = async (open = false) => {
      if (pending) {
        again = true;
        return;
      }
      clearTimeout(timer);
      pending = true;
      const data = await invoke<PopupData | null>("popup_next", { open });
      pending = false;
      showing = !!data;
      set(data ?? undefined);
      if (data) {
        const { theme } = loadConfig();
        document.documentElement.dataset.theme =
          theme === "dark" ||
          (theme !== "light" &&
            matchMedia("(prefers-color-scheme: dark)").matches)
            ? "dark"
            : "light";
        timer = window.setTimeout(() => void next(), 12000);
      } else if (again) {
        again = false;
        void next();
      }
    };
    advance.current = next;
    const refresh = () => {
      if (!showing) void next();
    };
    window.addEventListener("popup-refresh", refresh);
    refresh();
    return () => {
      clearTimeout(timer);
      window.removeEventListener("popup-refresh", refresh);
    };
  }, []);
  if (!item) return null;
  return (
    <div className="popup" key={item.title + item.body}>
      <div className="flex items-center gap-2">
        <Bell size={16} />
        Server Monitor<span className="ml-auto">GPU 空闲提醒</span>
        <button
          className="icon"
          aria-label="忽略提醒"
          onClick={() => advance.current(false)}
        >
          <X size={16} />
        </button>
      </div>
      <button className="popup-content" onClick={() => advance.current(true)}>
        <b className="flex items-center gap-1">
          <span className="truncate">{item.title}</span>
          <ArrowUpRight size={16} />
        </b>
        <span>
          {item.body.split("\n").slice(0, 2).join("\n")}
          {item.body.split("\n").length > 2 ? " …" : ""}
        </span>
      </button>
    </div>
  );
}
