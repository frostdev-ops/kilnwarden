// A list of short values (addresses, host names, origins) as chips, in place of "one per line" in a text area. One
// box adds: Enter, a comma or a pasted list. What `validate` refuses stays in the box with the reason under the field.
import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { PickField, cx, useFieldIds, type FieldText } from "./field";
import { addTokens } from "./tokens";

export interface TokenListProps extends Omit<FieldText, "hideLabel"> {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  /** a sentence when an item cannot be in the list */
  validate?: (item: string) => string | null;
  /** values offered to add with one press */
  suggestions?: { value: string; label?: string }[];
  disabled?: boolean;
  mono?: boolean;
  max?: number;
}

/** A form's submit with a TokenList box still holding text (its pattern refuses it): the box is focused with the
 *  browser's reason and the caller does not save. The forms keep noValidate, so their other fields' problems (an email
 *  the server refuses, say) still come back from the server as a list. */
export function unfinishedToken(form: HTMLFormElement): boolean {
  const box = form.querySelector<HTMLInputElement>("input.kw-well-input:invalid");
  if (!box) return false;
  box.focus();
  box.reportValidity();
  return true;
}

export function TokenList({ label, value, onChange, placeholder, validate, suggestions, hint, error, disabled, mono, max }: TokenListProps) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const full = max !== undefined && value.length >= max;
  /** Adds what is in `raw`; what was refused stays in the box. True when nothing was refused. */
  const add = (raw: string): boolean => {
    const { next, refused: no } = addTokens(value, raw, { validate, max });
    if (next.length !== value.length) onChange(next);
    setText(no.map((x) => x.item).join(", "));
    setRefused(no.length ? `${no[0].item}: ${no[0].why}` : null);
    return no.length === 0;
  };
  const offers = (suggestions ?? []).filter((s) => !value.includes(s.value));
  const shownError = error ?? refused ?? undefined;
  return (
    <PickField label={label} hint={hint} error={shownError} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div className={cx("kw-well kw-tokens", !!shownError && "invalid", disabled && "disabled")} onMouseDown={(e) => {
        if (disabled || e.target === input.current || (e.target as HTMLElement).closest("button")) return;
        e.preventDefault();
        input.current?.focus();
      }}>
        {value.map((v) => (
          <span key={v} className={cx("kw-token", mono && "kw-mono")}>
            <span className="kw-token-text">{v}</span>
            {!disabled && <button type="button" className="kw-token-x" aria-label={`Remove ${v}`} onClick={() => { onChange(value.filter((x) => x !== v)); input.current?.focus(); }}><X size={13} aria-hidden /></button>}
          </span>
        ))}
        <input ref={input} id={inputId} className={cx("kw-well-input", mono && "kw-mono")} type="text" value={text} disabled={disabled || (full && !text)} pattern="\s*" title="Add or clear the remaining text before saving." autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder={full ? `At most ${max}` : value.length ? "Add another" : placeholder ?? "Type one and press Enter"} aria-describedby={shownError || hint ? f.hintId : undefined} aria-invalid={shownError ? true : undefined}
          onChange={(e) => {
            const t = e.target.value;
            // a comma or a pasted list adds at once; a single value waits for Enter
            if (/[,\n\r]/.test(t)) add(t);
            else { setText(t); if (refused) setRefused(null); }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim() !== "") { e.preventDefault(); add(text); }
            else if (e.key === "Backspace" && text === "" && value.length) onChange(value.slice(0, -1));
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (/[,\n\r]/.test(pasted)) { e.preventDefault(); add(text + pasted); }
          }}
          onBlur={() => { if (text.trim() !== "") add(text); }} />
      </div>
      {offers.length > 0 && !disabled && !full && (
        <div className="kw-presets">
          {offers.map((s) => (
            <button key={s.value} type="button" className={cx("kw-chip kw-chip-s kw-chip-add", mono && "kw-mono")} aria-label={`Add ${s.label ?? s.value}`} onClick={() => add(s.value)}>
              <Plus size={13} aria-hidden /> {s.label ?? s.value}
            </button>
          ))}
        </div>
      )}
    </PickField>
  );
}
