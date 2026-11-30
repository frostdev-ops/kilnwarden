// A searchable picker for one of many (`Combo`) or several of many (`MultiCombo`): accounts, players, items, saved
// commands, time zones, commands. One text input with the combobox role; the list is a listbox in a popover, and the
// focus never leaves the input (the active row is named by aria-activedescendant). Typing narrows the list (rank.ts);
// a value the list cannot know can still be given where `allowCustom` says so.
import { Check, ChevronDown, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PickField, cx, useFieldIds, type FieldText } from "./field";
import { Popover } from "./Popover";
import { groupOptions, rankAll, rankOptions, type ComboOption } from "./rank";

export interface CustomValue {
  /** what a typed value is, said under the "Use ..." row */
  hint: string;
  /** a sentence when the typed value cannot be used */
  validate?: (text: string) => string | null;
}

interface Custom { text: string; error: string | null }

function OptionRows<T extends string>({ listId, labelledBy, groups, more, custom, customHint, active, isChosen, multi, onPick, onPickCustom, onHover, emptyText, loading }: {
  listId: string; labelledBy: string; groups: { name: string; options: ComboOption<T>[] }[]; more: number; custom: Custom | null; customHint?: string;
  active: number; isChosen: (v: T) => boolean; multi?: boolean; onPick: (o: ComboOption<T>) => void; onPickCustom: () => void; onHover: (i: number) => void;
  emptyText: ReactNode; loading?: boolean;
}) {
  let n = 0;
  const count = groups.reduce((sum, g) => sum + g.options.length, 0);
  const row = (o: ComboOption<T>) => {
    const i = n++;
    const chosen = isChosen(o.value);
    return (
      <div key={o.value} id={`${listId}-o${i}`} role="option" aria-selected={chosen} aria-disabled={o.disabled || undefined}
        className={cx("kw-opt", i === active && "active", chosen && "chosen", o.disabled && "disabled")} onMouseMove={() => onHover(i)} onClick={() => { if (!o.disabled) onPick(o); }}>
        {o.icon !== undefined && <span className="kw-opt-icon" aria-hidden>{o.icon}</span>}
        <span className="kw-opt-label">{o.label}</span>
        {o.sub && <span className="kw-opt-sub">{o.sub}</span>}
        {chosen && <Check className="kw-opt-check" size={15} aria-hidden />}
      </div>
    );
  };
  return (
    <>
      <div id={listId} role="listbox" aria-labelledby={labelledBy} aria-multiselectable={multi || undefined} className="kw-opts">
        {groups.map((g, gi) => g.name ? (
          <div key={g.name} role="group" aria-labelledby={`${listId}-g${gi}`} className="kw-opt-group">
            <div id={`${listId}-g${gi}`} className="kw-opt-group-name">{g.name}</div>
            {g.options.map(row)}
          </div>
        ) : g.options.map(row))}
        {custom && (
          <div id={`${listId}-o${count}`} role="option" aria-selected={false} aria-disabled={custom.error ? true : undefined}
            className={cx("kw-opt kw-opt-custom", active === count && "active", custom.error && "disabled")} onMouseMove={() => onHover(count)} onClick={() => { if (!custom.error) onPickCustom(); }}>
            <span className="kw-opt-label">Use “<span className="kw-mono">{custom.text}</span>”</span>
            <span className={custom.error ? "kw-opt-note kw-opt-error" : "kw-opt-note"}>{custom.error ?? customHint}</span>
          </div>
        )}
      </div>
      {more > 0 && <div className="kw-pop-note">{more} more: keep typing</div>}
      {count === 0 && !custom && <div className="kw-pop-note" role="status">{loading ? "Loading…" : emptyText}</div>}
    </>
  );
}

/** Brings the active row into sight inside the list's own scrolling box, never the page. */
function useActiveInView(listId: string, active: number, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const row = document.getElementById(`${listId}-o${active}`);
    const box = row?.closest<HTMLElement>(".kw-combo-list");
    if (!row || !box) return;
    const r = row.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top < b.top + 4) box.scrollTop -= b.top + 4 - r.top;
    else if (r.bottom > b.bottom - 4) box.scrollTop += r.bottom - (b.bottom - 4);
  }, [listId, active, open]);
}

