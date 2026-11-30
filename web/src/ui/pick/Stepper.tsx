// An amount: a number between a less and a more button, with its unit beside it and, where there are usual values, a
// row of them to press. The number can still be typed (what is typed stays while it is not a number; a number in the
// range goes out at once; leaving the box puts it back inside the range). Arrow keys step, Page Up and Down step by
// ten, Home and End go to the ends; the buttons repeat while they are held.
import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { PickField, cx, useFieldIds, type FieldText } from "./field";
import { clamp, clampStep, rangeError } from "./numbers";

export interface StepperControlProps {
  id?: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  width?: "s" | "m";
  labelledBy?: string;
  ariaLabel?: string;
  describedBy?: string;
  /** the control tells its frame whether what is typed is a number in the range */
  onValidity?: (bad: boolean) => void;
  invalid?: boolean;
  /** nothing is set yet: `value` is only a stand-in (a default, the least), so a number typed or stepped to goes out
   *  even when it is that same number; leaving the box untouched sends nothing */
  unset?: boolean;
  /** A command form validates its actual text, including an omitted or invalid argument. */
  draft?: { text: string; onChange: (text: string) => void };
}

const HOLD_DELAY = 400;
const HOLD_EVERY = 60;

/** The number and its two buttons alone (inside another picker's frame). */
export function StepperControl({ id, value, onChange, min, max, step = 1, unit, disabled, width = "m", labelledBy, ariaLabel, describedBy, onValidity, invalid, unset, draft }: StepperControlProps) {
  const [localText, setText] = useState(String(value));
  const text = draft?.text ?? localText;
  // the value as the buttons see it while one is held (the parent's new value may not be back yet)
  const live = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const range = { min, max, step };
  useEffect(() => {
    live.current = value;
    if (!draft && (Number(text) !== value || text.trim() === "")) setText(String(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the value comes from outside
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const n = Number(text);
  const bad = text.trim() === "" ? !(draft && unset) : !Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max);
  const told = useRef<boolean | null>(null);
  useEffect(() => {
    if (told.current === bad) return;
    told.current = bad;
    onValidity?.(bad);
  });

  const put = (v: number) => {
    live.current = v;
    if (!draft) setText(String(v));
    if (draft || v !== value || unset) onChange(v);
  };
  /** One step; false when it went nowhere (the end of the range), which stops a held button. */
  const stepBy = (delta: number) => {
    const from = Number.isFinite(live.current) ? live.current : min ?? 0;
    const to = clampStep(from, delta, range);
    put(to);
    return to !== from;
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const hold = (delta: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault(); // the number keeps the focus
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still steps once */ }
    stepBy(delta);
    // repeats while held, until the end of the range (a button switched off there may never hear the release)
    const again = () => {
      timer.current = stepBy(delta) ? setTimeout(again, HOLD_EVERY) : null;
    };
    stop();
    timer.current = setTimeout(again, HOLD_DELAY);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    const delta = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : 0;
    if (delta) {
      e.preventDefault();
      live.current = bad ? clamp(Number.isFinite(n) ? n : value, range) : n;
      stepBy(delta);
    } else if (e.key === "Home" && min !== undefined && max !== undefined) { e.preventDefault(); put(min); }
    else if (e.key === "End" && min !== undefined && max !== undefined) { e.preventDefault(); put(max); }
  };
  const side = (delta: number, name: string, icon: ReactNode, atEnd: boolean) => (
    <button type="button" className="kw-step-btn" aria-label={name} tabIndex={-1} disabled={disabled || atEnd}
      onPointerDown={hold(delta)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      // a click that no pointer made (a screen reader's, a switch's) steps once; a pointer's click was the press above
      onClick={(e) => { if (e.detail === 0) stepBy(delta); }}>
      {icon}
    </button>
  );
  const decimal = step < 1 || !Number.isInteger(step);
  return (
    <div className={cx("kw-well kw-step", width === "s" && "kw-step-s", (bad || invalid) && !disabled && "invalid", disabled && "disabled")}>
      {side(-1, "Less", <Minus size={15} aria-hidden />, min !== undefined && value <= min)}
      <input id={id} className="kw-well-input kw-step-input" type="text" role="spinbutton" inputMode={decimal || (min !== undefined && min < 0) ? "decimal" : "numeric"} autoComplete="off"
        value={text} placeholder={draft && unset ? String(value) : undefined} disabled={disabled} aria-labelledby={labelledBy} aria-label={ariaLabel} aria-describedby={describedBy}
        aria-valuenow={Number.isFinite(value) ? value : undefined} aria-valuemin={min} aria-valuemax={max} aria-valuetext={unit && Number.isFinite(value) ? `${value} ${unit}` : undefined}
        aria-invalid={(bad || invalid) && !disabled ? true : undefined}
        onChange={(e) => {
          const t = e.target.value;
          if (draft) { draft.onChange(t); return; }
          setText(t);
          const v = Number(t);
          if (t.trim() !== "" && Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max)) {
            live.current = v;
            if (v !== value || unset) onChange(v);
          }
        }}
        onBlur={() => {
          if (draft) return;
          // leaving the box: a number outside the range comes back inside it, anything else becomes the value again
          // (a stand-in left as it was stays unset)
          if (text.trim() !== "" && Number.isFinite(n) && !(unset && n === value)) put(clamp(n, range));
          else setText(String(value));
        }}
        onKeyDown={onKey} />
      {unit && <span className="kw-step-unit" aria-hidden>{unit}</span>}
      {side(1, "More", <Plus size={15} aria-hidden />, max !== undefined && value >= max)}
    </div>
  );
}

export interface StepperProps extends FieldText {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** usual values, one press each */
  presets?: { value: number; label: string }[];
  disabled?: boolean;
  width?: "s" | "m";
  /** as StepperControl's: `value` is a stand-in until a number is chosen */
  unset?: boolean;
  draft?: StepperControlProps["draft"];
}

export function Stepper({ label, value, onChange, min, max, step, unit, presets, hint, error, disabled, hideLabel, width, unset, draft }: StepperProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const [bad, setBad] = useState(false);
  const shownError = error ?? (bad && !disabled ? rangeError(min, max) : undefined);
  return (
    <PickField label={label} hint={hint} error={shownError} hideLabel={hideLabel} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <StepperControl id={inputId} value={value} onChange={onChange} min={min} max={max} step={step} unit={unit} disabled={disabled} width={width}
        describedBy={shownError || hint ? f.hintId : undefined} onValidity={setBad} invalid={!!error} unset={unset} draft={draft} />
      {presets && presets.length > 0 && <Presets items={presets} value={unset ? Number.NaN : value} onPick={onChange} disabled={disabled} />}
    </PickField>
  );
}

/** Usual values as a row of small buttons; the one that is the value is pressed. */
export function Presets({ items, value, onPick, disabled }: { items: { value: number; label: string }[]; value: number; onPick: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="kw-presets">
      {items.map((p) => (
        <button key={p.value} type="button" className={cx("kw-chip kw-chip-s", p.value === value && "on")} aria-pressed={p.value === value} disabled={disabled} onClick={() => onPick(p.value)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}
