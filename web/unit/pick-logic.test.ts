// The picker kit's logic (src/ui/pick), apart from the controls that draw it: how typing narrows a searchable list,
// one step of an amount inside its range, a duration as an amount and a unit, times of day and the month a calendar
// shows, a pasted list of values, and "hold to confirm" as a state machine.
import { describe, expect, test } from "bun:test";
import { dayKey, formatTime, fromLocalValue, monthGrid, parseTime, sortTimes, toLocalValue } from "../src/ui/pick/clock";
import { ARMED_MS, ARM_GAP_MS, HOLD_IDLE, HOLD_SLOP_PX, holdProgress, holdStep, holdStrayed, type HoldState } from "../src/ui/pick/hold";
import { modalHost } from "../src/ui/pick/Popover";
import { clamp, clampStep, decimalsOf, durationLabel, joinDuration, rangeError, splitDuration, unitsFor } from "../src/ui/pick/numbers";
import { fold, groupOptions, rankAll, rankOptions } from "../src/ui/pick/rank";
import { addTokens, splitTokens } from "../src/ui/pick/tokens";
import { customZone, WEEKDAYS, zoneOffset, zoneOptions } from "../src/ui/pick/zones";

describe("a searchable list", () => {
  const options = [
    { value: "game:torch", label: "Torch", keywords: "light fire" },
    { value: "game:wood_logs", label: "Wood Logs" },
    { value: "game:storm_staff", label: "Staff of Storms", sub: "weapon" },
    { value: "game:logbook", label: "Captain's Logbook" },
    { value: "tor-relay", label: "Relay", keywords: "onion" },
    { value: "game:zurich_map", label: "Zürich Map" },
  ];
  const labels = (q: string) => rankOptions(options, q).map((o) => o.label);

  test("an empty query lists everything in the order given", () => {
    expect(labels("")).toEqual(options.map((o) => o.label));
    expect(labels("   ")).toEqual(options.map((o) => o.label));
  });
  test("a label that starts with what was typed comes first, then a word that does, then the value or a keyword, then the rest", () => {
    // "Torch" starts with it; "Staff of Storms" has it inside a word; "Relay" only by its value
    expect(labels("tor")).toEqual(["Torch", "Relay", "Staff of Storms"]);
    // a word of the label before a label that only holds it
    expect(labels("log")).toEqual(["Wood Logs", "Captain's Logbook"]);
  });
  test("keywords, values and the second line find an option; nothing else does", () => {
    expect(labels("fire")).toEqual(["Torch"]);
    expect(labels("onion")).toEqual(["Relay"]);
    expect(labels("weapon")).toEqual(["Staff of Storms"]);
    expect(labels("game:wood")).toEqual(["Wood Logs"]);
    expect(labels("dragon")).toEqual([]);
  });
  test("every word typed must be there, in any order, whatever the case or the accents", () => {
    expect(labels("storms staff")).toEqual(["Staff of Storms"]);
    expect(labels("staff torch")).toEqual([]);
    expect(labels("ZURICH")).toEqual(["Zürich Map"]);
    expect(fold("Zürich Ångström")).toBe("zurich angstrom");
  });
  test("a list the server narrowed keeps every option it sent: the ones that match what was typed first, the others after", () => {
    // the server matched "wood" on an id the labels do not show
    const sent = [{ value: "a1f3", label: "Plank" }, { value: "game:wood_logs", label: "Wood Logs" }, { value: "77c0", label: "Timber Wall" }];
    expect(rankAll(sent, "wood").map((o) => o.label)).toEqual(["Wood Logs", "Plank", "Timber Wall"]);
    expect(rankAll(sent, "").map((o) => o.label)).toEqual(["Plank", "Wood Logs", "Timber Wall"]);
    expect(rankAll(sent, "zzz").map((o) => o.label)).toEqual(["Plank", "Wood Logs", "Timber Wall"]);
    expect(rankAll([], "x")).toEqual([]);
  });
  test("options of one group stand together where the group's first one is, and a long list is cut with a count", () => {
    const zones = [{ value: "UTC", label: "UTC" }, { value: "a", label: "Berlin", group: "Europe" }, { value: "b", label: "Denver", group: "America" }, { value: "c", label: "Paris", group: "Europe" }];
    const g = groupOptions(zones);
    expect(g.groups.map((x) => [x.name, x.options.map((o) => o.label)])).toEqual([["", ["UTC"]], ["Europe", ["Berlin", "Paris"]], ["America", ["Denver"]]]);
    expect(g.more).toBe(0);
    const many = Array.from({ length: 450 }, (_, i) => ({ value: `v${i}`, label: `Item ${i}` }));
    const cut = groupOptions(rankOptions(many, "item"), 200);
    expect(cut.groups[0].options.length).toBe(200);
    expect(cut.more).toBe(250);
  });
});

