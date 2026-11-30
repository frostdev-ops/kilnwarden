// A short code of digits (the six of an authenticator app) in cells, one per digit. It is one input, so pasting,
// autofill and screen readers work as with any box; the cells are drawn under it. Spaces and anything that is not a
// digit are dropped, and no more digits than the code has go out.
import { useState } from "react";
import { PickField, cx, useFieldIds, type FieldText } from "./field";

export interface CodeFieldProps extends Omit<FieldText, "hideLabel"> {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  autoComplete?: string;
}

/** The digits of `text`, at most `length` of them. */
export const codeDigits = (text: string, length: number) => text.replace(/\D/g, "").slice(0, length);

export function CodeField({ label, value, onChange, length = 6, autoFocus, error, hint, disabled, autoComplete = "one-time-code" }: CodeFieldProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const [focused, setFocused] = useState(false);
  const digits = codeDigits(value, length);
  return (
    <PickField label={label} hint={hint} error={error} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div className={cx("kw-code", !!error && "invalid", disabled && "disabled")}>
        <div className="kw-code-cells" aria-hidden>
          {Array.from({ length }, (_, i) => (
            <span key={i} className={cx("kw-code-cell", i < digits.length && "filled", focused && i === Math.min(digits.length, length - 1) && "caret")}>{digits[i] ?? ""}</span>
          ))}
        </div>
        <input id={inputId} className="kw-code-input" type="text" inputMode="numeric" pattern="[0-9 ]*" autoComplete={autoComplete} autoFocus={autoFocus} disabled={disabled} spellCheck={false}
          value={digits} aria-describedby={f.describedBy} aria-invalid={error ? true : undefined}
          onChange={(e) => onChange(codeDigits(e.target.value, length))} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      </div>
    </PickField>
  );
}
