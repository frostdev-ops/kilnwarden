// Amounts: one step up or down inside a range, and a duration as an amount and a unit (seconds, minutes, hours).

/** How many decimals a number is written with (0.25 -> 2). */
export function decimalsOf(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const s = String(n);
  if (s.includes("e-")) return Number(s.split("e-")[1]);
  const dot = s.indexOf(".");
  return dot < 0 ? 0 : s.length - dot - 1;
}

export interface StepRange { min?: number; max?: number; step?: number }

/** Keeps `value` inside the range (a value that is not a number becomes the range's start, or 0). */
export function clamp(value: number, { min, max }: StepRange): number {
  let v = Number.isFinite(value) ? value : min ?? 0;
  if (min !== undefined && v < min) v = min;
  if (max !== undefined && v > max) v = max;
  return v;
}

/** `value` moved by `delta` steps, kept inside the range, without the rounding dust of decimal steps. */
export function clampStep(value: number, delta: number, range: StepRange): number {
  const step = range.step && range.step > 0 ? range.step : 1;
  const start = Number.isFinite(value) ? value : range.min ?? 0;
  const digits = Math.min(10, Math.max(decimalsOf(step), decimalsOf(start)));
  return clamp(Number((start + delta * step).toFixed(digits)), range);
}

/** What the field says when its text is not a number in the range (the same sentences as the number field before it). */
export function rangeError(min?: number, max?: number): string {
  const range = min !== undefined && max !== undefined ? `${min} to ${max}` : min !== undefined ? `at least ${min}` : max !== undefined ? `at most ${max}` : null;
  return `A number${range ? `, ${range}` : ""}.`;
}

export type DurationUnit = "s" | "min" | "h";
export const UNIT_SECONDS: Record<DurationUnit, number> = { s: 1, min: 60, h: 3600 };
export const UNIT_NAMES: Record<DurationUnit, string> = { s: "Seconds", min: "Minutes", h: "Hours" };
const ORDER: DurationUnit[] = ["s", "min", "h"];

/** The units a duration kept in `base` may be shown in: `base` and every larger one that fits under `max`. */
export function unitsFor(base: DurationUnit, max?: number): DurationUnit[] {
  return ORDER.filter((u) => UNIT_SECONDS[u] >= UNIT_SECONDS[base] && (u === base || max === undefined || UNIT_SECONDS[u] / UNIT_SECONDS[base] <= max));
}

/** `value` (in `base`) as an amount of the largest unit of `units` that shows it as a whole number; 0 stays in `base`. */
export function splitDuration(value: number, base: DurationUnit, units: readonly DurationUnit[] = unitsFor(base)): { amount: number; unit: DurationUnit } {
  if (!Number.isFinite(value) || value === 0) return { amount: 0, unit: base };
  for (const u of [...ORDER].reverse()) {
    if (!units.includes(u)) continue;
    const per = UNIT_SECONDS[u] / UNIT_SECONDS[base];
    if (per >= 1 && value % per === 0) return { amount: value / per, unit: u };
  }
  return { amount: value, unit: base };
}

/** `amount` of `unit` as a whole number of `base`. */
export function joinDuration(amount: number, unit: DurationUnit, base: DurationUnit): number {
  return Math.round((Number.isFinite(amount) ? amount : 0) * (UNIT_SECONDS[unit] / UNIT_SECONDS[base]));
}

/** A duration written short: "30 s", "5 min", "2 h", "1 day" for whole days. */
export function durationLabel(value: number, base: DurationUnit): string {
  const seconds = value * UNIT_SECONDS[base];
  if (seconds !== 0 && seconds % 86_400 === 0) {
    const days = seconds / 86_400;
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  const { amount, unit } = splitDuration(value, base);
  return `${amount} ${unit}`;
}