describe("one step of an amount", () => {
  test("up and down by the step, kept inside the range", () => {
    expect(clampStep(5, 1, { min: 0, max: 10 })).toBe(6);
    expect(clampStep(5, -1, { min: 0, max: 10 })).toBe(4);
    expect(clampStep(10, 1, { min: 0, max: 10 })).toBe(10);
    expect(clampStep(0, -10, { min: 0, max: 10 })).toBe(0);
    expect(clampStep(95, 10, { min: 0, max: 100, step: 1 })).toBe(100);
    expect(clampStep(300, 1, { step: 60 })).toBe(360);
    expect(clampStep(7, -1, {})).toBe(6);
  });
  test("decimal steps leave no rounding dust", () => {
    expect(clampStep(0.1, 1, { step: 0.1 })).toBe(0.2);
    expect(clampStep(0.7, 1, { step: 0.1 })).toBe(0.8);
    expect(clampStep(1.25, -1, { step: 0.25, min: 0 })).toBe(1);
    expect(decimalsOf(0.25)).toBe(2);
    expect(decimalsOf(3)).toBe(0);
    expect(decimalsOf(1e-7)).toBe(7);
  });
  test("a value that is not a number starts from the range's start", () => {
    expect(clampStep(Number.NaN, 1, { min: 5, max: 9 })).toBe(6);
    expect(clamp(Number.NaN, { min: 5 })).toBe(5);
    expect(clamp(12, { min: 5, max: 9 })).toBe(9);
    expect(clamp(-3, {})).toBe(-3);
  });
  test("the sentence for a number outside its range is the number field's", () => {
    expect(rangeError(0, 65535)).toBe("A number, 0 to 65535.");
    expect(rangeError(5)).toBe("A number, at least 5.");
    expect(rangeError(undefined, 60)).toBe("A number, at most 60.");
    expect(rangeError()).toBe("A number.");
  });
});

describe("a duration as an amount and a unit", () => {
  test("the largest unit that shows it as a whole number", () => {
    expect(splitDuration(3600, "s")).toEqual({ amount: 1, unit: "h" });
    expect(splitDuration(300, "s")).toEqual({ amount: 5, unit: "min" });
    expect(splitDuration(90, "s")).toEqual({ amount: 90, unit: "s" });
    expect(splitDuration(180, "min")).toEqual({ amount: 3, unit: "h" });
    expect(splitDuration(45, "min")).toEqual({ amount: 45, unit: "min" });
    expect(splitDuration(0, "s")).toEqual({ amount: 0, unit: "s" });
    expect(splitDuration(5, "h")).toEqual({ amount: 5, unit: "h" });
  });
  test("only the units on offer are used", () => {
    expect(splitDuration(3600, "s", ["s", "min"])).toEqual({ amount: 60, unit: "min" });
    expect(splitDuration(3600, "s", ["s"])).toEqual({ amount: 3600, unit: "s" });
  });
  test("the units a range reaches: never smaller than the page's own, never larger than its most", () => {
    expect(unitsFor("s")).toEqual(["s", "min", "h"]);
    expect(unitsFor("s", 3600)).toEqual(["s", "min", "h"]);
    expect(unitsFor("s", 300)).toEqual(["s", "min"]);
    expect(unitsFor("s", 30)).toEqual(["s"]);
    expect(unitsFor("min", 1440)).toEqual(["min", "h"]);
    expect(unitsFor("min", 45)).toEqual(["min"]);
    expect(unitsFor("h", 168)).toEqual(["h"]);
  });
  test("an amount of a unit goes back as a whole number of the page's unit", () => {
    expect(joinDuration(5, "min", "s")).toBe(300);
    expect(joinDuration(2, "h", "min")).toBe(120);
    expect(joinDuration(1.5, "min", "s")).toBe(90);
    expect(joinDuration(7, "s", "s")).toBe(7);
    expect(joinDuration(Number.NaN, "min", "s")).toBe(0);
  });
  test("written short, with days for whole days", () => {
    expect(durationLabel(30, "s")).toBe("30 s");
    expect(durationLabel(300, "s")).toBe("5 min");
    expect(durationLabel(7200, "s")).toBe("2 h");
    expect(durationLabel(1440, "min")).toBe("1 day");
    expect(durationLabel(10080, "min")).toBe("7 days");
    expect(durationLabel(90, "s")).toBe("90 s");
    expect(durationLabel(0, "s")).toBe("0 s");
  });
});

