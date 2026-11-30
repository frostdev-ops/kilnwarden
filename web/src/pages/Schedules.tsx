// Schedules (DESIGN §5): restarts with a countdown, timed backups, announcements and saved commands, on a clock. A
// schedule runs as the account that last saved or switched it on, checked again at every run; restarts and commands
// need a recent proof to save. Missed runs (the server was down) are skipped or caught up once, as each schedule says.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Bookmark, CalendarClock, History as HistoryIcon, Megaphone, Pencil, Play, Power, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSession } from "../app/context";
import { ops } from "../app/ops";
import { isApiError } from "../api/http";
import {
  WEEKDAYS, describeWhen, parseTimes, retentionLines, type RetentionPreview, type Schedule, type ScheduleInput, type ScheduleKind, type ScheduleRun, type Weekday,
} from "../api/ops";
import { can } from "../state/session";
import { Chips, Combo, DateTimePicker, DurationPicker, Segmented, Stepper, TimeList, customZone, durationLabel, fromLocalValue, toLocalValue, zoneOptions } from "../ui/pick";
import { Banner, Button, Card, ConfirmDialog, Empty, LoadError, Loading, Modal, Page, Pill, ReadOnlyNote, TextField, Toggle, explain, when, type Tone } from "../ui/kit";

const KEY = ["schedules"];
const KINDS: { id: ScheduleKind; label: string }[] = [
  { id: "announce", label: "Announcement" }, { id: "backup", label: "Backup" }, { id: "restart", label: "Restart" }, { id: "command", label: "Saved command" },
];
const KIND_ICON = { announce: Megaphone, backup: Archive, restart: Power, command: Bookmark } as const;
const DAY_NAMES: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const OUTCOME: Record<ScheduleRun["outcome"], Tone> = { ok: "ok", failed: "err", refused: "err", skipped: "idle", missed: "warn" };

function problem(e: unknown): string {
  if (isApiError(e) && e.code === "reauth_required") return "Confirm your identity in the dialog, then save or run it again. Nothing was changed.";
  return explain(e);
}

