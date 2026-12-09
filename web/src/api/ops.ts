// The operations routes (docs/step2-lane-b-ops.md): schedules, saved commands, mod updates. Typed, through the same
// request helper as every other route (same-origin JSON, ApiError, the reauth signal). Package uploads go in raw chunks
// below the panel's request-body cap, read from the file slice by slice (a dropped mod is never held whole in memory);
// the SHA-256 is computed in the browser, also slice by slice, so the server can check it.
import { seg, type Api } from "./http";
import { Sha256 } from "./sha256";

export type ScheduleKind = "restart" | "backup" | "announce" | "command";
export type Weekday = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
export const WEEKDAYS: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export type ScheduleWhen =
  | { type: "daily"; times: string[]; days?: Weekday[] | null }
  | { type: "interval"; everyMinutes: number; anchor?: string | null }
  | { type: "once"; at: string };

export interface ScheduleRun {
  at: string;
  schedule: string;
  slot: string | null;
  kind: ScheduleKind;
  outcome: "ok" | "failed" | "refused" | "skipped" | "missed";
  code: string | null;
  message: string | null;
  by: string | null;
}

export interface ScheduleInput {
  name: string;
  enabled: boolean;
  kind: ScheduleKind;
  when: ScheduleWhen;
  timeZone: string;
  skipWhenEmpty: boolean;
  missed: "skip" | "catchUp";
  catchUpMinutes: number;
  params: Record<string, unknown>;
}

export interface Schedule extends ScheduleInput {
  id: string;
  actor: { id: string; name: string };
  created: string;
  updated: string;
  updatedBy: string | null;
  lastSlot: string | null;
  skipSlot: string | null;
  lastRun: ScheduleRun | null;
  nextRun: string | null;
  nextFire: string | null;
  savedCommand?: { id: string; name: string; command: string; changed: boolean } | null;
}

export interface RestartSupport {
  supported: "supported" | "unknown" | string;
  via: string | null;
  code: number | null;
}

export interface ScheduleList {
  schedules: Schedule[];
  restart: RestartSupport | null;
  now: string;
  timeZones: string[];
  localZone: string;
}

export interface SavedCommandInput {
  name: string;
  description?: string | null;
  line: string;
  form?: unknown;
  confirm?: boolean;
  shared?: boolean;
}

export interface SavedCommand extends Required<Omit<SavedCommandInput, "form">> {
  id: string;
  command: string;
  form: unknown;
  owner: { id: string; name: string };
  revision: number;
  created: string;
  updated: string;
  mine: boolean;
  pinned: boolean;
  runnable: boolean;
}

/** What a package is and where it goes on the server (the server's kind detection, as the Kiln Launcher tells mods apart). */
export interface Detected {
  /** kiln-mod, kiln, native, plugin, emf, eml, shroudforge, xhl, engine, loader, modpack, asi, data, save, several, unknown */
  kind: string;
  what: string;
  id: string | null;
  name: string | null;
  version: string | null;
  /** from the server folder, e.g. "kiln/mods/cool-mod" */
  target: string | null;
  side: "server" | "client" | "both" | null;
  clients: "none" | "kiln" | "mod" | null;
  installable: boolean;
  /** client_only, not_stageable, modpack, kiln_loader, several, unknown */
  refusal: string | null;
  message: string | null;
  notes: string[];
}

export interface PackagePlan {
  id: string;
  kind: "mod" | "kiln";
  modId: string | null;
  name: string | null;
  version: string;
  current: string | null;
  folder: string | null;
  /** staged natively as a .kiln package file (Kiln 0.2.0-dev.32.25+) */
  package?: boolean;
  files: number;
  bytes: number;
  sha256: string;
  source: { type: "upload" | "official"; name: string } | { type: "url"; url: string };
  warnings: string[];
  /** minisign: verified (a trusted key, `key` its name), unsigned, unknown_key (`keyId`), invalid (never a plan: 422 bad_signature) */
  signature?: { state: "verified" | "unsigned" | "unknown_key" | "invalid"; key: string | null; keyId: string | null; trustedComment: string | null };
  /** what it is and where it goes (0.1.5) */
  detected?: Detected | null;
  /** install (not on the server yet), update, or kiln */
  change?: "install" | "update" | "kiln";
  created: string;
  expiresAt: string;
}

/** An entry in update_list's staged.replaces: Kiln 0.2.0-dev.32.25+ emits path strings; object form accepted defensively. */
export type StagedReplace = string | { path: string; id?: string; version?: string | null; sha256?: string | null };

