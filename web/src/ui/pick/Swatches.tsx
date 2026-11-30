// A colour from a row of them: each a round button named by its colour, the chosen one with a check. "Custom" opens
// the browser's own colour picker; the hex as text waits behind "Advanced" for those who have one to paste.
import { Ban, Check, Pipette } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { PickField, cx, rovingTarget, useFieldIds, type FieldText } from "./field";

export interface SwatchesProps extends Omit<FieldText, "hideLabel" | "error"> {
  /** "#rrggbb", or null for none */
  value: string | null;
  onChange: (v: string | null) => void;
  colors: { value: string; label: string }[];
  /** a "Custom" swatch that opens the browser's colour picker, and the hex behind "Advanced" (on unless false) */
  allowCustom?: boolean;
  /** a first swatch that chooses no colour */
  allowNone?: { label: string };
  disabled?: boolean;
}

const HEX = /^#[0-9a-f]{6}$/i;
/** A CSS custom property for the element's style (set through the CSSOM, never a style attribute in the markup). */
const tint = (color: string) => ({ "--kw-swatch": color }) as CSSProperties;

export function Swatches({ label, value, onChange, colors, allowCustom = true, allowNone, hint, disabled }: SwatchesProps) {
  const f = useFieldIds(hint, undefined);
  const root = useRef<HTMLDivElement>(null);
  const native = useRef<HTMLInputElement>(null);
  const current = value && HEX.test(value) ? value.toLowerCase() : null;
  const known = current !== null && colors.some((c) => c.value.toLowerCase() === current);
  const custom = current !== null && !known;
  const [hex, setHex] = useState(current ?? "");
  useEffect(() => { setHex(current ?? ""); }, [current]);
  const hexBad = hex.trim() !== "" && !HEX.test(hex.trim());

  // the radios in order: none, the colours, custom
  const keys = [...(allowNone ? ["none"] : []), ...colors.map((c) => c.value.toLowerCase()), ...(allowCustom ? ["custom"] : [])];
  const chosen = current === null ? (allowNone ? "none" : "") : known ? current : "custom";
  const at = keys.indexOf(chosen);
  const choose = (key: string) => {
    if (key === "none") onChange(null);
    else if (key === "custom") native.current?.click();
    else onChange(key);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const to = rovingTarget(e.key, Math.max(0, at), keys.length);
    if (to === null || disabled) return;
    e.preventDefault();
    // the arrows choose a colour as they pass it, but only move onto "Custom" (Space or Enter opens the picker)
    if (keys[to] !== "custom") choose(keys[to]);
    root.current?.querySelectorAll<HTMLElement>("[role=radio]")[to]?.focus();
  };
  const tab = (key: string, i: number) => (key === chosen || (at < 0 && i === 0) ? 0 : -1);
  return (
    <PickField label={label} hint={hint} labelId={f.labelId} hintId={f.hintId}>
      <div ref={root} className="kw-swatches" role="radiogroup" aria-labelledby={f.labelId} aria-describedby={f.describedBy} aria-disabled={disabled || undefined} onKeyDown={onKey}>
        {allowNone && (
          <button type="button" role="radio" aria-checked={chosen === "none"} aria-label={allowNone.label} title={allowNone.label} tabIndex={tab("none", 0)} disabled={disabled}
            className={cx("kw-swatch kw-swatch-none", chosen === "none" && "on")} onClick={() => choose("none")}>
            {chosen === "none" ? <Check size={15} strokeWidth={3} aria-hidden /> : <Ban size={15} aria-hidden />}
          </button>
        )}
        {colors.map((c, i) => {
          const key = c.value.toLowerCase();
          return (
            <button key={key} type="button" role="radio" aria-checked={chosen === key} aria-label={c.label} title={c.label} tabIndex={tab(key, i + (allowNone ? 1 : 0))} disabled={disabled}
              className={cx("kw-swatch", chosen === key && "on")} style={tint(key)} onClick={() => choose(key)}>
              {chosen === key && <Check size={15} strokeWidth={3} aria-hidden />}
            </button>
          );
        })}
        {allowCustom && (
          <button type="button" role="radio" aria-checked={custom} aria-label={custom ? `Custom, ${current}` : "Custom"} title="Custom" tabIndex={tab("custom", keys.length - 1)} disabled={disabled}
            className={cx("kw-swatch kw-swatch-custom", custom && "on")} style={custom ? tint(current!) : undefined} onClick={() => choose("custom")}>
            {custom ? <Check size={15} strokeWidth={3} aria-hidden /> : <Pipette size={15} aria-hidden />}
          </button>
        )}
        {allowCustom && (
          <input ref={native} type="color" className="kw-swatch-native" tabIndex={-1} aria-hidden disabled={disabled} value={current ?? colors[0]?.value ?? "#000000"}
            onChange={(e) => onChange(e.target.value.toLowerCase())} />
        )}
      </div>
      {allowCustom && (
        <details className="kw-adv">
          <summary>Advanced</summary>
          <div className="kw-adv-body">
            <input className={cx("k-input k-input-mono kw-hex", hexBad && "invalid")} type="text" aria-label="Hex value" placeholder="#rrggbb" maxLength={7} spellCheck={false} autoComplete="off" disabled={disabled}
              value={hex} aria-invalid={hexBad || undefined}
              onChange={(e) => {
                const t = e.target.value;
                setHex(t);
                if (HEX.test(t.trim())) onChange(t.trim().toLowerCase());
              }} />
            {hexBad && <span className="k-error-text" role="alert">A colour as #rrggbb, such as #ff6a1a.</span>}
          </div>
        </details>
      )}
    </PickField>
  );
}
