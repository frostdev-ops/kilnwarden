// A panel that floats under (or, with no room, above) the control it belongs to: the list of a searchable picker, a
// time grid, a calendar. It is drawn on the body (or in the modal dialog its control is in, which screen readers keep
// to while it is open), fixed, so a dialog's or a card's scrolling never cuts it, and placed from
// the anchor's box again on every scroll, resize and change of its own size. A press outside it and its anchor closes
// it, and so does Escape, which stops there (a dialog under it stays open). It never takes the focus by itself.
import { useCallback, useEffect, useRef, type KeyboardEvent, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx, useLayout } from "./field";

export interface PopoverProps {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  placement?: "bottom-start" | "bottom-end";
  /** at least as wide as the anchor */
  matchWidth?: boolean;
  role?: string;
  id?: string;
  className?: string;
  /** the panel's name for screen readers (a dialog, a group) */
  label?: string;
  labelledBy?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  /** the panel's element, for an owner that moves the focus into it */
  panelRef?: MutableRefObject<HTMLDivElement | null>;
}

const GAP = 6;
const EDGE = 8;

/** The modal dialog `from` is in (its element with aria-modal="true"), or null. The panel of a control in a dialog is
 *  drawn inside that dialog, not on the body: while an aria-modal dialog is open, screen readers leave out everything
 *  outside it (the list a combobox points at, the time panel that has the focus). It is placed as fixed either way. */
export function modalHost(from: Node | null): HTMLElement | null {
  for (let n: Node | null = from; n; n = n.parentNode) {
    const el = n as Partial<HTMLElement>;
    if (typeof el.getAttribute === "function" && el.getAttribute("aria-modal") === "true") return n as HTMLElement;
  }
  return null;
}

export function Popover({ anchor, open, onClose, children, placement = "bottom-start", matchWidth, role, id, className, label, labelledBy, onKeyDown, panelRef }: PopoverProps) {
  const own = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const setPanel = useCallback((el: HTMLDivElement | null) => {
    own.current = el;
    if (panelRef) panelRef.current = el;
  }, [panelRef]);

  useLayout(() => {
    if (!open) return;
    const el = own.current;
    const a = anchor.current;
    if (!el || !a) return;
    const place = () => {
      const r = a.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = window.innerHeight;
      el.style.maxWidth = `${Math.max(120, vw - 2 * EDGE)}px`;
      el.style.minWidth = matchWidth ? `${Math.min(r.width, vw - 2 * EDGE)}px` : "";
      el.style.maxHeight = "";
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const below = vh - r.bottom - GAP - EDGE;
      const above = r.top - GAP - EDGE;
      const up = h > below && above > below;
      const room = Math.max(120, up ? above : below);
      if (h > room) el.style.maxHeight = `${room}px`;
      const shown = Math.min(h, room);
      const left = placement === "bottom-end" ? r.right - w : r.left;
      el.style.left = `${Math.round(Math.max(EDGE, Math.min(left, vw - w - EDGE)))}px`;
      el.style.top = `${Math.round(up ? r.top - GAP - shown : r.bottom + GAP)}px`;
      el.dataset.side = up ? "top" : "bottom";
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(el);
    ro?.observe(a);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      ro?.disconnect();
    };
  }, [open, placement, matchWidth, anchor]);

  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (own.current?.contains(t) || anchor.current?.contains(t))) return;
      close.current();
    };
    // in the capture phase, before a dialog's own Escape (and before React): the key closes this panel and goes no further
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, anchor]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div ref={setPanel} id={id} role={role} aria-label={label} aria-labelledby={labelledBy}
      className={cx("kw-pop", className)} onKeyDown={onKeyDown}>
      {children}
    </div>,
    modalHost(anchor.current) ?? document.body,
  );
}