export function SchedulesPage() {
  const me = useSession((s) => s.me)!;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: ops.schedules, refetchInterval: 15_000 });
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const [history, setHistory] = useState<Schedule | null>(null);
  const [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null);
  const [removing, setRemoving] = useState<Schedule | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const act = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => setMsg(null),
    onError: (e) => setMsg({ tone: "err", text: problem(e) }),
    onSettled: refresh,
  });
  const manage = can(me, "schedules.manage");
  const restart = q.data?.restart;
  // /schedules#new (Jump to's "New schedule…") opens the dialog; the address is put back as it was
  const loc = useLocation();
  const go = useNavigate();
  useEffect(() => {
    if (loc.hash !== "#new") return;
    if (manage) setEditing("new");
    go({ pathname: loc.pathname, search: loc.search, hash: "" }, { replace: true });
  }, [loc.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page title="Schedules" wide sub={`Restarts, backups, announcements and saved commands on a clock. Times show in your browser's time; each schedule runs in its own zone${q.data ? ` (the server's is ${q.data.localZone})` : ""}.`}
      actions={manage && <Button kind="primary" onClick={() => setEditing("new")}>New schedule</Button>}>
      {q.isError && <LoadError what="The schedules" error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading && <Loading />}
      <div aria-live="polite">{msg && <Banner tone={msg.tone} title={msg.text} actions={<Button size="s" kind="ghost" onClick={() => setMsg(null)}>Close</Button>} />}</div>
      {restart && restart.supported !== "supported" && (
        <Banner tone="warn" title="Restart: unknown">
          Nothing known brings this server back after a stop (it is not run by kilnctl's service). A restart schedule only runs when it allows a plain stop.
        </Banner>
      )}
      {q.data && !manage && <ReadOnlyNote />}
      {q.data && !q.data.schedules.length && (
        <Card>
          <Empty title="No schedules yet" icon={<CalendarClock size={19} strokeWidth={1.75} />} action={manage && <Button kind="primary" onClick={() => setEditing("new")}>New schedule</Button>}>
            Restart every night with a countdown in chat, back up the world every few hours, or announce something at set times.
          </Empty>
        </Card>
      )}
      {!!q.data?.schedules.length && (
        <ul className="wa-sched-list" aria-label="Schedules">
          {(q.data?.schedules ?? []).map((s) => {
            const Icon = KIND_ICON[s.kind];
            return (
              <li key={s.id} className={"wa-sched" + (s.enabled ? "" : " off")}>
                <span className="wa-sched-icon" aria-hidden><Icon size={18} strokeWidth={1.75} /></span>
                <div className="wa-sched-main">
                  <div className="wa-sched-name">{s.name} {!s.enabled && <Pill tone="idle">off</Pill>}</div>
                  <div className="wa-sched-what">{what(s)}</div>
                  <div className="wa-sched-when">{describeWhen(s.when, s.timeZone)}{s.skipWhenEmpty && " · skipped when nobody is online"} · as {s.actor.name}</div>
                </div>
                <dl className="wa-sched-runs">
                  <div>
                    <dt>Next</dt>
                    <dd>
                      {s.nextRun ? when(s.nextRun) : "none"}
                      {s.skipSlot && <div><Pill tone="warn">next one skipped</Pill></div>}
                      {s.kind === "restart" && s.nextFire && <div className="k-muted">countdown from {when(s.nextFire)}</div>}
                    </dd>
                  </div>
                  <div>
                    <dt>Last</dt>
                    <dd>
                      {s.lastRun ? <><Pill tone={OUTCOME[s.lastRun.outcome]} title={s.lastRun.message ?? undefined}>{s.lastRun.outcome}</Pill> <span className="k-muted">{when(s.lastRun.at)}</span>
                        {s.lastRun.outcome !== "ok" && s.lastRun.message && <div className="k-muted wa-break">{s.lastRun.message}</div>}</> : <span className="k-muted">never</span>}
                    </dd>
                  </div>
                </dl>
                <div className="wa-sched-actions">
                  {manage && <Toggle label={s.enabled ? "On" : "Off"} ariaLabel={`${s.name} is on`} checked={s.enabled} disabled={act.isPending} onChange={(on) => act.mutate(() => ops.enableSchedule(s.id, on))} />}
                  {manage && <Button size="s" aria-label={`Run ${s.name} now`} onClick={() => act.mutate(() => ops.runSchedule(s.id))}><Play size={14} aria-hidden /> Run now</Button>}
                  {manage && s.enabled && s.nextRun && <Button size="s" kind="ghost" onClick={() => act.mutate(() => ops.skipNext(s.id, !s.skipSlot))}>{s.skipSlot ? "Don't skip" : "Skip next"}</Button>}
                  <Button size="s" kind="ghost" aria-label={`History of ${s.name}`} onClick={() => setHistory(s)}><HistoryIcon size={14} aria-hidden /> History</Button>
                  {manage && <Button size="s" kind="ghost" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}><Pencil size={14} aria-hidden /> Edit</Button>}
                  {manage && <Button size="s" kind="ghost" aria-label={`Remove ${s.name}`} onClick={() => setRemoving(s)}><Trash2 size={14} aria-hidden /> Remove</Button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {/* any restart countdown, a schedule's or one started by hand (as 0.2.0 had it: not only when a restart schedule is listed) */}
      {manage && <div className="wa-row"><Button kind="ghost" onClick={() => act.mutate(() => ops.cancelRestart())}>Cancel a restart countdown</Button></div>}
      {removing && (
        <ConfirmDialog title={`Remove “${removing.name}”?`} confirm="Remove" cancel="Keep it" onClose={() => setRemoving(null)}
          onConfirm={() => { const s = removing; setRemoving(null); act.mutate(() => ops.deleteSchedule(s.id)); }}>
          <p className="wa-p">It stops running and its history goes with it. {removing.kind === "backup" ? "The backups it made stay." : ""}</p>
        </ConfirmDialog>
      )}
      {editing && <ScheduleEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
      {history && <History s={history} onClose={() => setHistory(null)} />}
    </Page>
  );
}

function what(s: Schedule): string {
  const p = s.params as Record<string, unknown>;
  switch (s.kind) {
    case "restart": return `Restart (${durationLabel(Number(p.countdownSeconds ?? 0), "s")} countdown${p.update ? ", game update first" : ""})`;
    case "backup": return `${p.name ? `Backup "${p.name}-…"` : "Backup"}${p.keep ? `, keeping its newest ${p.keep}${p.keepConfirmed === p.keep ? "" : " (not confirmed)"}` : ""}`;
    case "announce": return `Announce: ${p.text}`;
    case "command": return s.savedCommand ? `/${s.savedCommand.command} (${s.savedCommand.name})${s.savedCommand.changed ? " - changed, save again" : ""}` : "a removed saved command";
  }
}

function History({ s, onClose }: { s: Schedule; onClose: () => void }) {
  const q = useQuery({ queryKey: [...KEY, s.id, "runs"], queryFn: () => ops.scheduleRuns(s.id) });
  return (
    <Modal title={`History: ${s.name}`} onClose={onClose} wide>
      {q.isError && <LoadError what="The history" error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading && <Loading />}
      {!!q.data?.length && <div className="wa-table-wrap"><table className="wa-table">
        <thead><tr><th>When</th><th>For</th><th>Result</th><th>By</th></tr></thead>
        <tbody>{(q.data ?? []).map((r, i) => (
          <tr key={i}>
            <td data-label="When">{when(r.at)}</td>
            <td data-label="For">{r.slot ? when(r.slot) : "by hand"}</td>
            <td data-label="Result"><Pill tone={OUTCOME[r.outcome]}>{r.outcome}</Pill> {r.code && <span className="k-mono">{r.code}</span>}{r.message && <div className="k-muted wa-break">{r.message}</div>}</td>
            <td data-label="By">{r.by ?? ""}</td>
          </tr>
        ))}</tbody>
      </table></div>}
      {q.data && !q.data.length && <Empty title="Nothing has run yet" icon={<HistoryIcon size={19} strokeWidth={1.75} />}>Runs show here, by the clock or by hand.</Empty>}
    </Modal>
  );
}

/** The usual lengths between runs, in minutes: half an hour to a week. */
const EVERY = [30, 60, 180, 360, 720, 1440];

function ScheduleEditor({ initial, onClose, onSaved }: { initial: Schedule | null; onClose: () => void; onSaved: () => void }) {
  const p = (initial?.params ?? {}) as Record<string, unknown>;
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<ScheduleKind>(initial?.kind ?? "announce");
  const [type, setType] = useState<"daily" | "interval" | "once">(initial?.when.type ?? "daily");
  const [times, setTimes] = useState<string[]>(initial?.when.type === "daily" ? parseTimes(initial.when.times.join(",")) : ["06:00"]);
  const [days, setDays] = useState<Weekday[]>(initial?.when.type === "daily" ? initial.when.days ?? [] : []);
  const [every, setEvery] = useState(initial?.when.type === "interval" ? initial.when.everyMinutes : 360);
  // A displayed local minute can name two instants during a DST fold. Keep the exact instant until the user changes it.
  const [initialAt] = useState(() => initial?.when.type === "once" ? initial.when.at : new Date(Math.floor(Date.now() / 60_000) * 60_000 + 3600_000).toISOString());
  const initialLocal = toLocalValue(new Date(initialAt));
  const [localAt, setLocalAt] = useState(initialLocal);
  const at = localAt === initialLocal ? initialAt : fromLocalValue(localAt)?.toISOString() ?? "";
  const timeError = localAt && !at ? "This time does not exist in your browser's time zone. Choose another time." : undefined;
  const [zone, setZone] = useState(initial?.timeZone ?? "UTC");
  const [skipEmpty, setSkipEmpty] = useState(initial?.skipWhenEmpty ?? false);
  const [missed, setMissed] = useState<"skip" | "catchUp">(initial?.missed ?? "skip");
  const [catchUp, setCatchUp] = useState(initial?.catchUpMinutes ?? 60);
  const [countdown, setCountdown] = useState(Number(p.countdownSeconds ?? 300));
  const [message, setMessage] = useState(String(p.message ?? ""));
  const [stopOnly, setStopOnly] = useState(Boolean(p.allowStopOnly));
  const [text, setText] = useState(String(p.text ?? ""));
  const [prefix, setPrefix] = useState(String(p.name ?? ""));
  const [saved, setSaved] = useState(String(p.savedCommandId ?? ""));
  const [update, setUpdate] = useState(Boolean(p.update));
  // keep-K: off keeps every backup; on keeps the newest K of this schedule's own
  const [keepN, setKeepN] = useState<number | null>(p.keep ? Number(p.keep) : null);
  // keep-K's "would delete": shown for this K, then confirmed (required before a backup schedule with keep-K is on)
  const [preview, setPreview] = useState<RetentionPreview | null>(null);
  const [confirmed, setConfirmed] = useState<number | null>(typeof p.keepConfirmed === "number" ? p.keepConfirmed : null);
  const keepOk = keepN === null || (Number.isInteger(keepN) && keepN >= 1 && keepN <= 100);
  const needsConfirm = kind === "backup" && keepN !== null && confirmed !== keepN;
  const look = useMutation({ mutationFn: () => ops.retention(keepN!, initial?.id), onSuccess: (r) => setPreview(r) });
  const commands = useQuery({ queryKey: ["saved-commands"], queryFn: ops.savedCommands, enabled: kind === "command" });
  const zones = useMemo(() => zoneOptions(), []);
  const everyMin = kind === "restart" ? 60 : 5;
  const body = (): ScheduleInput => ({
    name, enabled: initial?.enabled ?? true, kind, timeZone: zone, skipWhenEmpty: skipEmpty, missed: kind === "restart" ? "skip" : missed,
    catchUpMinutes: catchUp || 60,
    when: type === "daily" ? { type, times, days: days.length ? days : null }
      : type === "interval" ? { type, everyMinutes: every || 0, anchor: initial?.when.type === "interval" ? initial.when.anchor : null }
      : { type: "once", at },
    params: kind === "restart" ? { countdownSeconds: countdown, message: message || undefined, allowStopOnly: stopOnly, update }
      : kind === "backup" ? { name: prefix || undefined, ...(keepN !== null ? { keep: keepN, keepConfirmed: confirmed ?? undefined } : {}) }
      : kind === "announce" ? { text }
      : { savedCommandId: saved },
  });
  const save = useMutation({ mutationFn: () => (initial ? ops.updateSchedule(initial.id, body()) : ops.createSchedule(body())), onSuccess: onSaved });
  const sensitive = kind === "restart" || kind === "command";
  // what stands between the form and Save, said next to the button (the server checks the rest)
  const missing = !name.trim() ? "Give it a name." : type === "daily" && !times.length ? "Add at least one time." : type === "once" && !at ? timeError ?? "Pick the day and the time."
    : kind === "command" && !saved ? "Choose the saved command." : kind === "announce" && !text.trim() ? "Write the message." : !keepOk ? "Keep 1 to 100 backups." : needsConfirm ? "Look at what keeping fewer would delete, then confirm it." : null;
  return (
    <Modal title={initial ? "Change schedule" : "New schedule"} onClose={onClose} wide footer={<div className="wa-row wa-sched-foot">
      {missing && <span className="k-hint">{missing}</span>}
      <Button kind="ghost" onClick={onClose}>Cancel</Button>
      <Button kind="primary" busy={save.isPending} disabled={!!missing} onClick={() => save.mutate()}>Save</Button>
    </div>}>
      <div className="wa-form wa-form-wide">
        <TextField label="Name" value={name} onChange={setName} maxLength={64} autoFocus />
        <Segmented label="What" value={kind} onChange={setKind} disabled={!!initial} hint={initial ? "A schedule keeps its kind; make a new one for another." : undefined}
          options={KINDS.map((k) => { const I = KIND_ICON[k.id]; return { value: k.id, label: k.label, icon: <I size={15} aria-hidden /> }; })} />
        {kind === "announce" && <TextField label="Message (one line, shown in chat)" value={text} onChange={setText} maxLength={200} />}
        {kind === "backup" && <>
          <TextField label="Name prefix (optional)" value={prefix} onChange={setPrefix} maxLength={40} hint="A-Z a-z 0-9 . _ -; the date is added (default: scheduled)." />
          <Toggle label="Keep only the newest backups" checked={keepN !== null} onChange={(on) => { setKeepN(on ? 10 : null); setPreview(null); }}
            hint="Of this schedule's own backups. Off keeps every backup. Backups made by hand, by an update or by another schedule are never deleted." />
          {keepN !== null && <div className="wa-form wa-form-wide wa-sched-keep">
            <Stepper label="Keep the newest" value={keepN} min={1} max={100} unit="backups" presets={[5, 10, 20, 50].map((v) => ({ value: v, label: String(v) }))}
              onChange={(v) => { setKeepN(v); setPreview(null); }} />
            <div className="wa-row"><Button size="s" busy={look.isPending} disabled={!keepOk} onClick={() => look.mutate()}>Show what it would delete</Button>
              {confirmed === keepN && <Pill tone="ok">keep {keepN} confirmed</Pill>}</div>
            {look.isError && <Banner tone="err" title={problem(look.error)} />}
            {preview && preview.keep === keepN && <>
              <ul className="wa-plain">{retentionLines(preview).map((l, i) => <li key={i}>{l}</li>)}</ul>
              {confirmed !== keepN && <Button size="s" kind="primary" onClick={() => setConfirmed(keepN)}>Keep the newest {keepN}: that's right</Button>}
            </>}
            {needsConfirm && !preview && <p className="k-muted wa-p">Look at what it would delete before you save: keep-K is switched on only after that.</p>}
          </div>}
        </>}
        {kind === "restart" && <>
          <DurationPicker label="Countdown before the time below" value={countdown} onChange={setCountdown} unit="s" min={0} max={3600} presets={[0, 300, 600, 900, 1800]}
            hint="Chat is told at the start, then at 10, 5, 2, 1 min, 30 and 10 s." />
          <TextField label="Message added to the notices (optional)" value={message} onChange={setMessage} maxLength={200} />
          <Toggle label="Run even when restart support is unknown" hint="The server only stops." checked={stopOnly} onChange={setStopOnly} />
          <Toggle label="Update the game with SteamCMD before it starts again" hint="The supervisor does it: the Kiln Launcher, kilnctl's unit or kilnctl supervise; see Supervision." checked={update} onChange={setUpdate} />
        </>}
        {kind === "command" && (
          <Combo label="Saved command" value={saved} onChange={setSaved} loading={commands.isLoading} placeholder="Choose a saved command" emptyText="No saved command you can run. Save one on the Commands page first."
            hint="The schedule keeps this version of it; if the command is changed later, save the schedule again."
            options={(commands.data ?? []).filter((c) => c.runnable).map((c) => ({ value: c.id, label: c.name, sub: c.line, icon: <Bookmark size={16} aria-hidden /> }))} />
        )}
        <Segmented label="When" value={type} onChange={setType} options={[{ value: "daily", label: "At set times" }, { value: "interval", label: "Every so often" }, { value: "once", label: "Once" }]} />
        {type === "daily" && <>
          <TimeList label="Times" value={times} onChange={setTimes} max={24} hint={times.length ? undefined : "Add the times of day it runs."} />
          <Chips label="Days" value={days} onChange={setDays} options={WEEKDAYS.map((d) => ({ value: d, label: DAY_NAMES[d] }))} hint="None chosen: every day." />
          <Combo label="Time zone" value={zone} onChange={(z) => setZone(z || "UTC")} options={zones}
            allowCustom={customZone}
            hint="The times above are in this zone. The server's own is “local”." />
        </>}
        {type === "interval" && <DurationPicker label="Every" value={every} onChange={setEvery} unit="min" min={everyMin} max={10080} presets={EVERY.filter((v) => v >= everyMin)}
          hint={kind === "restart" ? "An hour to a week." : "Five minutes to a week."} />}
        {type === "once" && <DateTimePicker label="At (your browser's time)" value={localAt} onChange={setLocalAt} error={timeError} min={toLocalValue(new Date()).slice(0, 10)} />}
        <Toggle label="Skip when nobody is online" checked={skipEmpty} onChange={setSkipEmpty} />
        {kind !== "restart" && (
          <Segmented label="If a run was missed (server or panel down)" value={missed} onChange={setMissed}
            options={[{ value: "skip", label: "Skip it" }, { value: "catchUp", label: "Run it once when back, if it is not too late" }]} />
        )}
        {kind !== "restart" && missed === "catchUp" && <DurationPicker label="Too late after" value={catchUp} onChange={setCatchUp} unit="min" min={1} max={1440} presets={[15, 30, 60, 180]} />}
        {sensitive && <p className="k-muted wa-p">Saving a {kind === "restart" ? "restart" : "command"} schedule asks for your password or code if you have not confirmed it in the last ten minutes. It then runs as you, with your permissions as they are at each run.</p>}
        <div aria-live="polite">{save.isError && <Banner tone="err" title={problem(save.error)} />}</div>
      </div>
    </Modal>
  );
}
