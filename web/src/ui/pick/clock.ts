// Times of day ("HH:mm"), the month a calendar shows, and a moment as the browser's local "YYYY-MM-DDTHH:mm".

const two = (n: number) => String(n).padStart(2, "0");

export interface TimeOfDay { h: number; m: number }

/** "6", "6:5", "06:05", "0605", "6.05" or "6h05" as hours and minutes; null when it is not a time of day. */
export function parseTime(text: string): TimeOfDay | null {
  const t = text.trim();
  const m = /^(\d{1,2})(?:\s*[:.h]\s*(\d{1,2}))?$/.exec(t) ?? /^(\d{2})(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  return h <= 23 && min <= 59 ? { h, m: min } : null;
}

export function formatTime(h: number, m: number): string {
  return `${two(((Math.trunc(h) % 24) + 24) % 24)}:${two(((Math.trunc(m) % 60) + 60) % 60)}`;
}

/** The valid times of `list` as "HH:mm", each once, earliest first. */
export function sortTimes(list: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const x of list) {
    const t = parseTime(x);
    if (t) seen.add(formatTime(t.h, t.m));
  }
  return [...seen].sort();
}

export interface GridDay { y: number; m: number; d: number; inMonth: boolean }

/** The six weeks a calendar shows for a month (`month` 0 to 11), weeks starting on `weekStart` (0 Sunday to 6 Saturday). */
export function monthGrid(year: number, month: number, weekStart = 1): GridDay[][] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const weeks: GridDay[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: GridDay[] = [];
    for (let i = 0; i < 7; i++) {
      const day = new Date(year, month, 1 - lead + w * 7 + i);
      row.push({ y: day.getFullYear(), m: day.getMonth(), d: day.getDate(), inMonth: day.getMonth() === first.getMonth() && day.getFullYear() === first.getFullYear() });
    }
    weeks.push(row);
  }
  return weeks;
}

/** A moment as "YYYY-MM-DDTHH:mm" in the browser's own time zone (what a datetime-local input holds). */
export function toLocalValue(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getFullYear()).padStart(4, "0")}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** The moment "YYYY-MM-DDTHH:mm" (or a date alone: its midnight) names in the browser's own time zone; null when it names none. */
export function fromLocalValue(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  // 31 February and 25:00 roll over: they name no moment
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getHours() !== h || date.getMinutes() !== mi) return null;
  return date;
}

/** "YYYY-MM-DD" of a day. */
export const dayKey = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${two(m + 1)}-${two(d)}`;

/** The first day of the week where the browser's language is spoken (0 Sunday to 6 Saturday); Monday when unknown. */
export function weekStart(locale?: string): number {
  try {
    const loc = new Intl.Locale(locale ?? new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { weekInfo?: { firstDay?: number }; getWeekInfo?: () => { firstDay?: number } };
    const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    return typeof first === "number" ? first % 7 : 1;
  } catch {
    return 1;
  }
}