/** update_list's unit (admin-protocol.md section 8). */
export interface UpdateUnit {
  unit: string;
  kind: "kiln" | "mod";
  folder: string | null;
  id: string | null;
  /** mod: true for a .kiln package (Kiln 0.2.0-dev.32.25+) */
  package?: boolean | null;
  /** mod: on, off, or null when not installed (Kiln 0.2.0-dev.32.25+) */
  enabled?: boolean | null;
  current: { version: string } | null;
  /** removal: a staged removal (update_remove; version ""); package/replaces: Kiln 0.2.0-dev.32.25+ */
  staged: {
    version: string;
    from: string | null;
    staged: string;
    by: string;
    label: string | null;
    files: number;
    bytes: number;
    removal?: boolean;
    package?: boolean;
    replaces?: StagedReplace[] | null;
  } | null;
  previous: { version: string; replacedBy: string; kept: string; reason: string } | null;
  rollback: { requested: string; by: string } | null;
  probation: { state: string; version: string; error: string | null } | null;
  open: boolean;
}

export type Part<T> = T | { error: { code: string; message: string } };
export const isPartError = <T,>(p: Part<T> | undefined | null): p is { error: { code: string; message: string } } =>
  !!p && typeof p === "object" && "error" in (p as object) && !Array.isArray(p);

export interface ModInfo {
  id: string;
  name?: string;
  version?: string;
  state?: string;
  folder?: string;
  package?: boolean;
  unit?: string | null;
  [k: string]: unknown;
}

/** A folder under kiln/mods and its persistent switch (a .disabled file Kiln skips at the next start). */
/** A mod folder of kiln/mods, or (0.3.0, `package`) a .kiln package file there or, switched off, in kiln/disabled/kiln */
export interface ModFolder { folder: string; id: string | null; name: string | null; version: string | null; disabled: boolean; locked: string | null; package?: boolean }

export interface UpdatesStatus {
  mods: Part<ModInfo[] | { mods: ModInfo[] }>;
  folders?: ModFolder[];
  updates: Part<{ units: UpdateUnit[]; results: unknown[]; incoming: string }>;
  plans: PackagePlan[];
  restart: RestartSupport | null;
  limits: { maxUploadBytes: number; maxDownloadBytes: number; chunkBytes: number };
  allowedOrigins: string[];
  owner: boolean;
  /** may install, update and remove mods (owner accounts, or a role the owner gave updates.install) */
  install?: boolean;
  /** Kiln.Admin has update_remove (Kiln 0.2.0-dev.31.31) */
  canRemove?: boolean;
}

export interface TrustedKey { name: string; publicKey: string }

export interface UpdateSources {
  allowedOrigins: string[];
  maxUploadBytes: number;
  maxDownloadBytes: number;
  maxUnpackedBytes: number;
  maxEntries: number;
  /** minisign public keys (the "RW..." line of a .pub file) the owner trusts */
  trustedKeys?: TrustedKey[];
  /** stage only packages a trusted key signed */
  requireSignature?: boolean;
}

export interface SwitchAnswer { folder: string; id: string | null; enabled: boolean; changed: boolean; now: { ok: boolean; status?: number } | null }

export type ChunkPut = (path: string, bytes: Uint8Array) => Promise<{ received: number }>;

/** PUT raw bytes (an upload chunk), with the same error shape as the JSON helper. */
export function chunkPut(fetchImpl: (i: string, init: RequestInit) => Promise<Response> = (i, init) => fetch(i, init)): ChunkPut {
  return async (path, bytes) => {
    const res = await fetchImpl(path, {
      method: "PUT", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/octet-stream", Accept: "application/json" }, body: bytes as unknown as BodyInit,
    });
    const json = await res.json().catch(() => null) as { received?: number; error?: { message?: string } } | null;
    if (!res.ok) throw new Error(json?.error?.message ?? `upload failed (${res.status})`);
    return { received: json?.received ?? 0 };
  };
}

/** Lower-case hex SHA-256 of the bytes (WebCrypto). */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A file to upload: bytes in memory, or a Blob (a dropped File), which is read slice by slice. */
export type UploadFile = { name: string; bytes: Uint8Array } | { name: string; blob: Blob };

export const uploadSize = (f: UploadFile) => ("bytes" in f ? f.bytes.length : f.blob.size);

/** The bytes [start, end) of the file. */
export async function uploadSlice(f: UploadFile, start: number, end: number): Promise<Uint8Array> {
  if ("bytes" in f) return f.bytes.subarray(start, end);
  return new Uint8Array(await f.blob.slice(start, end).arrayBuffer());
}

export const HASH_SLICE = 4 << 20;

