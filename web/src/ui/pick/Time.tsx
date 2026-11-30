// Times of day without typing "HH:mm": a panel with a grid of the hours and a grid of the minutes (by five, and a
// stepper for the minutes between), used by `TimeList` (several times, as chips with "Add a time"), by `TimePicker`
// (one time; its field also takes the keyboard as two spin buttons) and by the date and time picker.
import { Clock, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { PickField, cx, keepTabInside, rovingTarget, useFieldIds, type FieldText } from "./field";
import { Popover } from "./Popover";
import { StepperControl } from "./Stepper";
import { formatTime, parseTime, sortTimes, type TimeOfDay } from "./clock";

const two = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

/** A grid of numbers as a radio group: the arrow keys move and choose (Up and Down by rows). */
function NumberGrid({ name, values, value, onChange, columns, className }: { name: string; values: number[]; value: number; onChange: (v: number) => void; columns: number; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const chosen = values.indexOf(value);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const to = rovingTarget(e.key, Math.max(0, chosen), values.length, columns);
    if (to === null) return;
    e.preventDefault();
    onChange(values[to]);
    root.current?.querySelectorAll<HTMLElement>("[role=radio]")[to]?.focus();
  };
  return (
    <div ref={root} className={cx("kw-numgrid", className)} role="radiogroup" aria-label={name} onKeyDown={onKey}>
      {values.map((v, i) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={i === Math.max(0, chosen) ? 0 : -1} className={cx("kw-numgrid-cell", v === value && "on")} onClick={() => onChange(v)}>
          {two(v)}
        </button>
      ))}
    </div>
  );
}

/** The hour grid, the minute grid and the minute stepper. */
export function TimePanel({ value, onChange }: { value: TimeOfDay; onChange: (t: TimeOfDay) => void }) {
  return (
    <div className="kw-time-panel">
      <div className="kw-time-part">
        <div className="kw-time-head">Hour</div>
        <NumberGrid name="Hour" values={HOURS} value={value.h} columns={6} onChange={(h) => onChange({ h, m: value.m })} />
      </div>
      <div className="kw-time-part">
        <div className="kw-time-head">Minute</div>
        <NumberGrid name="Minute" values={MINUTES} value={value.m} columns={6} onChange={(m) => onChange({ h: value.h, m })} />
        <div className="kw-time-fine">
          <span className="k-hint">Minute by minute</span>
          <StepperControl ariaLabel="Minute by minute" value={value.m} min={0} max={59} width="s" onChange={(m) => onChange({ h: value.h, m })} />
        </div>
      </div>
    </div>
  );
}

/** Moves the focus into a panel that just opened (its chosen hour). */
function usePanelFocus(open: boolean, panel: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    (el?.querySelector<HTMLElement>("[role=radio][aria-checked=true]") ?? el?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- once per opening
}

/** Closes a panel; when the focus was inside it, `back` (what opened it) gets it. Read before the panel is gone. */
function shut(panel: RefObject<HTMLDivElement | null>, back: RefObject<HTMLElement | null>, setOpen: (open: boolean) => void) {
  const inside = !!panel.current?.contains(document.activeElement);
  setOpen(false);
  if (inside) back.current?.focus();
}

export interface TimeListProps extends Omit<FieldText, "hideLabel"> {
  /** "HH:mm", each once, earliest first */
  value: string[];
  onChange: (v: string[]) => void;
  max?: number;
  disabled?: boolean;
}

export function TimeList({ label, value, onChange, max, hint, error, disabled }: TimeListProps) {
  const f = useFieldIds(hint, error);
  const add = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TimeOfDay>({ h: 12, m: 0 });
  usePanelFocus(open, panel);
  const close = () => shut(panel, add, setOpen);
  const full = max !== undefined && value.length >= max;
  const start = () => {
    // an hour after the latest time there is; six in the morning for the first
    const last = value.length ? parseTime(value[value.length - 1]) : null;
    setDraft(last ? { h: (last.h + 1) % 24, m: last.m } : { h: 6, m: 0 });
    setOpen(true);
  };
  const text = formatTime(draft.h, draft.m);
  const taken = value.includes(text);
  return (
    <PickField label={label} hint={hint} error={error} labelId={f.labelId} hintId={f.hintId}>
      <div className="kw-timelist" role="group" aria-labelledby={f.labelId} aria-describedby={f.describedBy}>
        {value.map((t) => (
          <span key={t} className="kw-token kw-token-time">
            <span className="kw-token-text">{t}</span>
            {!disabled && <button type="button" className="kw-token-x" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}><X size={13} aria-hidden /></button>}
          </span>
        ))}
        <button ref={add} type="button" className="kw-chip kw-chip-add" disabled={disabled || full} aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : start())}>
          <Plus size={14} aria-hidden /> Add a time
        </button>
      </div>
      <Popover anchor={add} open={open} onClose={close} role="dialog" label="Add a time" className="kw-time-pop" panelRef={panel} onKeyDown={(e) => keepTabInside(e, panel.current)}>
        <TimePanel value={draft} onChange={setDraft} />
        <div className="kw-pop-foot">
          <span className="kw-time-now" aria-live="polite">{text}</span>
          <button type="button" className="k-btn k-btn-s k-btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="k-btn k-btn-s k-btn-primary" disabled={taken} title={taken ? "This time is in the list already" : undefined}
            onClick={() => { onChange(sortTimes([...value, text])); close(); }}>Add</button>
        </div>
      </Popover>
    </PickField>
  );
}

