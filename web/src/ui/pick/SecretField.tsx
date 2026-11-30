// A password: a box that can show what was typed (a button with an eye), and, where the page gives a shortest
// length, a thin bar that fills as the password grows and a line that says how far it is.
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { PickField, cx, useFieldIds, type FieldText } from "./field";

export interface SecretFieldProps extends Omit<FieldText, "hideLabel"> {
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  name?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /** the shortest length that will do */
  meter?: { min: number };
}

export function SecretField({ label, value, onChange, autoComplete, name, autoFocus, error, hint, disabled, meter }: SecretFieldProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const meterId = `${f.id}-meter`;
  const [shown, setShown] = useState(false);
  const enough = meter ? value.length >= meter.min : true;
  const describedBy = [meter && value !== "" ? meterId : null, f.describedBy].filter(Boolean).join(" ") || undefined;
  return (
    <PickField label={label} hint={hint} error={error} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div className={cx("kw-well kw-secret", !!error && "invalid", disabled && "disabled")}>
        <input id={inputId} name={name} className="kw-well-input" type={shown ? "text" : "password"} value={value} autoComplete={autoComplete} autoFocus={autoFocus} disabled={disabled}
          autoCapitalize="off" spellCheck={false} aria-describedby={describedBy} aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="kw-well-btn" aria-label={shown ? "Hide the characters" : "Show the characters"} aria-pressed={shown} disabled={disabled} onClick={() => setShown((s) => !s)}>
          {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
        </button>
      </div>
      {meter && value !== "" && (
        <div className={cx("kw-meter", enough && "ok")}>
          <span className="kw-meter-bar" aria-hidden><span className="kw-meter-fill" style={{ transform: `scaleX(${Math.min(1, value.length / Math.max(1, meter.min))})` }} /></span>
          <span className="kw-meter-text" id={meterId}>{enough ? "Long enough" : `${value.length} of ${meter.min} characters`}</span>
        </div>
      )}
    </PickField>
  );
}
