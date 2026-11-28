// Server supervision (0.1.5; Genshi on Nexus 301): what brings this server back after a restart someone asked for (a
// restart schedule) or after a crash, and the SteamCMD update before a restart. The supervisor runs outside the server
// (the Kiln Launcher while it is open, kilnctl's systemd unit, kilnctl supervise on a plain Windows server); this page
// reads its state and changes its settings through Kiln.Admin (Kiln 0.2.0-dev.31.31). Which SteamCMD it runs is shown,
// never set here: that is the supervisor's own setting on the server's PC.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSession } from "../app/context";
import { ops } from "../app/ops";
import { isApiError } from "../api/http";
import { backoffText, crashRule, parseBackoff, phaseLine, type Supervision } from "../api/ops";
import { can } from "../state/session";
import { Banner, Button, Card, Check, Empty, LoadError, Loading, Page, Pill, TextField, explain, when, type Tone } from "../ui/kit";

const KEY = ["supervision"];
const EXIT: Record<string, Tone> = { stopped: "idle", restart: "ok", crash: "err", failedStart: "warn", elsewhere: "idle" };

function problem(e: unknown): string {
  if (isApiError(e) && e.code === "reauth_required") return "Confirm your identity in the dialog, then save again. Nothing was changed.";
  return explain(e);
}

export function SupervisionPage() {
  const me = useSession((s) => s.me)!;
  const q = useQuery({ queryKey: KEY, queryFn: ops.supervision, refetchInterval: 10_000, retry: false });
  const tooOld = isApiError(q.error) && q.error.code === "kiln_too_old";
  return (
    <Page title="Supervision" wide sub="What brings this server back after a restart someone asked for or after a crash, and the game update before a restart.">
      {q.isLoading && <Loading />}
      {tooOld && <Banner tone="warn" title="This server's Kiln is older than 0.2.0-dev.31.31">Update Kiln on the server to see and change what brings it back. Restart schedules still work where kilnctl's systemd unit runs the server.</Banner>}
      {q.isError && !tooOld && <LoadError what="Supervision" error={q.error} retry={() => void q.refetch()} />}
      {q.data && <Status s={q.data} />}
      {q.data && <Settings s={q.data} manage={can(me, "supervision.manage")} />}
    </Page>
  );
}

function Status({ s }: { s: Supervision }) {
  const st = s.state;
  return (
    <Card title="Who brings it back" sub={s.who}>
      <div className="wa-form">
        <p>
          <Pill tone={s.restart.supported === "supported" ? "ok" : "warn"}>restart: {s.restart.supported}</Pill>{" "}
          {phaseLine(st, s.fresh)}
        </p>
        {s.restart.supported !== "supported" && (
          <p className="k-muted">
            Restart schedules only stop this server until something restarts it: start it with the Kiln Launcher (and keep the launcher open), run it
            under kilnctl's systemd unit on Linux, or with <span className="k-mono">kilnctl supervise</span> on a plain Windows server. A host that starts
            the server again after any exit can say so with <span className="k-mono">KILN_RESTART=host</span>.
          </p>
        )}
        {st?.lastExit && (
          <p>
            Last exit <Pill tone={EXIT[st.lastExit.kind] ?? "idle"}>{st.lastExit.kind}</Pill> {when(st.lastExit.at)}: {st.lastExit.why}
            {st.lastExit.report && <> (<a href="/servers/this/admin/crashes">crash report {st.lastExit.report}</a>)</>}
          </p>
        )}
        {st?.lastRestart && <p>Last restart {when(st.lastRestart.at)}: <Pill tone={st.lastRestart.ok ? "ok" : "err"}>{st.lastRestart.ok ? "ok" : "failed"}</Pill> {st.lastRestart.message}</p>}
        {st?.lastUpdate && <p>Last update before a restart {when(st.lastUpdate.at)}: <Pill tone={st.lastUpdate.ok ? "ok" : "err"}>{st.lastUpdate.ok ? "ok" : "failed"}</Pill> {st.lastUpdate.message}</p>}
        <p className="k-muted">
          SteamCMD: <span className="k-mono">{st?.steamcmd ?? "not known yet"}</span>. It is set where the supervisor runs (the launcher's Settings &gt; Game &amp;
          Kiln, kilnctl's instance file, or <span className="k-mono">kilnctl supervise --steamcmd</span>), never from this panel.
        </p>
        {s.configError && <Banner tone="warn" title="supervisor.json can't be used">{s.configError}</Banner>}
        {!!st?.log.length && (
          <details>
            <summary>Supervisor log ({st.log.length})</summary>
            <ul className="wa-plain">{[...st.log].reverse().map((l, i) => <li key={i}><span className="k-muted">{when(l.at)}</span> {l.text}</li>)}</ul>
          </details>
        )}
        {!st && <Empty title="No supervisor yet">Start the server from the Kiln Launcher, kilnctl's systemd unit or kilnctl supervise: its state shows here.</Empty>}
      </div>
    </Card>
  );
}

function Settings({ s, manage }: { s: Supervision; manage: boolean }) {
  const qc = useQueryClient();
  const c = s.config.crashRestart;
  const [enabled, setEnabled] = useState(c.enabled);
  const [limit, setLimit] = useState(String(c.limit));
  const [windowMin, setWindowMin] = useState(String(c.windowMinutes));
  const [backoff, setBackoff] = useState(c.backoffSeconds.join(", "));
  const [update, setUpdate] = useState(s.config.updateOnRestart);
  useEffect(() => {
    setEnabled(c.enabled); setLimit(String(c.limit)); setWindowMin(String(c.windowMinutes)); setBackoff(c.backoffSeconds.join(", "));
    setUpdate(s.config.updateOnRestart);
  }, [s.config]); // eslint-disable-line react-hooks/exhaustive-deps
  const waits = parseBackoff(backoff);
  const save = useMutation({
    mutationFn: () => ops.setSupervision({ crashRestart: { enabled, limit: Number(limit), windowMinutes: Number(windowMin), backoffSeconds: waits ?? [] }, updateOnRestart: update }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const preview = { enabled, limit: Number(limit) || 0, windowMinutes: Number(windowMin) || 0, backoffSeconds: waits ?? c.backoffSeconds };
  return (
    <Card title="Restarts" sub={crashRule(preview)}>
      <div className="wa-form">
        <Check label="Start the server again after a crash" checked={enabled} onChange={setEnabled} disabled={!manage} />
        <TextField label="At most this many restarts" value={limit} onChange={setLimit} inputMode="numeric" disabled={!manage} hint="1 to 10, requested restarts included" />
        <TextField label="Within (minutes)" value={windowMin} onChange={setWindowMin} inputMode="numeric" disabled={!manage} hint="1 to 1440" />
        <TextField label="Wait before each restart (seconds)" value={backoff} onChange={setBackoff} disabled={!manage} mono
          hint={waits ? backoffText(waits) + "; the last wait repeats" : "1 to 8 waits of 0 to 3600 s, comma separated"} />
        <Check label="Update the game with SteamCMD before every restart" hint="(where the supervisor can: not a Steam install, which Steam updates)" checked={update} onChange={setUpdate} disabled={!manage} />
        {manage && <div className="wa-row"><Button kind="primary" busy={save.isPending} disabled={!waits} onClick={() => save.mutate()}>Save</Button></div>}
        {!manage && <p className="k-muted">Changing these needs the supervision.manage permission.</p>}
        <div aria-live="polite">{save.isError && <Banner tone="err" title={problem(save.error)} />}{save.isSuccess && <Banner tone="ok" title="Saved: the supervisor uses it from its next look." />}</div>
      </div>
    </Card>
  );
}
