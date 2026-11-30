import type { CommandNode } from "@kiln/admin-ui";
import { TextField } from "../ui/kit";
import { Stepper } from "../ui/pick";

/** A number: a stepper; with a slider beside it when the command gives it a short range, or the usual amounts to press
 * when the range is long. */
export function NumberInput({ label, hint, node, whole, value, onChange, placeholder }: { label: string; hint?: string; node: CommandNode; whole: boolean; value: string; onChange: (v: string) => void; placeholder: string }) {
  // Kiln accepts 64-bit integers. A numeric stepper cannot add or subtract one from all of them exactly.
  if (node.type?.toLowerCase() === "long") {
    return <TextField label={label} hint={hint} value={value} onChange={onChange} placeholder={placeholder} inputMode="numeric" />;
  }
  const ranged = typeof node.min === "number" && typeof node.max === "number";
  const span = ranged ? node.max! - node.min! : 0;
  const slide = ranged && span > 0 && span <= 500;
  const step = whole ? 1 : span > 0 && span <= 10 ? 0.1 : 1;
  const fallback = Number(placeholder !== "" && Number.isFinite(Number(placeholder)) ? placeholder : node.min ?? 0);
  const shown = value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback;
  const lo = node.min ?? -Infinity, hi = node.max ?? Infinity;
  const presets = slide ? undefined : [1, 5, 10, 50, 100, 1000].filter((v) => v >= lo && v <= hi).slice(0, 5).map((v) => ({ value: v, label: String(v) }));
  const pct = slide ? ((shown - node.min!) / span) * 100 : 0;
  return (
    <div className="wa-number">
      <Stepper label={label} hint={[hint, value === "" && placeholder !== "" ? `left as it is: ${placeholder}` : null].filter(Boolean).join(" · ") || undefined} value={shown} min={node.min} max={node.max} step={step}
        unit={node.unit === "s" ? "s" : node.unit === "h" ? "h" : undefined} presets={presets && presets.length > 1 ? presets : undefined} unset={value === ""} draft={{ text: value, onChange }} onChange={(v) => onChange(String(v))} />
      {slide && <input type="range" className="k-range" aria-label={`${label} slider`} min={node.min} max={node.max} step={step} value={shown}
        style={{ backgroundSize: `${Math.min(100, Math.max(0, pct))}% 100%` }} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}
