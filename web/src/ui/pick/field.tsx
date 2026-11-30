// The frame every picker stands in: its label, the control, and the hint or the error under it (the same classes as
// the app's text fields, so a picker lines up with them in a form). Controls made of several parts (a group of
// buttons) are named by the label's id; single inputs by `htmlFor`.
import { useEffect, useId, useLayoutEffect, type KeyboardEvent, type ReactNode } from "react";

/** useLayoutEffect in a browser; a plain effect where there is no document (the unit tests' static renders). */
export const useLayout = typeof document === "undefined" ? useEffect : useLayoutEffect;

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export interface FieldText {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** the label is there for screen readers only */
  hideLabel?: boolean;
}

/** The ids of a field's parts. `describedBy` is the hint's (or the error's) id when there is one. */
export function useFieldIds(hint: ReactNode, error: ReactNode) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  return { id, labelId, hintId, describedBy: error || hint ? hintId : undefined };
}

export function PickField({ label, hint, error, hideLabel, labelId, htmlFor, hintId, children, className }: FieldText & {
  labelId: string; htmlFor?: string; hintId: string; children: ReactNode; className?: string;
}) {
  const cls = cx("k-label", hideLabel && "k-sr-only");
  return (
    <div className={cx("k-field", "kw-field", className)}>
      <div className={cx("k-field-head", hideLabel && "kw-field-head-hidden")}>
        {htmlFor ? <label className={cls} id={labelId} htmlFor={htmlFor}>{label}</label> : <span className={cls} id={labelId}>{label}</span>}
      </div>
      {children}
      {error ? <div className="k-error-text" id={hintId} role="alert">{error}</div> : hint ? <div className="k-hint" id={hintId}>{hint}</div> : null}
    </div>
  );
}

/** Arrow keys among the enabled buttons of a group (a radio group, a grid of them): which one the key leads to, or
 *  null when the key is not one of them. `columns` makes Up and Down move by rows. */
export function rovingTarget(key: string, index: number, count: number, columns = 0): number | null {
  if (count <= 0) return null;
  const wrap = (i: number) => (i + count) % count;
  switch (key) {
    case "ArrowRight": return wrap(index + 1);
    case "ArrowLeft": return wrap(index - 1);
    case "ArrowDown": return columns ? (index + columns < count ? index + columns : index) : wrap(index + 1);
    case "ArrowUp": return columns ? (index - columns >= 0 ? index - columns : index) : wrap(index - 1);
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}

/** Keeps Tab inside `root` (a popover with its own controls): from the last one it goes to the first, and back. */
export function keepTabInside(e: KeyboardEvent<HTMLElement>, root: HTMLElement | null) {
  if (e.key !== "Tab" || !root) return;
  const stops = [...root.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [tabindex]")].filter((el) => el.tabIndex >= 0);
  if (!stops.length) return;
  const first = stops[0], last = stops[stops.length - 1];
  const at = document.activeElement;
  if (e.shiftKey && (at === first || !root.contains(at))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
}
