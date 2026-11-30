// One of a few choices, all of them in sight (in place of a select): a radio group drawn as one bar with a thumb that
// slides to the chosen one. The arrow keys move and choose, Home and End go to the ends. When the bar does not fit its
// place it wraps to more rows; then there is no thumb and the chosen one is filled.
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PickField, cx, rovingTarget, useFieldIds, useLayout, type FieldText } from "./field";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (v: T) => void;
  options: SegmentOption<T>[];
  disabled?: boolean;
  size?: "s" | "m";
  /** as wide as its place, the options sharing it evenly */
  full?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
  describedBy?: string;
  invalid?: boolean;
}

/** The bar alone, named by `labelledBy` or `ariaLabel` (inside another picker's frame). */
export function SegmentedControl<T extends string>({ value, onChange, options, disabled, size = "m", full, labelledBy, ariaLabel, describedBy, invalid }: SegmentedControlProps<T>) {
  const root = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const [wrapped, setWrapped] = useState(false);
  const placed = useRef(false);
  const chosen = options.findIndex((o) => o.value === value);
  const shape = options.map((o) => o.value).join("\n");
  const firstEnabled = options.findIndex((o) => !o.disabled);

  useLayout(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const buttons = [...el.querySelectorAll<HTMLElement>(":scope > [role=radio]")];
      const isWrapped = buttons.some((b) => b.offsetTop !== buttons[0].offsetTop);
      setWrapped(isWrapped);
      const on = buttons[chosen];
      const t = thumb.current;
      if (!t) return;
      if (!on || isWrapped) { t.style.opacity = "0"; placed.current = false; return; }
      // the first time it is put in its place it is simply there; after that it slides
      if (!placed.current) t.style.transition = "none";
      t.style.opacity = "1";
      t.style.width = `${on.offsetWidth}px`;
      t.style.height = `${on.offsetHeight}px`;
      t.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
      if (!placed.current) {
        void t.offsetWidth; // the place is taken before the transition is back
        t.style.transition = "";
        placed.current = true;
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chosen, shape, size, full]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = options.map((o, i) => ({ o, i })).filter((x) => !x.o.disabled);
    const at = enabled.findIndex((x) => x.i === (chosen >= 0 ? chosen : firstEnabled));
    const to = rovingTarget(e.key, Math.max(0, at), enabled.length);
    if (to === null || disabled) return;
    e.preventDefault();
    const next = enabled[to];
    if (next.o.value !== value) onChange(next.o.value);
    root.current?.querySelectorAll<HTMLElement>(":scope > [role=radio]")[next.i]?.focus();
  };

  return (
    <div ref={root} className={cx("kw-seg", size === "s" && "kw-seg-s", full && "kw-seg-full", wrapped && "kw-seg-wrapped", invalid && "invalid")} role="radiogroup"
      aria-labelledby={labelledBy} aria-label={ariaLabel} aria-describedby={describedBy} aria-disabled={disabled || undefined} aria-invalid={invalid || undefined} onKeyDown={onKey}>
      <span ref={thumb} className="kw-seg-thumb" aria-hidden />
      {options.map((o, i) => {
        const on = i === chosen;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} tabIndex={on || (chosen < 0 && i === firstEnabled) ? 0 : -1} disabled={disabled || o.disabled} title={o.title}
            className={cx("kw-seg-opt", on && "on")} onClick={() => { if (!on) onChange(o.value); }}>
            {o.icon && <span className="kw-seg-icon" aria-hidden>{o.icon}</span>}
            <span className="kw-seg-text">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({ label, hint, error, hideLabel, ...rest }: FieldText & Omit<SegmentedControlProps<T>, "labelledBy" | "ariaLabel" | "describedBy" | "invalid">) {
  const f = useFieldIds(hint, error);
  return (
    <PickField label={label} hint={hint} error={error} hideLabel={hideLabel} labelId={f.labelId} hintId={f.hintId}>
      <SegmentedControl {...rest} labelledBy={f.labelId} describedBy={f.describedBy} invalid={!!error} />
    </PickField>
  );
}