describe("times of day", () => {
  test("what a time may look like", () => {
    expect(parseTime("06:05")).toEqual({ h: 6, m: 5 });
    expect(parseTime("6:5")).toEqual({ h: 6, m: 5 });
    expect(parseTime(" 23:59 ")).toEqual({ h: 23, m: 59 });
    expect(parseTime("7")).toEqual({ h: 7, m: 0 });
    expect(parseTime("0730")).toEqual({ h: 7, m: 30 });
    expect(parseTime("7.30")).toEqual({ h: 7, m: 30 });
    expect(parseTime("7h30")).toEqual({ h: 7, m: 30 });
  });
  test("what is not a time", () => {
    for (const bad of ["", "24:00", "12:60", "noon", "1:2:3", "-1:00", "123"]) expect(parseTime(bad)).toBeNull();
  });
  test("written with two digits each, and a list of them sorted with each once", () => {
    expect(formatTime(6, 5)).toBe("06:05");
    expect(formatTime(0, 0)).toBe("00:00");
    expect(formatTime(24, 60)).toBe("00:00");
    expect(sortTimes(["20:00", "6:00", "06:00", "nope", "12:30"])).toEqual(["06:00", "12:30", "20:00"]);
    expect(sortTimes([])).toEqual([]);
  });
});

describe("the month a calendar shows", () => {
  test("six weeks of seven days, starting on the week's first day, the month's days marked", () => {
    // November 2026 starts on a Sunday
    const mon = monthGrid(2026, 10, 1);
    expect(mon.length).toBe(6);
    expect(mon.every((w) => w.length === 7)).toBe(true);
    expect(mon[0][0]).toEqual({ y: 2026, m: 9, d: 26, inMonth: false });
    expect(mon[0][6]).toEqual({ y: 2026, m: 10, d: 1, inMonth: true });
    expect(mon.flat().filter((d) => d.inMonth).length).toBe(30);
    const sun = monthGrid(2026, 10, 0);
    expect(sun[0][0]).toEqual({ y: 2026, m: 10, d: 1, inMonth: true });
    expect(sun[5][6]).toEqual({ y: 2026, m: 11, d: 12, inMonth: false });
  });
  test("December runs into the next year, a leap February has 29 days", () => {
    const dec = monthGrid(2026, 11, 1);
    expect(dec[5][6].y).toBe(2027);
    expect(monthGrid(2028, 1, 1).flat().filter((d) => d.inMonth).length).toBe(29);
    expect(monthGrid(2027, 1, 1).flat().filter((d) => d.inMonth).length).toBe(28);
  });
  test("a day's key sorts as its date", () => {
    expect(dayKey(2026, 10, 9)).toBe("2026-11-09");
    expect(dayKey(2026, 0, 31) < dayKey(2026, 1, 1)).toBe(true);
  });
});

describe("a moment as the browser's local text", () => {
  test("there and back", () => {
    const d = new Date(2026, 10, 29, 6, 5);
    expect(toLocalValue(d)).toBe("2026-11-29T06:05");
    expect(fromLocalValue("2026-11-29T06:05")?.getTime()).toBe(d.getTime());
    expect(toLocalValue(fromLocalValue("2027-01-01T00:00")!)).toBe("2027-01-01T00:00");
  });
  test("a date alone is its midnight; seconds are taken and dropped", () => {
    expect(toLocalValue(fromLocalValue("2026-11-29")!)).toBe("2026-11-29T00:00");
    expect(toLocalValue(fromLocalValue("2026-11-29T06:05:59")!)).toBe("2026-11-29T06:05");
  });
  test("what names no moment", () => {
    for (const bad of ["", "tomorrow", "2026-02-31T10:00", "2026-11-29T25:00", "2026-13-01T00:00", "2026-11-29 06:05"]) expect(fromLocalValue(bad)).toBeNull();
    expect(toLocalValue(new Date(Number.NaN))).toBe("");
  });
});

