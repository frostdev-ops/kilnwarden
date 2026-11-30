// A dangerous action, confirmed by holding its button instead of typing a word: a fill runs across the button while
// it is held (pointer, Space or Enter) and the action happens when it is full. Let go early and nothing happens but a
// line that says to keep holding. Whoever cannot hold (a screen reader, a switch) presses it once, which arms it for
// five seconds ("Press again to confirm"), and once more; a screen reader is told so before the first press. The
// states are hold.ts's.
// A press that wanders (a finger that scrolls the dialog, a pointer dragged off the button) is no press: a hold lets
// go, and the second press of an armed button only counts when it is let go where it began. The button leaves the
// page free to scroll under a finger, and a long press opens no menu.
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { cx } from "./field";
import { ARMED_MS, HOLD_IDLE, holdProgress, holdStep, holdStrayed, type HoldEvent, type HoldState } from "./hold";

export interface HoldToConfirmProps {
  /** the button's words: say that it is held ("Hold to delete") */
  children: ReactNode;
  onConfirm: () => void;
  kind?: "danger" | "primary";
  holdMs?: number;
  disabled?: boolean;
  busy?: boolean;
  /** a line under the button */
  hint?: string;
}

/** A pointer's press on the button: where it began, and whether it is an armed button's second press. */
interface Press { id: number; x: number; y: number; second: boolean }

export function HoldToConfirm({ children, onConfirm, kind = "danger", holdMs = 900, disabled, busy, hint }: HoldToConfirmProps) {
  const [state, setState] = useState<HoldState>(HOLD_IDLE);
  const at = useRef(state);
  const button = useRef<HTMLButtonElement>(null);
  const frame = useRef(0);
  const armed = useRef<ReturnType<typeof setTimeout> | null>(null);
  const press = useRef<Press | null>(null);
  const confirm = useRef(onConfirm);
  confirm.current = onConfirm;
  const off = disabled || busy;
  const howId = useId();

  const fill = (p: number) => button.current?.style.setProperty("--kw-hold", String(p));
  const send = (event: HoldEvent) => {
    const r = holdStep(at.current, event);
    if (r.state !== at.current) {
      at.current = r.state;
      setState(r.state);
    }
    if (r.state.phase !== "holding") {
      cancelAnimationFrame(frame.current);
      fill(0);
    }
    if (armed.current && r.state.phase !== "armed") { clearTimeout(armed.current); armed.current = null; }
    if (r.state.phase === "armed" && !armed.current) armed.current = setTimeout(() => { armed.current = null; send({ type: "timeout", at: at.current.since + ARMED_MS }); }, ARMED_MS);
    if (r.confirm) confirm.current();
  };
  const run = () => {
    const now = performance.now();
    fill(holdProgress(at.current, now, holdMs));
    send({ type: "tick", at: now, holdMs });
    if (at.current.phase === "holding") frame.current = requestAnimationFrame(run);
  };
  const down = () => {
    if (off || at.current.phase !== "idle") return;
    send({ type: "down", at: performance.now() });
    frame.current = requestAnimationFrame(run);
  };
  const up = () => send({ type: "up", at: performance.now(), holdMs });
  /** The pointer's press has become a scroll or a drag away: a hold lets go, a second press no longer counts. */
  const stray = () => {
    press.current = null;
    if (at.current.phase === "holding") send({ type: "cancel" });
  };
  const mine = (e: PointerEvent<HTMLButtonElement>) => press.current !== null && press.current.id === e.pointerId;
  const cancel = () => {
    press.current = null;
    send({ type: "cancel" });
  };
  useEffect(() => {
    // Keyboard focus can stay on the button while the window loses the release event.
    window.addEventListener("blur", cancel);
    const hidden = () => { if (document.hidden) cancel(); };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hidden);
      cancelAnimationFrame(frame.current);
      if (armed.current) clearTimeout(armed.current);
    };
  }, []);
  // a button switched off in the middle of a hold lets go
  useEffect(() => { if (off) cancel(); }, [off]); // eslint-disable-line react-hooks/exhaustive-deps

  const note = state.note === "keep" ? "Keep holding to confirm" : state.note === "again" ? "Press again to confirm (within 5 seconds), or hold" : "";
  return (
    <span className="kw-hold-wrap">
      <button ref={button} type="button" disabled={off} aria-busy={busy || undefined} aria-describedby={howId}
        className={cx("k-btn", kind === "danger" ? "k-btn-danger" : "k-btn-primary", "kw-hold", state.phase === "holding" && "holding", state.phase === "armed" && "armed")}
        onPointerDown={(e) => {
          // the main button only; a Ctrl-click is the Mac's right click (its menu would swallow the release)
          if (e.pointerType === "mouse" && (e.button !== 0 || e.ctrlKey)) return;
          if (off) return;
          const phase = at.current.phase;
          if (phase === "holding") return;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the press still counts without the capture */ }
          press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, second: phase === "armed" };
          // an armed button takes this press as its second one when it is let go (a swipe that starts here is no press)
          if (phase === "idle") down();
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p || p.id !== e.pointerId) return;
          if (holdStrayed(p, { x: e.clientX, y: e.clientY }, e.currentTarget.getBoundingClientRect())) stray();
        }}
        onPointerUp={(e) => {
          if (!mine(e)) return;
          const second = press.current!.second;
          press.current = null;
          if (second) send({ type: "click", at: performance.now() }); else up();
        }}
        onPointerCancel={(e) => { if (mine(e) || at.current.phase === "holding") stray(); }}
        onLostPointerCapture={(e) => { if (mine(e)) stray(); }}
        // no long-press menu (a phone's) and no context menu over a hold
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key !== " " && e.key !== "Enter") return;
          e.preventDefault(); // no click from the key: the hold is the press
          if (e.repeat) return;
          // an armed button takes the key as its second press
          if (at.current.phase === "armed") send({ type: "click", at: performance.now() }); else down();
        }}
        onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); up(); } }}
        onBlur={cancel}
        // a click no pointer or key of ours made (a screen reader's, a switch's): the first arms, the second confirms.
        // A pointer's own click (detail 1 or more) is the tail of a press handled above.
        onClick={(e) => { if (e.detail === 0) send({ type: "click", at: performance.now() }); }}>
        <span className="kw-hold-fill" aria-hidden />
        {busy && <span className="k-spin kw-hold-spin" aria-hidden />}
        <span className="kw-hold-text">{state.phase === "armed" ? "Press again to confirm" : children}</span>
      </button>
      <span id={howId} className="k-sr-only">Hold it, or press it twice, to confirm.</span>
      <span className="kw-hold-note k-hint" role="status">{note || hint || ""}</span>
    </span>
  );
}
