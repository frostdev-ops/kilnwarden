// Lists the pages hand to the pickers: the time zones a schedule may run in, and the days of the week.
import type { ComboOption } from "./rank";

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export const WEEKDAYS: { value: Weekday; label: string }[] = [
  { value: "mon", label: "Mon" }, { value: "tue", label: "Tue" }, { value: "wed", label: "Wed" }, { value: "thu", label: "Thu" },
  { value: "fri", label: "Fri" }, { value: "sat", label: "Sat" }, { value: "sun", label: "Sun" },
];

/** A typed zone not listed by this browser. */
export const customZone = {
  hint: "a zone id the server knows, as typed",
  validate: (id: string) => id.length > 64 ? "A time zone id can have up to 64 characters." : null,
};

/** A few zones for a browser that cannot list them all. */
const COMMON = ["Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Moscow", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Sao_Paulo", "Asia/Dubai", "Asia/Kolkata", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland"];

/** "UTC+01:00" for the zone at `now`; "" when the browser does not know the zone. */
export function zoneOffset(zone: string, now: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "";
    const m = /GMT([+-]\d{1,2})(?::(\d{2}))?/.exec(part);
    if (!m) return part.startsWith("GMT") ? "UTC+00:00" : "";
    const sign = m[1].startsWith("-") ? "-" : "+";
    return `UTC${sign}${String(Math.abs(Number(m[1]))).padStart(2, "0")}:${m[2] ?? "00"}`;
  } catch {
    return "";
  }
}

/** Every time zone the browser knows, for a searchable picker: UTC and the server's own first, then each zone under
 *  its region with its offset now. The value is the zone's id ("Europe/Berlin"), "UTC" or "local". */
export function zoneOptions(now: Date = new Date()): ComboOption[] {
  let ids: string[] = COMMON;
  try {
    const all = (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
    if (all?.length) ids = all;
  } catch {
    // the short list
  }
  const out: ComboOption[] = [
    { value: "UTC", label: "UTC", sub: "UTC+00:00", group: "Usual", keywords: "gmt zulu universal" },
    { value: "local", label: "The server's own time zone", group: "Usual", keywords: "local server machine" },
  ];
  for (const id of ids) {
    if (id === "UTC" || !id.includes("/")) continue;
    const cut = id.indexOf("/");
    const place = id.slice(cut + 1).replaceAll("_", " ").replaceAll("/", " / ");
    out.push({ value: id, label: place, sub: zoneOffset(id, now) || undefined, group: id.slice(0, cut), keywords: `${id} ${id.replaceAll("_", " ")}` });
  }
  return out;
}