describe("a list of values typed or pasted", () => {
  test("one per line or between commas, trimmed, without the empty ones", () => {
    expect(splitTokens("a, b\n c\r\n\n,d ,")).toEqual(["a", "b", "c", "d"]);
    expect(splitTokens("   ")).toEqual([]);
    expect(splitTokens("one value with spaces")).toEqual(["one value with spaces"]);
  });
  test("adding keeps each value once, refuses what the page refuses, and stops at the most allowed", () => {
    const ip = (s: string) => (/^\d+\.\d+\.\d+\.\d+$/.test(s) ? null : "Not an address.");
    const r = addTokens(["10.0.0.1"], "10.0.0.2, 10.0.0.1, nope\n10.0.0.3", { validate: ip });
    expect(r.next).toEqual(["10.0.0.1", "10.0.0.2", "10.0.0.3"]);
    expect(r.refused).toEqual([{ item: "nope", why: "Not an address." }]);
    const full = addTokens(["a", "b"], "c, d", { max: 3 });
    expect(full.next).toEqual(["a", "b", "c"]);
    expect(full.refused).toEqual([{ item: "d", why: "At most 3." }]);
    const same = ["x"];
    expect(addTokens(same, "x").next).toEqual(["x"]);
    expect(same).toEqual(["x"]);
  });
});

describe("hold to confirm", () => {
  const holdMs = 900;
  const down = (s: HoldState, at: number) => holdStep(s, { type: "down", at });

  test("held for the whole time, it confirms once and is idle again", () => {
    let r = down(HOLD_IDLE, 1000);
    expect(r).toEqual({ state: { phase: "holding", since: 1000, note: "" }, confirm: false });
    r = holdStep(r.state, { type: "tick", at: 1500, holdMs });
    expect(r.confirm).toBe(false);
    expect(holdProgress(r.state, 1450, holdMs)).toBeCloseTo(0.5);
    r = holdStep(r.state, { type: "tick", at: 1900, holdMs });
    expect(r).toEqual({ state: HOLD_IDLE, confirm: true });
    // the release that follows does nothing more
    expect(holdStep(r.state, { type: "up", at: 1950, holdMs })).toEqual({ state: HOLD_IDLE, confirm: false });
  });
  test("a release at the end confirms even when no frame came in between", () => {
    const r = holdStep(down(HOLD_IDLE, 0).state, { type: "up", at: 900, holdMs });
    expect(r.confirm).toBe(true);
  });
  test("released early, it is armed: a second press confirms, so nobody has to hold", () => {
    const r = holdStep(down(HOLD_IDLE, 0).state, { type: "up", at: 300, holdMs });
    expect(r).toEqual({ state: { phase: "armed", since: 300, note: "again" }, confirm: false });
    // the same press's own click, or a double-click's second one, comes too soon to count
    expect(holdStep(r.state, { type: "click", at: 310 })).toEqual({ state: r.state, confirm: false });
    expect(holdStep(r.state, { type: "click", at: 300 + ARM_GAP_MS - 1 }).confirm).toBe(false);
    expect(holdStep(r.state, { type: "click", at: 300 + ARM_GAP_MS })).toEqual({ state: HOLD_IDLE, confirm: true });
  });
  test("a pointer that leaves, or a button that loses the focus, lets go", () => {
    const r = holdStep(down(HOLD_IDLE, 0).state, { type: "cancel" });
    expect(r.state.phase).toBe("idle");
    expect(r.confirm).toBe(false);
    expect(holdStep(HOLD_IDLE, { type: "cancel" })).toEqual({ state: HOLD_IDLE, confirm: false });
  });
  test("an activation that is not a press arms it; the second one confirms", () => {
    const armed = holdStep(HOLD_IDLE, { type: "click", at: 50 });
    expect(armed).toEqual({ state: { phase: "armed", since: 50, note: "again" }, confirm: false });
    // a press while armed does not start a hold; its click is the second activation
    expect(down(armed.state, 100).state).toBe(armed.state);
    expect(holdStep(armed.state, { type: "click", at: 200 }).confirm).toBe(false); // too soon after the first
    expect(holdStep(armed.state, { type: "click", at: 50 + ARM_GAP_MS })).toEqual({ state: HOLD_IDLE, confirm: true });
  });
  test("armed for five seconds, then idle again without confirming", () => {
    const armed = holdStep(HOLD_IDLE, { type: "click", at: 0 }).state;
    expect(holdStep(armed, { type: "timeout", at: ARMED_MS - 1 }).state).toBe(armed);
    expect(holdStep(armed, { type: "timeout", at: ARMED_MS })).toEqual({ state: HOLD_IDLE, confirm: false });
  });
  test("an armed confirmation is discarded on blur or disable", () => {
    const armed = holdStep(HOLD_IDLE, { type: "click", at: 0 }).state;
    const canceled = holdStep(armed, { type: "cancel" }).state;
    expect(holdStep(canceled, { type: "click", at: 1000 }).confirm).toBe(false);
  });
  test("an expired activation cannot confirm while the timeout is queued", () => {
    const armed = holdStep(HOLD_IDLE, { type: "click", at: 100 }).state;
    expect(holdStep(armed, { type: "click", at: 100 + ARMED_MS })).toEqual({ state: HOLD_IDLE, confirm: false });
  });
  test("the fill runs from nothing to full and never past it", () => {
    const s: HoldState = { phase: "holding", since: 100, note: "" };
    expect(holdProgress(s, 100, holdMs)).toBe(0);
    expect(holdProgress(s, 5000, holdMs)).toBe(1);
    expect(holdProgress(HOLD_IDLE, 5000, holdMs)).toBe(0);
  });
  test("a press that wanders is a scroll or a drag away, not a hold: past the slop, or off the button", () => {
    const box = { left: 0, top: 0, right: 200, bottom: 44 };
    const from = { x: 100, y: 22 };
    // a finger's tremble stays a press
    expect(holdStrayed(from, { x: 104, y: 25 }, box)).toBe(false);
    expect(holdStrayed(from, { x: 100 + HOLD_SLOP_PX, y: 22 }, box)).toBe(false);
    // a swipe to scroll, even one that stays on the button
    expect(holdStrayed(from, { x: 100, y: 22 + HOLD_SLOP_PX + 1 }, box)).toBe(true);
    expect(holdStrayed(from, { x: 160, y: 22 }, box)).toBe(true);
    // off the button, however little it moved
    expect(holdStrayed({ x: 198, y: 22 }, { x: 203, y: 22 }, box)).toBe(true);
  });
});