/** Which row an arrow, Home or End leads to; null for other keys. */
function moveActive(key: string, active: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (active + 1) % count;
  if (key === "ArrowUp") return (active - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export interface ComboProps<T extends string = string> extends FieldText {
  value: T | "";
  onChange: (v: T | "") => void;
  options: ComboOption<T>[];
  placeholder?: string;
  /** said when nothing matches what was typed */
  emptyText?: ReactNode;
  /** an × that chooses nothing (and an emptied box does the same) */
  clearable?: boolean;
  allowCustom?: CustomValue;
  disabled?: boolean;
  loading?: boolean;
  autoFocus?: boolean;
  /** For a list the page fetches as the user types: called with what is in the box while typing, and with "" when the
   *  typed text goes away (an option picked, the box cleared or left). With it, no option the page gives is dropped for
   *  not matching the text (the server may have matched an id): matches come first, the others after them. */
  onQuery?: (text: string) => void;
}

/** Tells the page what is typed, once per change. */
function useQueryTeller(onQuery: ((text: string) => void) | undefined) {
  const last = useRef("");
  const fn = useRef(onQuery);
  fn.current = onQuery;
  return (text: string) => {
    if (last.current === text) return;
    last.current = text;
    fn.current?.(text);
  };
}

export function Combo<T extends string = string>({ label, value, onChange, options, placeholder, emptyText = "Nothing matches.", clearable, allowCustom, hint, error, disabled, loading, hideLabel, autoFocus, onQuery }: ComboProps<T>) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const listId = `${f.id}-list`;
  const well = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  // what is being typed; null while the box shows the chosen option
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const tell = useQueryTeller(onQuery);
  // the option last picked here: a list that changes as the user types may no longer hold it, and its name is still shown
  const [picked, setPicked] = useState<ComboOption<T> | null>(null);
  const chosen = options.find((o) => o.value === value) ?? (picked && picked.value === value ? picked : undefined);
  const query = text ?? "";
  const fetched = !!onQuery;
  const ranked = useMemo(() => (fetched ? rankAll(options, query) : rankOptions(options, query)), [options, query, fetched]);
  const { groups, more } = useMemo(() => groupOptions(ranked), [ranked]);
  const flat = useMemo(() => groups.flatMap((g) => g.options), [groups]);
  const typed = query.trim();
  const custom: Custom | null = allowCustom && typed !== "" && !options.some((o) => o.value === typed || o.label === typed) ? { text: typed, error: allowCustom.validate?.(typed) ?? null } : null;
  const count = flat.length + (custom ? 1 : 0);
  useActiveInView(listId, active, open);

  const show = (at?: number) => {
    setActive(at ?? Math.max(0, flat.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (v: T | "") => {
    setPicked(options.find((o) => o.value === v) ?? null);
    if (v !== value) onChange(v);
    setText(null);
    tell("");
    setOpen(false);
  };
  const pickRow = (i: number) => {
    if (i < flat.length) { if (!flat[i].disabled) pick(flat[i].value); }
    else if (custom && !custom.error) pick(custom.text as T);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(); }
      else if (e.key === "Escape" && text !== null) { e.stopPropagation(); setText(null); tell(""); }
      return;
    }
    const to = moveActive(e.key, Math.min(active, Math.max(0, count - 1)), count);
    if (to !== null) { e.preventDefault(); setActive(to); }
    else if (e.key === "Enter") { e.preventDefault(); if (count) pickRow(Math.min(active, count - 1)); }
  };
  const shown = text ?? (chosen ? chosen.label : value);
  const raw = text === null && !chosen && value !== "";
  const activeId = open && count ? `${listId}-o${Math.min(active, count - 1)}` : undefined;
  return (
    <PickField label={label} hint={hint} error={error} hideLabel={hideLabel} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div ref={well} className={cx("kw-well kw-combo", open && "open", !!error && "invalid", disabled && "disabled")}
        onMouseDown={(e) => {
          if (disabled || (e.target as HTMLElement).closest("button")) return;
          if (e.target === input.current) {
            // a first press takes the focus and selects what is there (the press itself would put the caret and undo it)
            if (document.activeElement !== input.current) { e.preventDefault(); input.current?.focus(); }
            if (!open) show();
            return;
          }
          e.preventDefault();
          input.current?.focus();
          if (open) setOpen(false); else show();
        }}>
        {text === null && chosen?.icon !== undefined && <span className="kw-combo-icon" aria-hidden>{chosen.icon}</span>}
        <input ref={input} id={inputId} className={cx("kw-well-input", raw && "kw-mono")} role="combobox" type="text" value={shown} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
          autoComplete="off" autoCapitalize="off" spellCheck={false} aria-expanded={open} aria-controls={listId} aria-haspopup="listbox" aria-autocomplete="list"
          aria-activedescendant={activeId} aria-describedby={f.describedBy} aria-invalid={error ? true : undefined}
          onChange={(e) => { setText(e.target.value); tell(e.target.value); setActive(0); setOpen(true); }}
          onFocus={(e) => e.target.select()}
          onBlur={() => {
            if (text !== null && text.trim() === "" && clearable && value !== "") onChange("");
            setText(null);
            tell("");
            setOpen(false);
          }}
          onKeyDown={onKey} />
        {text === null && chosen?.sub && <span className="kw-combo-sub" aria-hidden>{chosen.sub}</span>}
        {loading && <span className="k-spin kw-combo-spin" aria-hidden />}
        {clearable && value !== "" && !disabled && (
          <button type="button" className="kw-well-btn" aria-label="Clear" onClick={() => { pick(""); input.current?.focus(); }}><X size={15} aria-hidden /></button>
        )}
        <ChevronDown className="kw-combo-chevron" size={16} aria-hidden />
      </div>
      <Popover anchor={well} open={open && !disabled} onClose={() => setOpen(false)} matchWidth className="kw-combo-pop">
        <div className="kw-combo-list" onMouseDown={(e) => e.preventDefault()}>
          <OptionRows listId={listId} labelledBy={f.labelId} groups={groups} more={more} custom={custom} customHint={allowCustom?.hint} active={Math.min(active, Math.max(0, count - 1))}
            isChosen={(v) => v === value} onPick={(o) => { pick(o.value); }} onPickCustom={() => custom && pick(custom.text as T)} onHover={setActive} emptyText={emptyText} loading={loading} />
        </div>
      </Popover>
    </PickField>
  );
}

export interface MultiComboProps<T extends string = string> extends Omit<FieldText, "hideLabel"> {
  value: T[];
  onChange: (v: T[]) => void;
  options: ComboOption<T>[];
  placeholder?: string;
  allowCustom?: CustomValue;
  disabled?: boolean;
  /** no more than this many */
  max?: number;
  emptyText?: ReactNode;
  loading?: boolean;
  /** as Combo's: what is typed, for a list the page fetches; "" when the typed text goes away */
  onQuery?: (text: string) => void;
}

export function MultiCombo<T extends string = string>({ label, value, onChange, options, placeholder, allowCustom, hint, error, disabled, max, emptyText = "Nothing matches.", loading, onQuery }: MultiComboProps<T>) {
  const f = useFieldIds(hint, error);
  const inputId = `${f.id}-input`;
  const listId = `${f.id}-list`;
  const well = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const full = max !== undefined && value.length >= max;
  const tell = useQueryTeller(onQuery);
  const fetched = !!onQuery;
  // the options picked here, by value: a list that changes as the user types may no longer hold them, and their names are still shown
  const [known, setKnown] = useState<Record<string, ComboOption<T>>>({});
  const optionOf = (v: T) => options.find((o) => o.value === v) ?? known[v];
  const ranked = useMemo(() => (fetched ? rankAll(options, text) : rankOptions(options, text)), [options, text, fetched]);
  const { groups, more } = useMemo(() => {
    const g = groupOptions(ranked);
    // with the most allowed chosen, only the chosen ones can still be pressed (to take them off)
    return full ? { groups: g.groups.map((x) => ({ name: x.name, options: x.options.map((o) => (value.includes(o.value) ? o : { ...o, disabled: true })) })), more: g.more } : g;
  }, [ranked, full, value]);
  const flat = useMemo(() => groups.flatMap((g) => g.options), [groups]);
  const typed = text.trim();
  const custom: Custom | null = allowCustom && typed !== "" && !options.some((o) => o.value === typed || o.label === typed) && !value.includes(typed as T)
    ? { text: typed, error: full ? `At most ${max}.` : allowCustom.validate?.(typed) ?? null } : null;
  const count = flat.length + (custom ? 1 : 0);
  useActiveInView(listId, active, open);
  const labelOf = (v: T) => optionOf(v)?.label ?? v;
  const toggle = (v: T) => {
    const o = options.find((x) => x.value === v);
    if (o) setKnown((k) => (k[v] === o ? k : { ...k, [v]: o }));
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
    setText("");
    tell("");
  };
  const pickRow = (i: number) => {
    if (i < flat.length) { if (!flat[i].disabled) toggle(flat[i].value); }
    else if (custom && !custom.error) toggle(custom.text as T);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "Backspace" && text === "" && value.length) { onChange(value.slice(0, -1)); return; }
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive(0); setOpen(true); }
      else if (e.key === "Escape" && text !== "") { e.stopPropagation(); setText(""); tell(""); }
      return;
    }
    const to = moveActive(e.key, Math.min(active, Math.max(0, count - 1)), count);
    if (to !== null) { e.preventDefault(); setActive(to); }
    else if (e.key === "Enter") { e.preventDefault(); if (count) pickRow(Math.min(active, count - 1)); }
  };
  const activeId = open && count ? `${listId}-o${Math.min(active, count - 1)}` : undefined;
  const chip = (v: T): ReactNode => {
    const o = optionOf(v);
    return (
      <span key={v} className={cx("kw-token", !o && "kw-mono")}>
        {o?.icon !== undefined && <span className="kw-token-icon" aria-hidden>{o.icon}</span>}
        <span className="kw-token-text">{o?.label ?? v}</span>
        {!disabled && <button type="button" className="kw-token-x" aria-label={`Remove ${labelOf(v)}`} onClick={() => { onChange(value.filter((x) => x !== v)); input.current?.focus(); }}><X size={13} aria-hidden /></button>}
      </span>
    );
  };
  return (
    <PickField label={label} hint={hint} error={error} labelId={f.labelId} htmlFor={inputId} hintId={f.hintId}>
      <div ref={well} className={cx("kw-well kw-combo kw-multi", open && "open", !!error && "invalid", disabled && "disabled")}
        onMouseDown={(e) => {
          if (disabled || (e.target as HTMLElement).closest("button")) return;
          if (e.target === input.current) { if (!open) { setActive(0); setOpen(true); } return; }
          e.preventDefault();
          input.current?.focus();
          if (open) setOpen(false); else { setActive(0); setOpen(true); }
        }}>
        {value.map(chip)}
        <input ref={input} id={inputId} className="kw-well-input" role="combobox" type="text" value={text} disabled={disabled}
          placeholder={full ? `At most ${max}` : value.length ? undefined : placeholder} autoComplete="off" autoCapitalize="off" spellCheck={false}
          aria-expanded={open} aria-controls={listId} aria-haspopup="listbox" aria-autocomplete="list" aria-activedescendant={activeId} aria-describedby={f.describedBy} aria-invalid={error ? true : undefined}
          onChange={(e) => { setText(e.target.value); tell(e.target.value); setActive(0); setOpen(true); }}
          onBlur={() => { setText(""); tell(""); setOpen(false); }} onKeyDown={onKey} />
        {loading && <span className="k-spin kw-combo-spin" aria-hidden />}
        <ChevronDown className="kw-combo-chevron" size={16} aria-hidden />
      </div>
      <Popover anchor={well} open={open && !disabled} onClose={() => setOpen(false)} matchWidth className="kw-combo-pop">
        <div className="kw-combo-list" onMouseDown={(e) => e.preventDefault()}>
          <OptionRows listId={listId} labelledBy={f.labelId} groups={groups} more={more} custom={custom} customHint={allowCustom?.hint} active={Math.min(active, Math.max(0, count - 1))} multi
            isChosen={(v) => value.includes(v)} onPick={(o) => toggle(o.value)} onPickCustom={() => custom && toggle(custom.text as T)} onHover={setActive} emptyText={emptyText} loading={loading} />
        </div>
      </Popover>
    </PickField>
  );
}
