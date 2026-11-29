// 0.2.0: the overview's server stats tiles (src/pages/statsModel.ts) and the activity log as the Players page takes it
// (src/pages/activityRows.ts), and the number formats they use.
import { expect, test } from "bun:test";
import type { MetricsPush, ServerStats } from "@kiln/admin-ui";
import type { ActivityOnline, ActivityPlayer } from "../src/api/panel";
import { activityRows } from "../src/pages/activityRows";
import { statsTiles } from "../src/pages/statsModel";
import { bytes, count, millis } from "../src/ui/format";

const NOW = Date.parse("2026-11-29T08:00:00Z");
const stats: ServerStats = {
  startedAt: "2026-11-28T05:57:00.0000000+00:00", uptimeSeconds: 26 * 3600 + 180, kilnVersion: "0.2.0-dev.31.33", apiVersion: "0.2.30", gameBuild: "26430253",
  slots: 16, players: 3, entities: 48211, saveBytes: 73_400_320, worldFile: "3ad85aea", lastSaved: "2026-11-29T07:56:00.0000000+00:00", autosaveSeconds: 300, saveState: "idle",
};
const metrics: MetricsPush = {
  at: NOW, windowS: 2.003, steps: 120, stepsPerS: 59.9, frameMs: { avg: 16.7, p50: 16.5, p95: 18.1, max: 20.3 }, tickMs: { avg: 0.71, p50: 0.55, p95: 2.88, max: 8.1 },
  memory: { workingSet: 1_060_000_000, managedHeap: 21_000_000 }, cpu: { percent: 41.2, cores: 16 }, gcPauseMs: 4, players: 3,
};
const tile = (tiles: ReturnType<typeof statsTiles>, key: string) => tiles.find((t) => t.key === key);

test("every tile of the card, from the stats and the newest metrics window", () => {
  const tiles = statsTiles(stats, metrics, NOW);
  expect(tiles.map((t) => t.key)).toEqual(["uptime", "players", "kiln", "build", "frame", "tick", "cpu", "memory", "gc", "entities", "save", "saved"]);
  expect(tile(tiles, "uptime")!.value).toBe("1 d 2 h");
  expect(tile(tiles, "players")).toMatchObject({ value: "3 / 16", sub: "online / slots" });
  expect(tile(tiles, "kiln")).toMatchObject({ value: "0.2.0-dev.31.33", sub: "mod API 0.2.30" });
  expect(tile(tiles, "build")!.value).toBe("26430253");
  expect(tile(tiles, "frame")).toMatchObject({ label: "Frame time, median", value: "17 ms", sub: "p95 18 ms, max 20 ms", live: true });
  expect(tile(tiles, "tick")).toMatchObject({ label: "Tick time, median", value: "0.6 ms", sub: "p95 2.9 ms, max 8.1 ms" });
  expect(tile(tiles, "cpu")!.value).toBe("41 %");
  expect(tile(tiles, "memory")).toMatchObject({ value: "1011 MB", sub: "managed heap 20.0 MB" });
  expect(tile(tiles, "gc")!.value).toBe("4.0 ms");
  expect(tile(tiles, "entities")!.value).toBe("48,211");
  expect(tile(tiles, "save")).toMatchObject({ value: "70.0 MB", sub: "3ad85aea" });
  expect(tile(tiles, "saved")).toMatchObject({ value: "4 min ago", sub: "autosave every 5 min" });
});

test("a Kiln.Admin without p50 shows the average and says so; a part it could not read is left out, not zero", () => {
  const old: MetricsPush = { ...metrics, frameMs: { avg: 16.7, p95: 18.1, max: 20.3 }, tickMs: null, cpu: { percent: null, cores: 16 } };
  const tiles = statsTiles({ ...stats, gameBuild: null, slots: null, entities: null, saveBytes: null, lastSaved: null, worldFile: null }, old, NOW);
  expect(tile(tiles, "frame")).toMatchObject({ label: "Frame time, average", value: "17 ms", sub: "p95 18 ms, max 20 ms" });
  expect(tile(tiles, "tick")).toBeUndefined();
  expect(tile(tiles, "cpu")).toBeUndefined();
  expect(tile(tiles, "build")).toBeUndefined();
  expect(tile(tiles, "entities")).toBeUndefined();
  expect(tile(tiles, "save")).toBeUndefined();
  expect(tile(tiles, "players")).toMatchObject({ value: "3", sub: "online" });
});

test("before the first metrics push only the stats show; with neither, nothing", () => {
  expect(statsTiles(stats, null, NOW).some((t) => t.live)).toBe(false);
  expect(statsTiles(undefined, null, NOW)).toEqual([]);
  expect(statsTiles(undefined, metrics, NOW).every((t) => t.live)).toBe(true);
});

test("where the metrics topic is offered, its tiles hold their places until the first window (the card does not grow later)", () => {
  const waiting = statsTiles(stats, null, NOW, true);
  const live = statsTiles(stats, metrics, NOW, true);
  expect(waiting.map((t) => t.key)).toEqual(live.map((t) => t.key));
  expect(waiting.filter((t) => t.live).every((t) => t.value === "–")).toBe(true);
  expect(statsTiles(undefined, null, NOW, true)).toEqual([]);
});

test("sizes, times and counts read as words", () => {
  expect([bytes(0), bytes(900), bytes(1536), bytes(73_400_320), bytes(5e9), bytes(null), bytes(-1)]).toEqual(["0 B", "900 B", "1.5 KB", "70.0 MB", "4.7 GB", "–", "–"]);
  expect([millis(0.84), millis(16.6), millis(120.4), millis(undefined)]).toEqual(["0.8 ms", "17 ms", "120 ms", "–"]);
  expect([count(48211), count(0), count(null)]).toEqual(["48,211", "0", "–"]);
});

const player = (o: Partial<ActivityPlayer> & { key: string; name: string }): ActivityPlayer => ({
  steamId: null, online: false, you: false, sessions: 1, seconds7: 0, seconds30: 0, deaths: 0, firstSeen: "2026-11-01T00:00:00Z", lastSeen: "2026-11-20T00:00:00Z", ...o,
});

test("the activity log becomes the Players page's records: session time only while online, the 30-day window named", () => {
  const online: ActivityOnline = { connected: true, live: true, players: [{ key: "a", name: "Ash", steamId: "76561198000000001", since: "2026-11-29T06:30:00Z", seconds: 5400, you: false }] };
  const rows = activityRows([
    player({ key: "a", name: "Ash", steamId: "76561198000000001", online: true, sessions: 12, seconds30: 129600 }),
    player({ key: "b", name: "Bea", sessions: 3, seconds30: 600, lastSeen: "" }),
  ], online);
  expect(rows[0]).toEqual({ steamId: "76561198000000001", name: "Ash", online: true, joins: 12, playedSeconds: 129600, playedDays: 30, sessionSeconds: 5400, firstSeen: "2026-11-01T00:00:00Z", lastSeen: "2026-11-20T00:00:00Z" });
  expect(rows[1]).toMatchObject({ steamId: null, online: false, sessionSeconds: null, lastSeen: null });
  expect(activityRows([], undefined)).toEqual([]);
});
