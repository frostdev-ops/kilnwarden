// Short sets as chips: `Chips` for any number of them (each a checkbox), `ChipChoice` for one (a radio group, for sets
// too long for a segmented bar). A chosen chip is filled and carries a check, so colour is never the only sign.
import { Check } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { PickField, cx, rovingTarget, useFieldIds, type FieldText } from "./field";

export interface ChipOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** said on hover and to screen readers */
  hint?: string;
  disabled?: boolean;
}

function ChipBody<T extends string>({ o, on }: { o: ChipOption<T>; on: boolean }) {
  return (
    <>
      <span className="kw-chip-mark" aria-hidden>{on ? <Check size={13} strokeWidth={2.5} /> : o.icon ?? null}</span>
      <span className="kw-chip-text">{o.label}</span>
    </>
  );
}

export function Chips<T extends string>({ label, value, onChange, options, hint, error, disabled, hideLabel }: FieldText & {
  value: T[]; onChange: (v: T[]) => void; options: ChipOption<T>[]; disabled?: boolean;
}) {
  const f = useFieldIds(hint, error);
  const toggle = (v: T) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <PickField label={label} hint={hint} error={error} hideLabel={hideLabel} labelId={f.labelId} hintId={f.hintId}>
      <div className="kw-chips" role="group" aria-labelledby={f.labelId} aria-describedby={f.describedBy} aria-disabled={disabled || undefined}>
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button key={o.value} type="button" role="checkbox" aria-checked={on} disabled={disabled || o.disabled} title={o.hint}
              className={cx("kw-chip", on && "on")} onClick={() => toggle(o.value)}>
              <ChipBody o={o} on={on} />
            </button>
          );
        })}
      </div>
    </PickField>
  );
}

export function ChipChoice<T extends string>({ label, value, onChange, options, hint, error, disabled, hideLabel, allowNone }: FieldText & {
  value: T | null; onChange: (v: T | null) => void; options: ChipOption<T>[]; disabled?: boolean;
  /** pressing the chosen chip again chooses none */
  allowNone?: boolean;
}) {
  const f = useFieldIds(hint, error);
  const root = useRef<HTMLDivElement>(null);
  const chosen = options.findIndex((o) => o.value === value);
  const firstEnabled = options.findIndex((o) => !o.disabled);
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
    <PickField label={label} hint={hint} error={error} hideLabel={hideLabel} labelId={f.labelId} hintId={f.hintId}>
      <div ref={root} className="kw-chips" role="radiogroup" aria-labelledby={f.labelId} aria-describedby={f.describedBy} aria-disabled={disabled || undefined} onKeyDown={onKey}>
        {options.map((o, i) => {
          const on = i === chosen;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} tabIndex={on || (chosen < 0 && i === firstEnabled) ? 0 : -1} disabled={disabled || o.disabled} title={o.hint}
              className={cx("kw-chip", on && "on")} onClick={() => { if (!on) onChange(o.value); else if (allowNone) onChange(null); }}>
              <ChipBody o={o} on={on} />
            </button>
          );
        })}
      </div>
    </PickField>
  );
}
