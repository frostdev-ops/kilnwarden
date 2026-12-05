// The overview's cards and the account's layout of them (0.1.3: shared by the overview and the setup wizard's
// "Customize your dashboard"): the server (Kiln.Admin's connection, versions, players online, restart support: DESIGN
// §7, "supported" only under kilnctl's unit; otherwise the panel offers Stop with a hint), quick links, the panel itself
// (version, addresses, TLS), and every module's dashboard widgets. The layout is GET/PUT /api/core/dashboard (the order
// and the hidden cards, per account). The restart is Kiln.Admin's op server_restart over the KAP socket, with a
// countdown and a cancel.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { kapOps, toast, useAdminCaller, useAdminState, useHasOp } from "@kiln/admin-ui";
import { EyeOff, GripVertical } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ep, useSession } from "../app/context";
import { panel } from "../app/panel";
import { SERVER_ID } from "../api/kapSocket";
import { hostRestartNote } from "../api/ops";
import { layoutOf, type DashboardLayout } from "../api/panel";
import { Widget, widgetsOf } from "../ext/Widgets";
import { can } from "../state/session";
import { NavIcon } from "../shell/icons";
import { DurationPicker, HoldToConfirm } from "../ui/pick";
import { SortableList } from "../ui/Sortable";
import { Button, Card, LoadError, Loading, Modal, Pill, TextField, Toggle, when } from "../ui/kit";
import { StatsCard } from "./StatsCard";
import { KilnRuntimeCard } from "./KilnRuntimeCard";

export const CARDS: Record<string, string> = { "panel/stats": "Server stats", "panel/server": "Server", "panel/kiln": "Kiln runtime", "panel/links": "Quick links", "panel/info": "Panel" };

/** The cards this account may see, their titles, how each draws, and the saved layout. */
export function useOverview() {
  const me = useSession((s) => s.me)!;
  const signIns = useSession((s) => s.signIns);
  // the modules' dashboard widgets (metrics, activity, pinned saved commands, extensions'), the same query the shell's nav uses
  const modules = useQuery({ queryKey: ["modules", me.id, signIns], queryFn: ep.modules, staleTime: 60_000 });
  const layout = useQuery({ queryKey: ["dashboard", me.id], queryFn: panel.dashboard, staleTime: 60_000 });
  const widgets = useMemo(() => widgetsOf(modules.data ?? []), [modules.data]);
  const showInfo = can(me, "core.settings.view");
  // (0.2.0) the stats card is Kiln.Admin's server_stats, a moderator read (permission stats.server_stats)
  const showStats = can(me, "stats.server_stats");
  const available = useMemo(() => [...Object.keys(CARDS).filter((k) => (k !== "panel/info" || showInfo) && (k !== "panel/stats" || showStats) && (k !== "panel/kiln" || me.owner)), ...widgets.map((w) => w.key)], [widgets, showInfo, showStats, me.owner]);
  const titleOf = (k: string) => CARDS[k] ?? widgets.find((w) => w.key === k)?.w.title ?? k;
  const render = (key: string): ReactNode => {
    if (key === "panel/server") return <ServerCard />;
    if (key === "panel/kiln" && me.owner) return <KilnRuntimeCard />;
    if (key === "panel/stats") return <StatsCard />;
    if (key === "panel/links") return <LinksCard />;
    if (key === "panel/info") return <PanelCard />;
    const w = widgets.find((x) => x.key === key);
    return w ? <Widget module={w.module} w={w.w} /> : null;
  };
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (l: DashboardLayout) => panel.saveDashboard(l),
    onSuccess: (_, l) => qc.setQueryData(["dashboard", me.id], l),
  });
  return { me, modules, layout, available, titleOf, render, save, saved: layoutOf(available, layout.data) };
}

/** The layout editor of the overview and the wizard: every card in its place, dragged by its handle (mouse, touch or
 * the keyboard), each with a Show switch. `content` draws a card under its bar (the card itself, or a small preview). */
