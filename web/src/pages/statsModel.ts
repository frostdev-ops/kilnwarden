// The overview's server stats cards as a list of tiles (0.2.0, Kiln.Admin's server_stats plus the metrics topic's newest
// window): what each tile says and which it leaves out. A part the server could not read is left out, not shown as zero.
import type { MetricsPush, ServerStats } from "@kiln/admin-ui";
import { ago, bytes, count, duration, millis } from "../ui/format";

export interface Tile {
  key: string;
  label: string;
  value: string;
  sub?: string;
  /** "live": from the metrics topic (changes every 2 s) */
  live?: boolean;
}

/** The median of a window, or its average where this Kiln.Admin has no p50 yet (then the label says average). */
const mid = (s: { avg: number; p50?: number }) => (s.p50 ?? s.avg);
const kind = (s: { p50?: number }) => (s.p50 === undefined ? "average" : "median");

const LIVE_WAITING: Tile[] = [
  { key: "frame", label: "Frame time", value: "–", sub: "waiting for the first window", live: true },
  { key: "tick", label: "Tick time", value: "–", sub: "waiting for the first window", live: true },
  { key: "cpu", label: "CPU", value: "–", live: true },
  { key: "memory", label: "Memory", value: "–", live: true },
  { key: "gc", label: "GC pauses", value: "–", live: true },
];

/** The tiles, in the order the card draws them. `now` is for "last saved N min ago" (a test hands one in). `expectLive`: the
 *  server offers the metrics topic, so its tiles hold their places (a dash) until the first window arrives: the card does not
 *  grow a row two seconds after it is drawn. */
export function statsTiles(stats: ServerStats | undefined, metrics: MetricsPush | null | undefined, now = Date.now(), expectLive = false): Tile[] {
  const out: Tile[] = [];
  if (stats) {
    out.push({ key: "uptime", label: "Up for", value: duration(stats.uptimeSeconds), sub: stats.startedAt ? `since ${new Date(stats.startedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : undefined });
    out.push({ key: "players", label: "Players", value: stats.slots ? `${stats.players} / ${stats.slots}` : String(stats.players), sub: stats.slots ? "online / slots" : "online" });
    out.push({ key: "kiln", label: "Kiln", value: stats.kilnVersion, sub: `mod API ${stats.apiVersion}` });
    if (stats.gameBuild) out.push({ key: "build", label: "Game build", value: stats.gameBuild, sub: "Steam build id" });
  }
  if (!metrics && expectLive && stats) out.push(...LIVE_WAITING);
  if (metrics) {
    const f = metrics.frameMs;
    out.push({ key: "frame", label: `Frame time, ${kind(f)}`, value: millis(mid(f)), sub: `p95 ${millis(f.p95)}, max ${millis(f.max)}`, live: true });
    if (metrics.tickMs) {
      const t = metrics.tickMs;
      out.push({ key: "tick", label: `Tick time, ${kind(t)}`, value: millis(mid(t)), sub: `p95 ${millis(t.p95)}, max ${millis(t.max)}`, live: true });
    }
    if (metrics.cpu.percent !== null) out.push({ key: "cpu", label: "CPU", value: `${Math.round(metrics.cpu.percent)} %`, sub: `${metrics.cpu.cores} cores (100 % = one)`, live: true });
    out.push({ key: "memory", label: "Memory", value: bytes(metrics.memory.workingSet), sub: `managed heap ${bytes(metrics.memory.managedHeap)}`, live: true });
    out.push({ key: "gc", label: "GC pauses", value: millis(metrics.gcPauseMs), sub: `in the last ${Math.round(metrics.windowS)} s`, live: true });
  }
  if (stats) {
    if (stats.entities !== null) out.push({ key: "entities", label: "Entities", value: count(stats.entities), sub: "in the world" });
    if (stats.saveBytes !== null || stats.lastSaved) {
      const auto = stats.autosaveSeconds ? `autosave every ${duration(stats.autosaveSeconds)}` : "autosave off or unknown";
      out.push({ key: "save", label: "World save", value: stats.saveBytes !== null ? bytes(stats.saveBytes) : "–", sub: stats.worldFile ?? undefined });
      out.push({ key: "saved", label: "Last saved", value: stats.lastSaved ? ago(stats.lastSaved, now) : "not yet", sub: auto });
    }
  }
  return out;
}
