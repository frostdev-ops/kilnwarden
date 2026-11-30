// One moment, picked: a read-only box that shows the date and time in the browser's language, and a panel with a
// month to choose the day from (arrow keys move by days and weeks, Page Up and Down by months, Home and End to the
// ends of the week) and the time panel. The value is the browser's local "YYYY-MM-DDTHH:mm", as a datetime-local
// input holds it.
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PickField, cx, keepTabInside, useFieldIds, type FieldText } from "./field";
import { Popover } from "./Popover";
import { TimePanel } from "./Time";
import { dayKey, formatTime, fromLocalValue, monthGrid, parseTime, weekStart } from "./clock";

export interface DateTimePickerProps extends Omit<FieldText, "hideLabel"> {
  /** "YYYY-MM-DDTHH:mm" in the browser's time zone, or "" */
  value: string;
  onChange: (v: string) => void;
  /** no day before this one ("YYYY-MM-DD" or a whole value) */
  min?: string;
  disabled?: boolean;
  placeholder?: string;
}

const show = (d: Date) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(d);

export function DateTimePicker({ label, value, onChange, min, hint, error, disabled, placeholder = "Pick a day and a time" }: DateTimePickerProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const panelId = `${f.id}-panel`;
  const well = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const date = fromLocalValue(value);
  // A local time in a clock-change gap still has a day and a time for the user to edit.
  const day = date ?? fromLocalValue(value.slice(0, 10) + "T12:00");
  // the day the keyboard is on, and so the month on show
  const [cursor, setCursor] = useState<{ y: number; m: number; d: number }>(() => {
    const d = day ?? new Date();
    return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
  });
  const first = useMemo(() => weekStart(), []);
  const weeks = useMemo(() => monthGrid(cursor.y, cursor.m, first), [cursor.y, cursor.m, first]);
  const heads = useMemo(() => {
    const short = new Intl.DateTimeFormat(undefined, { weekday: "short" });
    const long = new Intl.DateTimeFormat(undefined, { weekday: "long" });
    // 2 January 2022 was a Sunday
    return Array.from({ length: 7 }, (_, i) => { const d = new Date(2022, 0, 2 + ((first + i) % 7)); return { short: short.format(d), long: long.format(d) }; });
  }, [first]);
  const today = new Date();
  const todayKey = dayKey(today.getFullYear(), today.getMonth(), today.getDate());
  const minKey = min ? min.slice(0, 10) : "";
  const chosenKey = day ? dayKey(day.getFullYear(), day.getMonth(), day.getDate()) : "";
  const time = parseTime(value.slice(11, 16)) ?? { h: (today.getHours() + 1) % 24, m: 0 };
  const cursorKey = dayKey(cursor.y, cursor.m, cursor.d);
  const title = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date(cursor.y, cursor.m, 1));

  const openAt = () => {
    const d = day ?? new Date();
    setCursor({ y: d.getFullYear(), m: d.getMonth(), d: d.getDate() });
    setOpen(true);
    // the day's button takes the focus once the panel is there
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("[data-cursor=true]")?.focus());
  };
  const close = () => {
    const inside = panel.current?.contains(document.activeElement);
    setOpen(false);
    if (inside) input.current?.focus();
  };
  const setDay = (y: number, m: number, d: number) => {
    // a first pick takes the next full hour; later ones keep the time
    onChange(dayKey(y, m, d) + "T" + formatTime(time.h, time.m));
  };
  const move = (days: number, months = 0) => {
    const next = months ? new Date(cursor.y, cursor.m + months, 1) : new Date(cursor.y, cursor.m, cursor.d + days);
    if (months) next.setDate(Math.min(cursor.d, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
    setCursor({ y: next.getFullYear(), m: next.getMonth(), d: next.getDate() });
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("[data-cursor=true]")?.focus());
  };
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const col = (new Date(cursor.y, cursor.m, cursor.d).getDay() - first + 7) % 7;
    const days: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -col, End: 6 - col };
    if (e.key in days) { e.preventDefault(); move(days[e.key]); }
    else if (e.key === "PageUp") { e.preventDefault(); move(0, e.shiftKey ? -12 : -1); }
    else if (e.key === "PageDown") { e.preventDefault(); move(0, e.shiftKey ? 12 : 1); }
  };
  return (
    <PickField label={label} hint={hint} error={error} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div ref={well} className={cx("kw-well kw-dt", open && "open", !!error && "invalid", disabled && "disabled")} onMouseDown={(e) => {
        if (disabled || e.target === input.current) return;
        e.preventDefault();
        input.current?.focus();
      }} onClick={() => { if (!disabled && !open) openAt(); }}>
        <CalendarDays className="kw-dt-icon" size={16} aria-hidden />
        <input ref={input} id={inputId} className="kw-well-input kw-dt-input" type="text" readOnly role="combobox" aria-haspopup="dialog" aria-expanded={open} aria-controls={panelId}
          value={date ? show(date) : value} placeholder={placeholder} disabled={disabled} aria-describedby={f.describedBy} aria-invalid={error ? true : undefined}
          onKeyDown={(e) => { if (!disabled && !open && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) { e.preventDefault(); openAt(); } }} />
      </div>
      <Popover anchor={well} open={open && !disabled} onClose={close} role="dialog" id={panelId} label={typeof label === "string" ? label : "Day and time"} className="kw-dt-pop" panelRef={panel}
        onKeyDown={(e) => keepTabInside(e, panel.current)}>
        <div className="kw-cal">
          <div className="kw-cal-head">
            <button type="button" className="kw-well-btn" aria-label="The month before" onClick={() => move(0, -1)}><ChevronLeft size={16} aria-hidden /></button>
            <div className="kw-cal-title" aria-live="polite">{title}</div>
            <button type="button" className="kw-well-btn" aria-label="The month after" onClick={() => move(0, 1)}><ChevronRight size={16} aria-hidden /></button>
          </div>
          <div className="kw-cal-grid" role="grid" aria-label={title} onKeyDown={onGridKey}>
            <div className="kw-cal-row" role="row">
              {heads.map((h) => <div key={h.long} className="kw-cal-wd" role="columnheader" aria-label={h.long}>{h.short}</div>)}
            </div>
            {weeks.map((week, wi) => (
              <div key={wi} className="kw-cal-row" role="row">
                {week.map((day) => {
                  const key = dayKey(day.y, day.m, day.d);
                  const off = minKey !== "" && key < minKey;
                  return (
                    <div key={key} role="gridcell" aria-selected={key === chosenKey} className="kw-cal-cell">
                      <button type="button" tabIndex={key === cursorKey ? 0 : -1} data-cursor={key === cursorKey} disabled={off} aria-current={key === todayKey ? "date" : undefined}
                        aria-label={new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(new Date(day.y, day.m, day.d))} aria-pressed={key === chosenKey}
                        className={cx("kw-cal-day", !day.inMonth && "out", key === chosenKey && "on", key === todayKey && "today")}
                        onClick={() => { setCursor({ y: day.y, m: day.m, d: day.d }); setDay(day.y, day.m, day.d); }}>
                        {day.d}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <TimePanel value={time} onChange={(t) => onChange((chosenKey || cursorKey) + "T" + formatTime(t.h, t.m))} />
        <div className="kw-pop-foot">
          <span className="kw-time-now" aria-live="polite">{date ? show(date) : error || placeholder}</span>
          <button type="button" className="k-btn k-btn-s k-btn-primary" onClick={close}>Done</button>
        </div>
      </Popover>
    </PickField>
  );
}