export function LayoutEditor({ value, onChange, titleOf, content, className, listLabel = "Your overview's cards" }: {
  value: DashboardLayout; onChange: (l: DashboardLayout) => void; titleOf: (k: string) => string;
  content: (key: string, shown: boolean) => ReactNode; className?: string; listLabel?: string;
}) {
  const hidden = new Set(value.hidden);
  return (
    <SortableList items={value.order} label={titleOf} listLabel={listLabel} className={className}
      itemClassName={(k) => (hidden.has(k) ? "wa-card-off" : undefined)}
      onChange={(order) => onChange({ order, hidden: value.hidden })}
      render={(key, handle) => {
        const shown = !hidden.has(key);
        return (
          <div className="wa-dash-edit">
            <div className="wa-dash-tools">
              <button {...handle}><GripVertical size={18} aria-hidden /></button>
              <span className="wa-dash-name">{titleOf(key)}</span>
              {!shown && <EyeOff size={16} aria-hidden className="k-muted" />}
              <Toggle label="Show" ariaLabel={`Show ${titleOf(key)}`} checked={shown}
                onChange={(on) => onChange({ order: value.order, hidden: on ? value.hidden.filter((k) => k !== key) : [...value.hidden, key] })} />
            </div>
            {content(key, shown)}
          </div>
        );
      }} />
  );
}

function ServerCard() {
  const status = useQuery({ queryKey: ["server-status"], queryFn: ep.serverStatus, refetchInterval: 15_000 });
  const hub = useAdminState(SERVER_ID);
  const players = hub.state?.players?.length;
  const s = status.data;
  return (
    <Card title="Server">
      {status.isError && <LoadError what="The server's status" error={status.error} retry={() => void status.refetch()} />}
      {status.isLoading && <Loading />}
      {s && (
        <dl className="wa-kv">
          <dt>Kiln.Admin</dt>
          <dd>{s.connected ? <Pill tone="ok">connected</Pill> : <Pill tone="err">not connected</Pill>}</dd>
          {s.server?.name && (<><dt>Server</dt><dd className="wa-break">{s.server.name}</dd></>)}
          <dt>Kiln</dt>
          <dd className="k-mono wa-break">{s.kiln ?? "unknown"}</dd>
          <dt>Players online</dt>
          <dd>{hub.ready ? players ?? 0 : <span className="k-muted">{hub.status === "error" ? "not connected" : "connecting…"}</span>}</dd>
          <dt>Restart</dt>
          <dd>{s.restart?.supported === "supported" ? <Pill tone="ok">supported ({s.restart.via ?? "host"})</Pill> : <Pill tone="warn">unknown</Pill>}</dd>
        </dl>
      )}
      <RestartControls supported={s?.restart?.supported === "supported"} via={s?.restart?.via} />
    </Card>
  );
}

/** The pages most people open, as tiles (the rail and Jump to have every page). */
function LinksCard() {
  const me = useSession((s) => s.me)!;
  const tiles: [string, string, string, boolean][] = [
    [`/servers/${SERVER_ID}/admin/players`, "Players", "users", true],
    [`/servers/${SERVER_ID}/admin/map`, "Map", "map", true],
    ["/activity", "Player activity", "history", can(me, "activity.view")],
    ["/commands", "Commands", "terminal", true],
    ["/schedules", "Schedules", "calendar-clock", can(me, "schedules.view")],
    ["/metrics", "Metrics", "trending-up", can(me, "metrics.view")],
    ["/audit", "Audit log", "scroll-text", can(me, "audit.view")],
    ["/users", "Users and roles", "users-round", can(me, "users.view")],
    ["/settings", "Panel settings", "settings", can(me, "core.settings.view")],
    ["/account", "My account", "user", true],
  ];
  return (
    <Card title="Quick links">
      <ul className="wa-tiles">
        {tiles.filter((t) => t[3]).map(([to, title, icon]) => (
          <li key={to}><Link className="wa-tile" to={to}><NavIcon name={icon} /> <span>{title}</span></Link></li>
        ))}
      </ul>
    </Card>
  );
}

function PanelCard() {
  const info = useQuery({ queryKey: ["panel-info"], queryFn: ep.info });
  const d = info.data;
  return (
    <Card title="Panel">
      {info.isError ? <LoadError what="The panel's details" error={info.error} retry={() => void info.refetch()} />
        : !d ? <Loading />
        : (
          <dl className="wa-kv">
            <dt>Version</dt><dd className="k-mono wa-break">{d.product} {d.version}</dd>
            <dt>Addresses</dt><dd className="k-mono wa-break">{d.endpoints.join(", ") || "none"}</dd>
            <dt>TLS</dt><dd className="wa-break">{d.connection.protocol ? [d.tls.engine, d.connection.protocol, d.connection.cipherSuite].filter(Boolean).join(" · ") : `off (plain HTTP)`}</dd>
            {d.tls.certificate && (
              <>
                <dt>Certificate</dt>
                <dd><span className="k-mono wa-break">{d.tls.certificate.sha256}</span><br />{d.tls.certificate.keyType}, {d.tls.certificate.source}, until {when(d.tls.certificate.notAfter)}</dd>
              </>
            )}
          </dl>
        )}
    </Card>
  );
}