/** Two digits typed into a spin button: the last two that make a number up to `max` (so "7" then "3" in a minutes box is 03, "2" then "3" in an hours box is 23). */
export function typedPart(text: string, max: number): number | null {
  const digits = text.replace(/\D/g, "").slice(-2);
  if (!digits) return null;
  const n = Number(digits);
  return n <= max ? n : Number(digits.slice(-1));
}

export interface TimePickerProps extends Omit<FieldText, "hideLabel"> {
  /** "HH:mm", or "" for none */
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  clearable?: boolean;
}

export function TimePicker({ label, value, onChange, hint, error, disabled, clearable }: TimePickerProps) {
  const f = useFieldIds(hint, error);
  const well = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLButtonElement>(null);
  const minutes = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  usePanelFocus(open, panel);
  const close = () => shut(panel, grid, setOpen);
  const t = parseTime(value);
  const name = typeof label === "string" ? label : "Time";
  // how many digits went into the hours box since it took the focus: after two (or a first digit above 2) the minutes are next
  const typed = useRef(0);
  const set = (h: number, m: number) => onChange(formatTime(h, m));
  const part = (which: "h" | "m") => {
    const max = which === "h" ? 23 : 59;
    const cur = t ? t[which] : null;
    const put = (n: number) => (which === "h" ? set(n, t?.m ?? 0) : set(t?.h ?? 0, n));
    return (
      <input ref={which === "m" ? minutes : undefined} className="kw-well-input kw-time-box" type="text" inputMode="numeric" role="spinbutton" autoComplete="off" disabled={disabled}
        aria-label={`${name} ${which === "h" ? "hours" : "minutes"}`} aria-valuemin={0} aria-valuemax={max} aria-valuenow={cur ?? undefined} aria-describedby={f.describedBy}
        value={cur === null ? "" : two(cur)} placeholder="--"
        onFocus={(e) => { typed.current = 0; e.target.select(); }}
        onChange={(e) => {
          const n = typedPart(e.target.value, max);
          if (n === null) { if (clearable) onChange(""); return; }
          put(n);
          if (which === "h" && (++typed.current >= 2 || n > 2)) minutes.current?.focus();
        }}
        onKeyDown={(e) => {
          const delta = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
          if (!delta) return;
          e.preventDefault();
          put(((cur ?? (delta > 0 ? -1 : 0)) + delta + max + 1) % (max + 1));
        }} />
    );
  };
  return (
    <PickField label={label} hint={hint} error={error} labelId={f.labelId} hintId={f.hintId}>
      <div ref={well} className={cx("kw-well kw-time", !!error && "invalid", disabled && "disabled")} role="group" aria-labelledby={f.labelId}>
        {part("h")}
        <span className="kw-time-colon" aria-hidden>:</span>
        {part("m")}
        {clearable && value !== "" && !disabled && <button type="button" className="kw-well-btn" aria-label="Clear" onClick={() => onChange("")}><X size={15} aria-hidden /></button>}
        <button ref={grid} type="button" className="kw-well-btn" aria-label="Pick from the grid" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => (open ? close() : setOpen(true))}>
          <Clock size={16} aria-hidden />
        </button>
      </div>
      <Popover anchor={well} open={open} onClose={close} role="dialog" label="Pick from the grid" className="kw-time-pop" panelRef={panel} onKeyDown={(e) => keepTabInside(e, panel.current)}>
        <TimePanel value={t ?? { h: 12, m: 0 }} onChange={(x) => set(x.h, x.m)} />
        <div className="kw-pop-foot">
          <span className="kw-time-now" aria-live="polite">{t ? formatTime(t.h, t.m) : "--:--"}</span>
          <button type="button" className="k-btn k-btn-s k-btn-primary" onClick={close}>Done</button>
        </div>
      </Popover>
    </PickField>
  );
}