/** Lower-case hex SHA-256 of the file, read in slices (progress 0..1). */
export async function sha256OfFile(f: UploadFile, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<string> {
  const h = new Sha256();
  const n = uploadSize(f);
  for (let off = 0; off < n; off += HASH_SLICE) {
    if (signal?.aborted) throw new DOMException("The upload was cancelled.", "AbortError");
    const end = Math.min(n, off + HASH_SLICE);
    h.update(await uploadSlice(f, off, end));
    onProgress?.(end / n);
  }
  return h.hex();
}

export interface UploadOptions {
  sha256?: string;
  expectId?: string;
  signature?: string;
  /** upload progress 0..1 */
  onProgress?: (f: number) => void;
  /** hashing progress 0..1 (before the upload) */
  onHash?: (f: number) => void;
  /** stops between chunks; the server's upload is removed */
  signal?: AbortSignal;
}

export function opsEndpoints(api: Api, put: ChunkPut = chunkPut()) {
  return {
    // schedules
    schedules: () => api.get<ScheduleList>("/api/schedules"),
    scheduleRuns: (id: string) => api.get<ScheduleRun[]>(`/api/schedules/${seg(id)}/runs`),
    createSchedule: (s: ScheduleInput) => api.post<Schedule>("/api/schedules", s),
    updateSchedule: (id: string, s: ScheduleInput) => api.put<Schedule>(`/api/schedules/${seg(id)}`, s),
    deleteSchedule: (id: string) => api.del<void>(`/api/schedules/${seg(id)}`),
    enableSchedule: (id: string, enabled: boolean) => api.post<Schedule>(`/api/schedules/${seg(id)}/enable`, { enabled }),
    skipNext: (id: string, skip: boolean) => api.post<Schedule>(`/api/schedules/${seg(id)}/skip-next`, { skip }),
    runSchedule: (id: string) => api.post<{ run: ScheduleRun }>(`/api/schedules/${seg(id)}/run`),
    cancelRestart: () => api.post<{ ok: true }>("/api/schedules/restart/cancel"),
    retention: (keep: number, schedule?: string | null) =>
      api.get<RetentionPreview>(`/api/schedules/retention?keep=${keep}${schedule ? `&schedule=${encodeURIComponent(schedule)}` : ""}`),
    // server supervision (0.1.5, Kiln 0.2.0-dev.31.31)
    supervision: () => api.get<Supervision>("/api/supervision"),
    setSupervision: (s: SupervisionInput) => api.put<{ config: SupervisorConfig }>("/api/supervision", s),
    // saved commands
    savedCommands: () => api.get<SavedCommand[]>("/api/saved-commands"),
    pinnedCommands: () => api.get<SavedCommand[]>("/api/saved-commands/pinned"),
    saveCommand: (c: SavedCommandInput) => api.post<SavedCommand>("/api/saved-commands", c),
    updateCommand: (id: string, c: SavedCommandInput) => api.put<SavedCommand>(`/api/saved-commands/${seg(id)}`, c),
    deleteCommand: (id: string) => api.del<void>(`/api/saved-commands/${seg(id)}`),
    pinCommand: (id: string, pinned: boolean) => api.put<{ pinned: boolean }>(`/api/saved-commands/${seg(id)}/pin`, { pinned }),
    runCommand: (id: string, confirmed = false) =>
      api.post<{ ok: true; result: unknown }>(`/api/saved-commands/${seg(id)}/run`, confirmed ? { confirmed: true } : {}),
    // mod updates
    updates: () => api.get<UpdatesStatus>("/api/updates"),
    plan: (id: string) => api.get<PackagePlan>(`/api/updates/plans/${seg(id)}`),
    removePlan: (id: string) => api.del<void>(`/api/updates/plans/${seg(id)}`),
    stage: (id: string, sha256: string, label?: string) => api.post<{ unit: string; note?: string }>(`/api/updates/plans/${seg(id)}/stage`, { sha256, label }),
    cancelUnit: (unit: string) => api.post<unknown>(`/api/updates/units/${seg(unit)}/cancel`),
    rollbackUnit: (unit: string) => api.post<unknown>(`/api/updates/units/${seg(unit)}/rollback`),
    modLifecycle: (verb: "load" | "unload" | "reload", value: string) =>
      api.post<unknown>(`/api/updates/mods/${verb}`, verb === "load" ? { folder: value } : { id: value }),
    fetchUrl: (url: string, sha256: string, expectId?: string, sig: { signature?: string; signatureUrl?: string } = {}) =>
      api.post<PackagePlan>("/api/updates/fetch", { url, sha256, expectId: expectId || undefined, signature: sig.signature || undefined, signatureUrl: sig.signatureUrl || undefined }),
    switchMod: (folder: string, enabled: boolean, now = false) => api.post<SwitchAnswer>("/api/updates/mods/switch", { folder, enabled, now }),
    sources: () => api.get<{ settings: UpdateSources; problems: string[] }>("/api/updates/sources"),
    saveSources: (s: UpdateSources) => api.put<{ ok: true }>("/api/updates/sources", s),
    /** Stages a mod folder's or .kiln package's removal for the next start (Kiln.Admin's update_remove). */
    removeMod: (folder: string, id?: string | null) =>
      api.post<{ unit: string; staged: { version: string; from: string | null; removal?: boolean }; note?: string }>("/api/updates/mods/remove", { folder, id: id || undefined }),
    /** Hashes the file (slice by slice), opens an upload (the server asks for a recent proof here), sends the bytes in
     * chunks read from the file (progress 0..1), finishes it: the plan. An abort between chunks removes the upload. */
    async upload(file: UploadFile, opts: UploadOptions = {}) {
      const total = uploadSize(file);
      const sha256 = opts.sha256 ?? (await sha256OfFile(file, opts.onHash, opts.signal));
      const open = await api.post<{ id: string; chunkBytes: number }>("/api/updates/uploads", { name: file.name, size: total, sha256, signature: opts.signature || undefined });
      for (let off = 0; off < total; off += open.chunkBytes) {
        if (opts.signal?.aborted) {
          await api.del<void>(`/api/updates/plans/${seg(open.id)}`).catch(() => undefined);
          throw new DOMException("The upload was cancelled.", "AbortError");
        }
        const end = Math.min(total, off + open.chunkBytes);
        await put(`/api/updates/uploads/${seg(open.id)}?offset=${off}`, await uploadSlice(file, off, end));
        opts.onProgress?.(end / total);
      }
      return api.post<PackagePlan>(`/api/updates/uploads/${seg(open.id)}/finish`, { expectId: opts.expectId || undefined });
    },
  };
}

export type OpsEndpoints = ReturnType<typeof opsEndpoints>;

/** "06:00, 18:30" -> ["06:00", "18:30"] (sorted, unique, only valid HH:mm). */
export function parseTimes(text: string): string[] {
  const out = new Set<string>();
  for (const t of text.split(/[\s,;]+/)) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
    if (!m) continue;
    const h = Number(m[1]), min = Number(m[2]);
    if (h < 24 && min < 60) out.add(`${String(h).padStart(2, "0")}:${m[2]}`);
  }
  return [...out].sort();
}

