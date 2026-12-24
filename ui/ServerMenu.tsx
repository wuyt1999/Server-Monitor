import { useLayoutEffect, useRef } from "react";
import { Pause, Play, RefreshCw, Pencil, Trash2 } from "lucide-react";
import type { Host } from "./model";
import { notify, save, reconnect } from "./store";

export type MenuTarget = {
  host: Host;
  x: number;
  y: number;
  trigger: HTMLElement;
};

export function ServerMenu({
  target,
  dismiss,
  edit,
  remove,
}: {
  target: MenuTarget;
  dismiss: () => void;
  edit: () => void;
  remove: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const { host, trigger } = target;
  useLayoutEffect(() => {
    const el = menu.current!;
    el.style.left =
      Math.max(6, Math.min(target.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top =
      Math.max(6, Math.min(target.y, innerHeight - el.offsetHeight - 6)) + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
    function outside(e: Event) {
      if (!el.contains(e.target as Node)) dismiss();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [target, dismiss]);
  function close() {
    trigger.focus({ preventScroll: true });
    dismiss();
  }
  const actions = [
    {
      label: host.paused ? "继续监控" : "暂停监控",
      Icon: host.paused ? Play : Pause,
      run: () => save({ ...host, paused: !host.paused }, host),
    },
    { label: "重新连接", Icon: RefreshCw, run: () => reconnect(host) },
    { label: "编辑服务器", Icon: Pencil, run: edit },
    { label: "移除服务器", Icon: Trash2, run: remove },
  ];
  return (
    <div
      role="menu"
      ref={menu}
      className="server-menu"
      aria-label={host.label + " 操作"}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          close();
          return;
        }
        const items = Array.from(e.currentTarget.querySelectorAll("button"));
        const index = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next = (
          {
            ArrowDown: index + 1,
            ArrowUp: index - 1,
            Home: 0,
            End: items.length - 1,
          } as Record<string, number>
        )[e.key];
        if (next != null) {
          e.preventDefault();
          items[(next + items.length) % items.length].focus();
        }
      }}
    >
      <div className="truncate" title={host.host}>
        {host.label}
      </div>
      {actions.map(({ Icon, label, run }) => (
        <button
          type="button"
          key={label}
          role="menuitem"
          tabIndex={-1}
          onClick={async () => {
            close();
            try {
              await run();
            } catch (e) {
              notify(String(e));
            }
          }}
        >
          <Icon size={15} />
          {label}
        </button>
      ))}
    </div>
  );
}