/** Restart (or stop) with a countdown and a cancel. `compact` (the setup wizard, the Mods page): one "Restart now"
 * button, shown only where restarts are supported. `via`: who restarts it (0.1.7: "host" puts the host note in the dialog). */
export function RestartControls({ supported, compact, via }: { supported: boolean; compact?: boolean; via?: string | null }) {
  const has = useHasOp(SERVER_ID, "server_restart");
  const hasCancel = useHasOp(SERVER_ID, "server_restart_cancel");
  const call = useAdminCaller(SERVER_ID);
  const [ask, setAsk] = useState(false);
  if (!has || (compact && !supported)) return null;
  return (
    <div className="wa-stack wa-gap">
      <div className="wa-row">
        <Button kind={compact ? "default" : "danger"} onClick={() => setAsk(true)}>{compact ? "Restart now" : supported ? "Restart the server" : "Stop the server"}</Button>
        {hasCancel && !compact && <Button kind="ghost" onClick={() => void kapOps(call).serverRestartCancel().then(() => toast.ok("Restart canceled")).catch((e) => toast.error(e))}>Cancel a restart</Button>}
      </div>
      {!supported && !compact && <p className="k-hint wa-p">Nothing known brings this server back after a stop (it does not run under kilnctl's service). Start it again from where you host it.</p>}
      {ask && <RestartDialog supported={supported} via={via} onClose={() => setAsk(false)} />}
    </div>
  );
}

/** The restart (or stop) dialog: how long the players get, a word for them, and a button that is held to confirm
 * (0.2.1: the countdown is a picker with the usual lengths, and holding replaces typing the word). */
export function RestartDialog({ supported, via, onClose }: { supported: boolean; via?: string | null; onClose: () => void }) {
  const call = useAdminCaller(SERVER_ID);
  const [seconds, setSeconds] = useState(60);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const word = supported ? "restart" : "stop";
  // 0.1.7: a rented host's watchdog starts the server again after a stop; the dialog says so (text only)
  const hostNote = hostRestartNote({ supported: supported ? "supported" : "unknown", via }, typeof location === "undefined" ? "" : location.hostname);
  const go = async () => {
    setBusy(true);
    try {
      const r = await kapOps(call).serverRestart({ seconds, ...(message.trim() ? { message: message.trim() } : {}) });
      toast.ok(`The server will ${word} in ${r.secondsLeft} s`);
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={supported ? "Restart the server" : "Stop the server"} onClose={onClose} footer={
      <>
        <Button kind="ghost" onClick={onClose}>Keep it running</Button>
        <HoldToConfirm kind="danger" busy={busy} onConfirm={() => void go()}>{supported ? "Hold to restart" : "Hold to stop"}</HoldToConfirm>
      </>
    }>
      <div className="wa-form">
        <p className="wa-p">Players see a countdown in chat; the world is saved first. {hostNote ? "" : supported ? "kilnctl's service starts the server again." : "The server stays off until someone starts it."}</p>
        {hostNote && <p className="wa-note" role="note">{hostNote}</p>}
        <DurationPicker label="Countdown" value={seconds} onChange={setSeconds} unit="s" min={0} max={3600} presets={[0, 30, 60, 300, 600]} hint="How long the players get. 0 is at once." />
        <TextField label="Message for the players (optional)" value={message} onChange={setMessage} maxLength={200} />
      </div>
    </Modal>
  );
}

/** Opens the restart dialog for the address /#restart (the command palette's and the overview's "Restart the
 * server…"), whether or not the Server card is on the overview; the address is put back as it was. */
export function RestartFromAddress() {
  const loc = useLocation();
  const go = useNavigate();
  const has = useHasOp(SERVER_ID, "server_restart");
  const status = useQuery({ queryKey: ["server-status"], queryFn: ep.serverStatus, refetchInterval: 15_000 });
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (loc.hash !== "#restart") return;
    setOpen(true);
    go({ pathname: loc.pathname, search: loc.search, hash: "" }, { replace: true });
  }, [loc.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  // the dialog waits for the server's status: until then it would say "stop" for a server that restarts
  if (!open || !has || status.isLoading) return null;
  return <RestartDialog supported={status.data?.restart?.supported === "supported"} via={status.data?.restart?.via} onClose={() => setOpen(false)} />;
}