/** A plain-language line for a schedule's rule. */
export function describeWhen(w: ScheduleWhen, zone: string): string {
  switch (w.type) {
    case "daily": {
      const days = w.days?.length ? w.days.join(", ") : "every day";
      return `${days} at ${w.times.join(", ")} (${zone})`;
    }
    case "interval":
      return w.everyMinutes % 60 === 0 ? `every ${w.everyMinutes / 60} h` : `every ${w.everyMinutes} min`;
    case "once":
      return `once, ${new Date(w.at).toLocaleString()}`;
  }
}

/** Bytes as KiB/MiB. */
export function size(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1 << 20) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1 << 20)).toFixed(1)} MiB`;
}

// ---- keep-K and server supervision (0.1.5; Genshi on Nexus 301) ----

export interface RetainedBackup {
  folder: string;
  name: string;
  created: string;
}

/** GET /api/schedules/retention: what keep-K keeps and deletes (only the schedule's own backups). */
export interface RetentionPreview {
  keep: number;
  /** backups this schedule made that are still there */
  own: number;
  keeps: RetainedBackup[];
  deletesNow: RetainedBackup[];
  deletesAfterNext: RetainedBackup[];
  note: string | null;
  /** this Kiln has backup_delete (0.2.0-dev.31.31) */
  canDelete: boolean;
  rule: string;
}

/** The "would delete" lines of a preview, in plain words. */
export function retentionLines(p: RetentionPreview): string[] {
  const out: string[] = [];
  if (!p.canDelete) out.push("This server's Kiln can't delete backups yet (Kiln 0.2.0-dev.31.31 or later): nothing will be deleted until it is updated.");
  if (p.note) out.push(`Nothing to delete now: ${p.note}. After ${p.keep} backups, each new one replaces this schedule's oldest.`);
  else if (p.deletesNow.length) out.push(`Deleted at its next run: ${p.deletesNow.map((b) => b.folder).join(", ")}.`);
  else out.push(`Nothing is deleted now (${p.own} of ${p.keep} kept).`);
  if (!p.note && p.deletesAfterNext.length) out.push(`Then, after the next backup: ${p.deletesAfterNext.map((b) => b.folder).join(", ")}.`);
  out.push(p.rule);
  return out;
}

