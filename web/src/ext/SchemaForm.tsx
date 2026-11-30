// A form from the JSON Schema subset the server checks (JsonSchemaLite): string, integer, number, boolean, enum; the
// server validates again. Used by declarative pages' form blocks and extension settings.
// (0.2.1) Each property gets the control its type calls for: a switch, a choice, a stepper; text stays text.
import { useState, type FormEvent } from "react";
import type { JsonSchema } from "../api/laneC";
import { Button, TextField, Toggle } from "../ui/kit";
import { ChipChoice, Combo, Segmented, Stepper } from "../ui/pick";

export function initialValues(schema: JsonSchema | null | undefined, value?: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(schema?.properties ?? {})) {
    const v = value?.[k] ?? p.default;
    if (v !== undefined) out[k] = v;
    else if (p.type === "boolean") out[k] = false;
  }
  return out;
}

/** The values as the schema's types (numbers from text fields); empty optional fields left out. */
export function coerce(schema: JsonSchema | null | undefined, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const p = schema?.properties?.[k];
    if (v === "" && !schema?.required?.includes(k)) continue;
    out[k] = p && (p.type === "integer" || p.type === "number") && typeof v === "string" ? Number(v) : v;
  }
  return out;
}

/** How a property is drawn: a switch, a choice (two to five short ones as a bar, more as chips, many as a list to
 * search), an amount to step, or text. Pure, for the unit test. */
export function controlFor(p: JsonSchema): "switch" | "segments" | "chips" | "list" | "amount" | "text" {
  if (p.type === "boolean") return "switch";
  if (p.enum?.length) {
    const longest = Math.max(...p.enum.map((x) => String(x).length));
    if (p.enum.length <= 5 && longest <= 14) return "segments";
    return p.enum.length <= 12 ? "chips" : "list";
  }
  return p.type === "integer" || p.type === "number" ? "amount" : "text";
}

/** One step of a number field: whole numbers by one; other numbers by a tenth of a short range, else by one. */
export function stepFor(p: JsonSchema): number {
  if (p.type === "integer") return 1;
  const span = typeof p.minimum === "number" && typeof p.maximum === "number" ? p.maximum - p.minimum : Infinity;
  return span <= 1 ? 0.01 : span <= 10 ? 0.1 : 1;
}

export function SchemaForm({ schema, initial, submit, onSubmit, busy }: {
  schema: JsonSchema | null | undefined; initial?: Record<string, unknown> | null; submit: string; busy?: boolean; onSubmit: (v: Record<string, unknown>) => void;
}) {
  const [values, setValues] = useState(() => initialValues(schema, initial));
  const go = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(coerce(schema, values));
  };
  const set = (k: string, v: unknown) => setValues((s) => ({ ...s, [k]: v }));
  const props = Object.entries(schema?.properties ?? {});
  return (
    <form onSubmit={go} className="wa-schema">
      {props.map(([k, p]) => {
        const required = !!schema?.required?.includes(k);
        const label = `${p.title ?? k}${required && p.type !== "boolean" ? " *" : ""}`;
        const v = values[k];
        const kind = controlFor(p);
        if (kind === "switch") return <Toggle key={k} label={p.title ?? k} checked={v === true} onChange={(on) => set(k, on)} hint={p.description} />;
        if (kind === "segments" || kind === "chips" || kind === "list") {
          // the schema's own values go out (a number stays a number); the controls work with their text
          const options = p.enum!.map((x) => ({ value: String(x), label: String(x) }));
          const pick = (text: string | null) => set(k, text === null || text === "" ? undefined : p.enum!.find((x) => String(x) === text));
          const chosen = v === undefined || v === null ? "" : String(v);
          if (kind === "list") return <Combo key={k} label={label} value={chosen} onChange={pick} options={options} clearable={!required} placeholder="Choose…" hint={p.description} />;
          if (kind === "chips" || chosen === "") return <ChipChoice key={k} label={label} value={chosen === "" ? null : chosen} onChange={pick} options={options} allowNone={!required} hint={p.description} />;
          return <Segmented key={k} label={label} value={chosen} onChange={pick} options={options} hint={p.description} />;
        }
        if (kind === "amount") {
          // a number that was never set shows the least it may be and goes out only once it is changed (an optional
          // number left alone stays out of what is sent, as an empty box did)
          const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
          const range = typeof p.minimum === "number" && typeof p.maximum === "number" ? `${p.minimum} to ${p.maximum}` : typeof p.minimum === "number" ? `at least ${p.minimum}` : typeof p.maximum === "number" ? `at most ${p.maximum}` : null;
          return <div key={k}>
            <Stepper label={label} value={n ?? p.minimum ?? 0} min={p.minimum} max={p.maximum} step={stepFor(p)} unset={n === null} onChange={(x) => set(k, x)}
              hint={[p.description, range, n === null && !required ? "not set" : null].filter(Boolean).join(" · ") || undefined} />
            {!required && n !== null && <Button kind="ghost" size="s" aria-label={`Clear ${label}`} onClick={() => set(k, "")}>Clear</Button>}
          </div>;
        }
        return <TextField key={k} label={label} value={v === undefined || v === null ? "" : String(v)} onChange={(t) => set(k, t)} maxLength={p.maxLength} hint={p.description} />;
      })}
      {!props.length && <p className="k-muted wa-p">Nothing to fill in.</p>}
      <div><Button type="submit" kind="primary" busy={busy}>{submit}</Button></div>
    </form>
  );
}
