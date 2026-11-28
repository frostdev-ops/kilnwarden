// 0.1.5 (Genshi on Nexus 301): keep-K's "would delete" lines, the supervision page's words, and its place in the nav.
import { expect, test } from "bun:test";
import { backoffText, crashRule, parseBackoff, phaseLine, retentionLines, type RetentionPreview, type SupervisorState } from "../src/api/ops";
import { ENTRIES } from "../src/state/nav";

const b = (folder: string) => ({ folder, name: folder, created: "2026-11-28T04:00:00Z" });
const preview = (o: Partial<RetentionPreview>): RetentionPreview => ({
  keep: 3, own: 0, keeps: [], deletesNow: [], deletesAfterNext: [], note: null, canDelete: true,
  rule: "Only backups this schedule made are ever deleted: never one made by hand, by an update, or by another schedule.", ...o,
});

test("the preview says what goes now and after the next backup, and that nothing else ever goes", () => {
  const p = retentionLines(preview({ own: 5, keeps: [b("c"), b("d"), b("e")], deletesNow: [b("a"), b("b")], deletesAfterNext: [b("e")] }));
  expect(p).toEqual([
    "Deleted at its next run: a, b.",
    "Then, after the next backup: e.",
    "Only backups this schedule made are ever deleted: never one made by hand, by an update, or by another schedule.",
  ]);
  expect(retentionLines(preview({ note: "a new schedule has made no backups yet" }))[0]).toBe(
    "Nothing to delete now: a new schedule has made no backups yet. After 3 backups, each new one replaces this schedule's oldest.");
  expect(retentionLines(preview({ own: 2, keeps: [b("a"), b("b")] }))[0]).toBe("Nothing is deleted now (2 of 3 kept).");
  expect(retentionLines(preview({ canDelete: false, note: "x" }))[0]).toContain("can't delete backups yet");
});

test("the backoff reads as waits and parses from what is typed", () => {
  expect(backoffText([10, 30, 60])).toBe("10 s, then 30 s, then 1 min");
  expect(parseBackoff("10, 30 60")).toEqual([10, 30, 60]);
  expect(parseBackoff("")).toBeNull();
  expect(parseBackoff("10, x")).toBeNull();
  expect(parseBackoff("3601")).toBeNull();
  expect(parseBackoff("1,2,3,4,5,6,7,8,9")).toBeNull();
  expect(parseBackoff("0")).toEqual([0]);
});

test("the crash rule says the limit, that requested restarts count, and that a stop never restarts", () => {
  const on = crashRule({ enabled: true, limit: 3, windowMinutes: 10, backoffSeconds: [10, 30, 60] });
  expect(on).toBe("After a crash the server is started again, waiting 10 s, then 30 s, then 1 min; after 3 restarts in 10 minutes it stays down until it is started by hand. Requested restarts count too. A stop never restarts it.");
  expect(crashRule({ enabled: false, limit: 3, windowMinutes: 10, backoffSeconds: [10] })).toContain("Crash restarts are off");
});

test("the phase line follows the supervisor's state and its heartbeat", () => {
  const s = (o: Partial<SupervisorState>): SupervisorState => ({
    via: "launcher", runId: "r", pid: 1, heartbeat: "2026-11-28T04:00:00Z", phase: "running", nextRestart: null, gaveUp: null, restartsInWindow: 0,
    steamcmd: "steamcmd (PATH)", lastExit: null, lastRestart: null, lastUpdate: null, log: [], ...o,
  });
  expect(phaseLine(null, false)).toContain("No supervisor");
  expect(phaseLine(s({}), true)).toBe("Running and watched.");
  expect(phaseLine(s({}), false)).toContain("Kiln Launcher is not running");
  expect(phaseLine(s({ phase: "waiting", nextRestart: "04:01", restartsInWindow: 1 }), true)).toBe("Restarting at 04:01 (1 restart in the window so far).");
  expect(phaseLine(s({ phase: "gaveUp", gaveUp: "restarted 3 times in 10 minutes" }), true)).toBe("Gave up: restarted 3 times in 10 minutes.");
  expect(phaseLine(s({ via: "kilnctl", phase: "stopped" }), false)).toBe("Stopped on purpose.");
});

test("supervision is a server page next to schedules", () => {
  expect(ENTRIES.supervision).toEqual({ path: "/supervision", group: "server", order: 87 });
});