export interface CrashRestart {
  enabled: boolean;
  limit: number;
  windowMinutes: number;
  backoffSeconds: number[];
}

export interface SupervisorConfig {
  format: number;
  crashRestart: CrashRestart;
  updateOnRestart: boolean;
}

export interface SupervisorOutcome {
  at: string;
  ok: boolean;
  message: string;
}

/** supervisor-state.json as the supervisor writes it (kiln_manage::server::supervise::SupervisorState). */
export interface SupervisorState {
  via: string;
  runId: string | null;
  pid: number | null;
  heartbeat: string;
  phase: "running" | "waiting" | "restarting" | "stopped" | "gaveUp" | string;
  nextRestart: string | null;
  gaveUp: string | null;
  restartsInWindow: number;
  steamcmd: string;
  configError?: string | null;
  lastExit: { at: string; kind: "stopped" | "restart" | "crash" | "failedStart" | "elsewhere"; why: string; report?: string | null } | null;
  lastRestart: SupervisorOutcome | null;
  lastUpdate: SupervisorOutcome | null;
  log: { at: string; text: string }[];
}

export interface Supervision {
  config: SupervisorConfig;
  configError: string | null;
  state: SupervisorState | null;
  /** the supervisor's heartbeat is recent */
  fresh: boolean;
  restart: { supported: "supported" | "unknown"; via: string | null; code: number | null };
  /** who brings the server back, in words */
  who: string;
}

export interface SupervisionInput {
  crashRestart?: Partial<CrashRestart>;
  updateOnRestart?: boolean;
}

/** "10 s, then 30 s, then 60 s" */
export function backoffText(seconds: number[]): string {
  return seconds.map((s) => (s >= 60 && s % 60 === 0 ? `${s / 60} min` : `${s} s`)).join(", then ");
}

/** "10, 30, 60" -> [10, 30, 60]; null when a part is not a whole number of seconds (0 to 3600) or there are none or more than 8. */
export function parseBackoff(text: string): number[] | null {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > 8) return null;
  const n = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  return n.every((x) => Number.isInteger(x) && x >= 0 && x <= 3600) ? n : null;
}

/** The crash-restart rule in one sentence. */
export function crashRule(c: CrashRestart): string {
  if (!c.enabled) return "Crash restarts are off: after a crash the server stays down. A restart someone asked for still comes back.";
  return `After a crash the server is started again, waiting ${backoffText(c.backoffSeconds)}; after ${c.limit} restart${c.limit === 1 ? "" : "s"} in ${c.windowMinutes} minutes it stays down until it is started by hand. Requested restarts count too. A stop never restarts it.`;
}

/** 0.1.7 (AlphaNovaLight, GTXGaming): the Stop or Restart dialog's note when the host itself starts the server again
 * after it stops (a rented host's watchdog), so Stop there doesn't keep it off. The host says so with KILN_RESTART=host
 * (restart via "host"); a hosted panel (a kiln.nexus name) with no known restart route is usually on such a host.
 * Text only: Stop still saves and stops the server. null: no note. */
export function hostRestartNote(restart: { supported?: string; via?: string | null } | null | undefined, hostname: string): string | null {
  const supported = restart?.supported === "supported";
  if (restart?.via === "host") return `Your host starts the server again when it stops. To keep it off, use your host's own panel${supported ? "; to restart it, use Restart" : ""}.`;
  const hosted = /(^|\.)kiln\.nexus$/.test(hostname.toLowerCase().replace(/\.$/, ""));
  if (!supported && hosted) return "On a rented host, the host usually starts the server again when it stops. To keep it off, use your host's own panel.";
  return null;
}

/** What the supervisor is doing, in one line. */
export function phaseLine(s: SupervisorState | null, fresh: boolean): string {
  if (!s) return "No supervisor has written its state for this server yet.";
  if (!fresh && (s.via === "launcher" || s.via === "supervise")) return `Its ${s.via === "launcher" ? "Kiln Launcher" : "kilnctl supervise"} is not running (last heard ${s.heartbeat}).`;
  switch (s.phase) {
    case "running": return "Running and watched.";
    case "waiting": return `Restarting at ${s.nextRestart ?? "?"} (${s.restartsInWindow} restart${s.restartsInWindow === 1 ? "" : "s"} in the window so far).`;
    case "restarting": return "Restarting now.";
    case "gaveUp": return `Gave up: ${s.gaveUp ?? "too many restarts"}.`;
    case "stopped": return "Stopped on purpose.";
    default: return s.phase;
  }
}
