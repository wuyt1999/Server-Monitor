import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { moveItem } from "./model";

type Position = { from: number; to: number; shift: number; stride: number };
type Press = {
  id: number;
  y: number;
  startY: number;
  startScroll: number;
  list: HTMLElement;
  from: number;
  stride: number;
  to: number;
  frame?: number;
};

// Keep the list stable during a drag. Only commit the new order on release.
export function useReorder<T>(items: T[], save: (items: T[]) => void) {
  const press = useRef<Press | null>(null);
  const suppressClick = useRef(false);
  const [drag, showDrag] = useState<Position | null>(null);
  const enabled = items.length > 1;
  function stop() {
    if (press.current?.frame != null) cancelAnimationFrame(press.current.frame);
    press.current = null;
  }
  useEffect(() => stop, []);
  function cancel() {
    stop();
    showDrag(null);
  }
  function preview(p: Press) {
    const { from, stride, list } = p;
    const delta = p.y - p.startY + list.scrollTop - p.startScroll;
    const shift = Math.max(
      -from * stride,
      Math.min(delta, (items.length - 1 - from) * stride),
    );
    p.to = from + Math.round(shift / stride);
    showDrag({ from, to: p.to, shift, stride });
  }
  function scroll(p: Press) {
    p.frame = undefined;
    if (press.current !== p || p.list.scrollHeight <= p.list.clientHeight)
      return;
    const rect = p.list.getBoundingClientRect();
    const edge = Math.min(28, rect.height / 4);
    const speed = p.y < rect.top + edge ? -6 : p.y > rect.bottom - edge ? 6 : 0;
    if (!speed) return;
    const before = p.list.scrollTop;
    p.list.scrollTop += speed;
    if (before !== p.list.scrollTop) {
      preview(p);
      p.frame = requestAnimationFrame(() => scroll(p));
    }
  }
  function row(index: number) {
    let offset = 0;
    if (drag) {
      const { from, to, shift, stride } = drag;
      if (index === from) offset = shift;
      else if (index > from && index <= to) offset = -stride;
      else if (index < from && index >= to) offset = stride;
    }
    return {
      "data-sortable": enabled || undefined,
      "data-dragging": drag?.from === index || undefined,
      style: { transform: offset ? "translateY(" + offset + "px)" : undefined },
    };
  }
  function handle(
    index: number,
    activate: () => void,
  ): ButtonHTMLAttributes<HTMLButtonElement> {
    return {
      "aria-keyshortcuts": enabled ? "Alt+ArrowUp Alt+ArrowDown" : undefined,
      onPointerDown(e) {
        if (!e.isPrimary || e.button !== 0) return;
        suppressClick.current = false;
        if (!enabled) return;
        const button = e.currentTarget;
        const list = button.closest("[data-sortable]")!.parentElement!;
        const rows = list.children;
        const stride =
          rows[1].getBoundingClientRect().top -
          rows[0].getBoundingClientRect().top;
        if (stride <= 0) return;
        press.current = {
          id: e.pointerId,
          startY: e.clientY,
          y: e.clientY,
          from: index,
          to: index,
          list,
          stride,
          startScroll: list.scrollTop,
        };
        button.setPointerCapture(e.pointerId);
      },
      onPointerMove(e) {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        if (!suppressClick.current && Math.abs(e.clientY - p.startY) < 5)
          return;
        suppressClick.current = true;
        p.y = e.clientY;
        preview(p);
        if (p.frame == null) p.frame = requestAnimationFrame(() => scroll(p));
      },
      onPointerUp(e) {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        const rect = p.list.getBoundingClientRect();
        if (
          p.from !== p.to &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right
        )
          save(moveItem(items, p.from, p.to));
        cancel();
      },
      onLostPointerCapture: cancel,
      onPointerCancel: cancel,
      onKeyDown(e) {
        if (e.key === "Escape") {
          cancel();
          return;
        }
        if (
          enabled &&
          e.altKey &&
          (e.key === "ArrowUp" || e.key === "ArrowDown")
        ) {
          e.preventDefault();
          const to = index + (e.key === "ArrowUp" ? -1 : 1);
          if (to >= 0 && to < items.length) {
            save(moveItem(items, index, to));
            const button = e.currentTarget;
            requestAnimationFrame(() =>
              button.scrollIntoView({ block: "nearest" }),
            );
          }
        }
      },
      onClick(e) {
        if (e.detail === 0 || !suppressClick.current) activate();
      },
    };
  }
  return { row, handle, dragging: !!drag };
}
