// A length of time: an amount, the unit it is shown in (seconds, minutes or hours, as far as the range reaches), and
// the usual lengths to press. What goes out is always a whole number of the unit the page keeps it in.
import { useRef, useState } from "react";
import { PickField, useFieldIds, type FieldText } from "./field";
import { UNIT_NAMES, UNIT_SECONDS, clamp, durationLabel, joinDuration, rangeError, splitDuration, unitsFor, type DurationUnit } from "./numbers";
import { SegmentedControl } from "./Segmented";
import { Presets, StepperControl } from "./Stepper";

export interface DurationPickerProps extends Omit<FieldText, "hideLabel"> {
  value: number;
  onChange: (v: number) => void;
  /** the unit `value`, `min`, `max` and `presets` are in */
  unit: DurationUnit;
  min?: number;
  max?: number;
  presets?: number[];
  disabled?: boolean;
}

export function DurationPicker({ label, value, onChange, unit, min, max, presets, hint, error, disabled }: DurationPickerProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const units = unitsFor(unit, max);
  // the unit on show follows a value that came from outside; one this picker sent keeps the unit the user chose
  const sent = useRef<number | null>(null);
  const [shown, setShown] = useState<DurationUnit>(() => splitDuration(value, unit, units).unit);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== sent.current) setShown(splitDuration(value, unit, units).unit);
  }
  const display = units.includes(shown) ? shown : unit;
  const per = UNIT_SECONDS[display] / UNIT_SECONDS[unit];
  const [bad, setBad] = useState(false);
  const send = (v: number) => {
    const next = clamp(Math.round(v), { min, max });
    sent.current = next;
    if (next !== value) onChange(next);
  };
  const lo = min === undefined ? undefined : Math.ceil(min / per);
  const hi = max === undefined ? undefined : Math.floor(max / per);
  const amount = value / per;
  const shownError = error ?? (bad && !disabled ? rangeError(lo, hi) : undefined);
  return (
    <PickField label={label} hint={hint} error={shownError} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div className="kw-duration">
        <StepperControl id={inputId} value={Number.isInteger(amount) ? amount : Number(amount.toFixed(2))} min={lo} max={hi} disabled={disabled} width="s"
          describedBy={shownError || hint ? f.hintId : undefined} onValidity={setBad} invalid={!!error} onChange={(a) => send(joinDuration(a, display, unit))} />
        {units.length > 1 ? (
          <SegmentedControl size="s" ariaLabel="Unit" value={display} disabled={disabled} options={units.map((u) => ({ value: u, label: u, title: UNIT_NAMES[u] }))}
            onChange={(u) => {
              setShown(u);
              // the same length in the new unit, as a whole number of it (at least one, unless the length is none)
              const to = UNIT_SECONDS[u] / UNIT_SECONDS[unit];
              if (value % to !== 0) send(Math.max(value === 0 ? 0 : 1, Math.round(value / to)) * to);
            }} />
        ) : <span className="kw-duration-unit">{display}</span>}
      </div>
      {presets && presets.length > 0 && <Presets items={presets.map((p) => ({ value: p, label: durationLabel(p, unit) }))} value={value}
        onPick={(v) => { setShown(splitDuration(v, unit, units).unit); send(v); }} disabled={disabled} />}
    </PickField>
  );
}