describe("what the pages hand to the pickers", () => {
  test("the days of the week, Monday first", () => {
    expect(WEEKDAYS.map((d) => d.value)).toEqual(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
    expect(WEEKDAYS[0].label).toBe("Mon");
  });
  test("custom time zones accept the native server IDs the browser cannot list", () => {
    expect(customZone.validate("W. Europe Standard Time")).toBeNull();
    expect(customZone.validate("Eastern Standard Time")).toBeNull();
    expect(customZone.validate("Australia/Eucla")).toBeNull();
    expect(customZone.validate("a".repeat(65))).toBeTruthy();
  });
  test("time zones: UTC and the server's own first, then each zone under its region with its offset", () => {
    const zones = zoneOptions(new Date(Date.UTC(2026, 0, 15, 12)));
    expect(zones[0]).toMatchObject({ value: "UTC", label: "UTC", sub: "UTC+00:00" });
    expect(zones[1]).toMatchObject({ value: "local", label: "The server's own time zone" });
    const berlin = zones.find((z) => z.value === "Europe/Berlin")!;
    expect(berlin).toMatchObject({ label: "Berlin", group: "Europe", sub: "UTC+01:00" });
    const ny = zones.find((z) => z.value === "America/New_York")!;
    expect(ny).toMatchObject({ label: "New York", group: "America", sub: "UTC-05:00" });
    expect(new Set(zones.map((z) => z.value)).size).toBe(zones.length);
    // found by its id as the server writes it, and by its city
    expect(rankOptions(zones, "europe/berlin")[0].value).toBe("Europe/Berlin");
    expect(rankOptions(zones, "new york")[0].value).toBe("America/New_York");
  });
  test("an offset follows summer time, has minutes where a zone has them, and is empty for a zone nobody knows", () => {
    expect(zoneOffset("Europe/Berlin", new Date(Date.UTC(2026, 6, 15, 12)))).toBe("UTC+02:00");
    expect(zoneOffset("Asia/Kolkata", new Date(Date.UTC(2026, 0, 15, 12)))).toBe("UTC+05:30");
    expect(zoneOffset("Nowhere/Atlantis")).toBe("");
  });
});

describe("where a picker's panel is drawn", () => {
  // a node of a page, as far as the panel's host is concerned: its attributes and its parent
  const node = (attrs: Record<string, string>, parentNode: unknown = null) => ({ getAttribute: (n: string) => attrs[n] ?? null, parentNode });
  test("inside the modal dialog its control is in, so the dialog's screen-reader boundary (aria-modal) keeps it", () => {
    const dialog = node({ role: "dialog", "aria-modal": "true" }, node({}));
    const field = node({ class: "kw-well" }, node({ class: "k-modal-body" }, dialog));
    expect(modalHost(field as never)).toBe(dialog as never);
  });
  test("on the page's body when its control is in no modal dialog", () => {
    expect(modalHost(node({}, node({ role: "dialog" }, node({}))) as never)).toBeNull();
    expect(modalHost(null)).toBeNull();
  });
});
