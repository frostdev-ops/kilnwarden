// Panel settings (DESIGN §2, §4, §5): the panel's address and TLS (settings.json), its certificate (Let's Encrypt),
// sign-in (Steam, Discord, sessions), hosted access (the frostdev.io relay), branding, the modules' switches and the map
// art. Each part saves through its own validation; saving asks for a recent proof (the shell's dialog) and nothing is
// retried on its own. Users with core.settings.view but not core.settings.edit see everything read-only.
// (0.2.1) Pick, don't type: what comes from a set is chosen (where it listens, the certificate, the challenge, the
// accent), amounts are stepped, lengths of time have their unit, lists of names and addresses are chips that are
// checked as they are added, files are dropped. Text boxes are left for names, addresses, file paths and ids from
// elsewhere. A form's Save row appears when something changed and stays in view.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check as CheckIcon, FileKey2, Globe, Lock, LockOpen, MonitorSmartphone, Network, ShieldCheck, Zap } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useStore } from "zustand";
import { api, ep, session, useSession } from "../app/context";
import { panel } from "../app/panel";
import { isApiError } from "../api/http";
import {
  ALWAYS_ON, KILN_NEXUS_NOTE, TLS_ENGINES, TLS_MODES, enumName, enumValue, imageType, isClaimPages, isClaimUrl, isLoopback, shortFingerprint, type AcmeChallenge, type ModuleSwitch,
  type RelayClaimLink, type RelayStatus, type RoleMapping, type ServerSettings, type SettingsFile, type SettingsFileId, type SettingsFiles, type TlsEngine,
  type TlsMode,
} from "../api/panel";
import { can } from "../state/session";
import { MapArtFix, useMapArt } from "./MapArt";
import { clearGameArt, gameArt, usableBase } from "../api/gameArt";
import { setupApi } from "../setup/wizard";

import { accentVars } from "../shell/useBranding";
import { ago, sentence } from "../ui/format";
import { Banner, Button, Card, Copyable, Empty, LoadError, Loading, Page, Pill, ReadOnlyNote, TabPanel, Tabs, TextField, Toggle, explain, when, type Tone } from "../ui/kit";
import { ChipChoice, Combo, DurationPicker, FileDrop, Segmented, Stepper, Swatches, TokenList, unfinishedToken } from "../ui/pick";
import {
  ACCENTS, accentWarning, addressRangeProblem, bytesLabel, certNameProblem, discordIdProblem, groupNameProblem, hostProblem, isIp, msLabel, nameSuggestions, originProblem,
  ownHostName,
} from "./settings/shapes";

const setupAgain = () => setupApi(api).again();

type TabId = "address" | "certificate" | "signin" | "relay" | "branding" | "modules" | "map";
const TABS: { id: TabId; label: string }[] = [
  { id: "address", label: "Address and TLS" }, { id: "certificate", label: "Certificate" }, { id: "signin", label: "Sign-in" },
  { id: "relay", label: "Hosted access" }, { id: "branding", label: "Branding" }, { id: "modules", label: "Modules" }, { id: "map", label: "Map art" },
];
const FILES = ["settings-files"];

/** A save's outcome, said under its form. */
interface Outcome { tone: Tone; title: string; items?: string[]; extra?: ReactNode }

/** A refused save as an outcome: the dialog for a recent proof, the file's problems as a list, or the message. */
function refused(e: unknown): Outcome {
  if (isApiError(e) && e.code === "reauth_required") return { tone: "warn", title: "Confirm it is you in the dialog, then press Save again. Nothing was saved." };
  if (isApiError(e) && e.status === 422) return { tone: "err", title: "Not saved: fix these first.", items: e.message.split("; ").map(sentence) };
  if (isApiError(e) && e.status === 403) return { tone: "err", title: "Your account may not change this." };
  return { tone: "err", title: `Not saved. ${explain(e)}` };
}

function OutcomeBanner({ o }: { o: Outcome | null }) {
  return (
    <div aria-live="polite">
      {o && (
        <Banner tone={o.tone} title={o.title}>
          {o.items && o.items.length > 0 && <ul className="wa-problems">{o.items.map((x) => <li key={x}>{x}</li>)}</ul>}
          {o.extra}
        </Banner>
      )}
    </div>
  );
}

/** The foot of a settings form, kept in view while the form is on screen: what the last save answered, and the save
 * row once something was changed. So Save is never a scroll away, and neither is what it said. */
function SaveZone({ children }: { children: ReactNode }) {
  return <div className="wa-savezone">{children}</div>;
}

/** A form's save row: it comes when something was changed. `note`: what saving will do besides saving. */
function SaveBar({ dirty, saving, onDiscard, note, saveLabel = "Save" }: { dirty: boolean; saving: boolean; onDiscard: () => void; note?: ReactNode; saveLabel?: string }) {
  if (!dirty) return null;
  return (
    <div className="wa-savebar" role="group" aria-label="Unsaved changes">
      <div className="wa-savebar-text">
        <span className="wa-savebar-title"><span className="wa-savebar-dot" aria-hidden />Unsaved changes</span>
        {note && <span className="wa-savebar-note">{note}</span>}
      </div>
      <Button kind="ghost" onClick={onDiscard}>Discard changes</Button>
      <Button kind="primary" type="submit" busy={saving}>{saveLabel}</Button>
    </div>
  );
}

export function SettingsPage() {
  const me = useSession((s) => s.me)!;
  const loc = useLocation();
  const nav = useNavigate();
  const fromHash = TABS.find((t) => `#${t.id}` === loc.hash)?.id;
  const [tab, setTab] = useState<TabId>(fromHash ?? "address");
  useEffect(() => {
    if (fromHash && fromHash !== tab) setTab(fromHash);
  }, [fromHash]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!can(me, "core.settings.view")) {
    return (
      <Page title="Panel settings">
        <Banner tone="warn" title="Your account may not see the panel's settings">Ask the server's owner if you need them.</Banner>
      </Page>
    );
  }
  const edit = can(me, "core.settings.edit");
  const pick = (t: TabId) => {
    setTab(t);
    nav({ hash: t }, { replace: true });
  };
  return (
    <Page title="Panel settings" wide sub="Where the panel listens, its certificate, sign-in, hosted access, its look and its modules."
      actions={me.owner && <Button size="s" onClick={() => void setupAgain().then(() => nav("/setup"))}>Run the setup again</Button>}>
      {!edit && <ReadOnlyNote>You can see these settings. Only the owner can change them.</ReadOnlyNote>}
      <Tabs label="Settings sections" idBase="wa-settings" tabs={TABS} value={tab} onChange={pick} />
      <TabPanel idBase="wa-settings" id={tab}>
        {tab === "address" && <AddressTab edit={edit} />}
        {tab === "certificate" && <CertificateTab edit={edit} />}
        {tab === "signin" && <SignInTab edit={edit} />}
        {tab === "relay" && <RelayTab edit={edit} />}
        {tab === "branding" && <BrandingTab edit={edit} />}
        {tab === "modules" && <ModulesTab />}
        {tab === "map" && <MapArtTab edit={edit} />}
      </TabPanel>
    </Page>
  );
}

// ------------------------------------------------------------------------------------------------ settings files

/** One settings file as a form: its value from GET /api/core/settings/files, a draft, and a save that never retries. */
function useSettingsFile<K extends SettingsFileId>(id: K) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: FILES, queryFn: panel.settingsFiles });
  const file = q.data?.files.find((f) => f.id === id) as SettingsFile<K> | undefined;
  const [draft, setDraft] = useState<SettingsFiles[K] | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const value = draft ?? file?.value ?? null;
  const save = useMutation({
    mutationFn: (v: SettingsFiles[K]) => panel.saveSettingsFile(id, v),
    onSuccess: () => {
      setDraft(null);
      setOutcome({ tone: "ok", title: "Saved." });
      void qc.invalidateQueries({ queryKey: FILES });
    },
    onError: (e) => setOutcome(refused(e)),
  });
  const set = (patch: Partial<SettingsFiles[K]>) => {
    if (!value) return;
    setOutcome(null);
    setDraft({ ...value, ...patch });
  };
  return { q, file, value, set, dirty: draft !== null, save: () => value && save.mutate(value), saving: save.isPending, outcome, discard: () => { setDraft(null); setOutcome(null); } };
}

type FileForm<K extends SettingsFileId> = ReturnType<typeof useSettingsFile<K>>;

/** The file's own problems (settings the server refused when it read the file), the form, and its save row. */
function FileCard<K extends SettingsFileId>({ form, title, sub, edit, children, saveLabel = "Save" }: {
  form: FileForm<K>; title: string; sub?: ReactNode; edit: boolean; children: (v: SettingsFiles[K]) => ReactNode; saveLabel?: string;
}) {
  return (
    <Card title={title} sub={sub}>
      {form.q.isError ? <LoadError what="The settings" error={form.q.error} retry={() => void form.q.refetch()} />
        : !form.value ? <Loading />
        : (
          <form className="wa-form wa-form-wide" noValidate onSubmit={(e) => { e.preventDefault(); if (unfinishedToken(e.currentTarget)) return; if (form.dirty) form.save(); }}>
            {form.file && form.file.problems.length > 0 && (
              <Banner tone="warn" title={`${form.file.file} has problems: the panel uses the last good settings`}>
                <ul className="wa-problems">{form.file.problems.map((p) => <li key={p}>{sentence(p)}</li>)}</ul>
              </Banner>
            )}
            <fieldset className="wa-plain" disabled={!edit}>
              <div className="wa-sections">{children(form.value)}</div>
            </fieldset>
            <SaveZone>
              <OutcomeBanner o={form.outcome} />
              {edit && <SaveBar dirty={form.dirty} saving={form.saving} onDiscard={form.discard} saveLabel={saveLabel} />}
            </SaveZone>
            {edit && form.file && !form.dirty && <p className="wa-fine">Saved to {form.file.file} in the panel's data folder.</p>}
          </form>
        )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ address and TLS

const BINDS: { value: string; label: string; addr?: string; icon: ReactNode }[] = [
  { value: "127.0.0.1", label: "This machine only", addr: "127.0.0.1", icon: <MonitorSmartphone size={15} aria-hidden /> },
  { value: "0.0.0.0", label: "Every IPv4 address", addr: "0.0.0.0", icon: <Network size={15} aria-hidden /> },
  { value: "::", label: "Every address, IPv4 and IPv6", addr: "::", icon: <Globe size={15} aria-hidden /> },
  { value: "custom", label: "One address of this machine", icon: <Zap size={15} aria-hidden /> },
];
const BIND_HINTS: Record<string, string> = {
  "127.0.0.1": "Only a browser on the server's own computer reaches the panel (and the Kiln Launcher's tunnel, and hosted access).",
  "0.0.0.0": "Every network this machine is on, over IPv4.",
  "::": "Every network this machine is on, over IPv4 and IPv6.",
  custom: "One of this machine's own addresses, for a machine on more than one network.",
};
const PORTS = [{ value: 0, label: "Automatic" }, { value: 443, label: "443" }, { value: 8443, label: "8443" }, { value: 15737, label: "15737" }];
/** The certificate's choices, the one most servers want first. */
const MODE_ORDER: TlsMode[] = ["acme", "self-signed", "file", "off"];
const MODE_LABELS: Record<TlsMode, string> = {
  "self-signed": "Self-signed certificate", file: "My own certificate files", acme: "Let's Encrypt", off: "Off (plain HTTP)",
};
const MODE_ICONS: Record<TlsMode, ReactNode> = {
  acme: <ShieldCheck size={15} aria-hidden />, "self-signed": <Lock size={15} aria-hidden />, file: <FileKey2 size={15} aria-hidden />, off: <LockOpen size={15} aria-hidden />,
};
const MODE_HINTS: Record<TlsMode, string> = {
  "self-signed": "Made on first start and kept in the data folder. Browsers warn until you trust it; its fingerprint is in kiln.log and on the Overview.",
  file: "Your own PEM files (the full chain and the key), reloaded when they change.",
  acme: "A certificate from Let's Encrypt, renewed by the panel. Set it up under Certificate; until it arrives the panel uses a self-signed one.",
  off: "No encryption. Only for this machine, or behind a reverse proxy that does TLS.",
};
const ENGINE_LABELS: Record<TlsEngine, string> = { auto: "Automatic", kwtls: "kwtls (rustls)", "ssl-stream": "The system's (SslStream)" };
const ENGINE_HINT = "Automatic: kwtls (ECDSA certificates) when its library loads, else the system's (RSA and TLS 1.2 under Wine).";
/** The limits: the file's key, its label, the least and the most as the file has them, and how it is shown: sizes
 * that are whole KiB in KiB (`per` 1024), timeouts in seconds (`per` 1000), each with a step that suits it. */
const LIMITS: { k: string; label: string; min: number; max: number; unit?: string; step?: number; per?: number }[] = [
  { k: "maxConnections", label: "Connections at once", min: 1, max: 100000 },
  { k: "maxConnectionsPerIp", label: "Connections per address", min: 1, max: 100000 },
  { k: "maxRequestsPerConnection", label: "Requests per connection", min: 1, max: 10000000 },
  { k: "connectionsPerSecondPerIp", label: "New connections a second, per address", min: 0.1, max: 10000, step: 0.1 },
  { k: "requestsPerSecondPerIp", label: "Requests a second, per address", min: 0.1, max: 100000, step: 0.1 },
  { k: "requestBurstPerIp", label: "Request burst per address", min: 1, max: 100000 },
  { k: "maxHeaderBytes", label: "Header size", min: 1024, max: 1048576, unit: "KiB", per: 1024 },
  { k: "maxHeaderCount", label: "Headers per request", min: 8, max: 1000 },
  { k: "maxTargetBytes", label: "Address length", min: 256, max: 65536, unit: "bytes", step: 256 },
  { k: "maxBodyBytes", label: "Request body", min: 0, max: 67108864, unit: "KiB", per: 1024, step: 64 },
  { k: "maxWebSocketMessageBytes", label: "WebSocket message", min: 1024, max: 67108864, unit: "KiB", per: 1024, step: 64 },
  { k: "handshakeTimeoutMs", label: "TLS handshake timeout", min: 100, max: 600000, unit: "s", per: 1000, step: 0.5 },
  { k: "headerTimeoutMs", label: "Header timeout", min: 100, max: 600000, unit: "s", per: 1000, step: 0.5 },
  { k: "bodyTimeoutMs", label: "Body timeout", min: 100, max: 600000, unit: "s", per: 1000, step: 0.5 },
  { k: "writeTimeoutMs", label: "Write timeout", min: 100, max: 600000, unit: "s", per: 1000, step: 0.5 },
  { k: "keepAliveTimeoutMs", label: "Idle connection timeout", min: 100, max: 600000, unit: "s", per: 1000, step: 0.5 },
];

/** One limit as its stepper: in the unit it is shown in, sent in the unit the file keeps (a size that is not a whole
 * number of KiB is shown in bytes, as it is). */
function LimitField({ limit, value, onChange, disabled }: { limit: (typeof LIMITS)[number]; value: number; onChange: (v: number) => void; disabled: boolean }) {
  const { label, min, max, step } = limit;
  const whole = limit.per === 1024 ? value % 1024 === 0 : true;
  const per = limit.per && whole ? limit.per : 1;
  const unit = limit.per === 1024 && !whole ? "bytes" : limit.unit;
  const shown = value / per;
  return (
    <Stepper label={label} unit={unit} min={per === 1 ? min : Number((min / per).toFixed(3))} max={max / per} step={per === 1 && limit.per === 1024 ? 1024 : step ?? 1} value={shown} disabled={disabled}
      onChange={(n) => onChange(per === 1 ? n : Math.round(n * per))}
      hint={unit === "KiB" && shown >= 1024 ? bytesLabel(value) : unit === "bytes" && value >= 1024 ? bytesLabel(value) : unit === "s" && value >= 60000 ? msLabel(value) : undefined} />
  );
}

/** The names this page can offer for a list of host names: the one this browser used, and the hosted name. */
function useKnownNames(): { value: string }[] {
  const files = useQuery({ queryKey: FILES, queryFn: panel.settingsFiles });
  const relay = files.data?.files.find((f) => f.id === "relay") as SettingsFile<"relay"> | undefined;
  return nameSuggestions(ownHostName(typeof location === "undefined" ? "" : location.hostname), relay?.value.host || null);
}

/** Where the panel is reachable after a change of bind, port or TLS (best guess from this page's address). */
function newAddress(s: ServerSettings, mode: TlsMode): string {
  const proto = mode === "off" ? "http" : "https";
  const wild = s.bind === "0.0.0.0" || s.bind === "::";
  const host = wild || isLoopback(s.bind) ? location.hostname : s.bind.includes(":") ? `[${s.bind}]` : s.bind;
  const port = s.port || Number(location.port) || (proto === "https" ? 443 : 80);
  return `${proto}://${host}:${port}/`;
}

function AddressTab({ edit }: { edit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["core-settings"], queryFn: panel.settings });
  const [draft, setDraft] = useState<{ settings: ServerSettings; revision: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [custom, setCustom] = useState(false);
  const known = useKnownNames();
  const orig = q.data?.settings;
  const s = draft?.settings ?? orig ?? null;
  const save = useMutation({
    mutationFn: (next: { settings: ServerSettings; revision: string }) => panel.saveSettings(next.settings, next.revision),
    onSuccess: (_, { settings: next }) => {
      const moved = orig && (orig.bind !== next.bind || orig.port !== next.port || enumName(TLS_MODES, orig.tls.mode, "self-signed") !== enumName(TLS_MODES, next.tls.mode, "self-signed"));
      const url = newAddress(next, enumName(TLS_MODES, next.tls.mode, "self-signed"));
      setDraft(null);
      setOutcome(moved
        ? { tone: "warn", title: "Saved. The panel's listener restarts at its new address.", extra: <p className="wa-p">If this page stops answering, open <a href={url}>{url}</a> (sign in again there).</p> }
        : { tone: "ok", title: "Saved. Limits, hosts and the allowlist apply to the next request." });
      void qc.invalidateQueries({ queryKey: ["core-settings"] });
      void qc.invalidateQueries({ queryKey: ["panel-info"] });
    },
    onError: (e) => setOutcome(refused(e)),
  });
  if (q.isError) return <LoadError what="The panel's address settings" error={q.error} retry={() => void q.refetch()} />;
  if (!s || !orig) return <Card title="Address"><Loading /></Card>;
  const mode = enumName(TLS_MODES, s.tls.mode, "self-signed");
  const engine = enumName(TLS_ENGINES, s.tls.engine, "auto");
  const set = (patch: Partial<ServerSettings>) => {
    setOutcome(null);
    setDraft({ settings: { ...s, ...patch }, revision: draft?.revision ?? q.data!.revision });
  };
  const setTls = (patch: Partial<ServerSettings["tls"]>) => set({ tls: { ...s.tls, ...patch } });
  const bindChoice = custom || !BINDS.some((b) => b.value === s.bind) ? "custom" : s.bind;
  const off = !edit;
  const isPublic = !isLoopback(s.bind);
  const plainPublic = isPublic && mode === "off" && !s.reverseProxy.enabled;
  const listenerChange = s.bind !== orig.bind || s.port !== orig.port || mode !== enumName(TLS_MODES, orig.tls.mode, "self-signed") ||
    engine !== enumName(TLS_ENGINES, orig.tls.engine, "auto") || s.tls.hostnames.join() !== orig.tls.hostnames.join() || s.tls.certFile !== orig.tls.certFile || s.tls.keyFile !== orig.tls.keyFile;
  return (
    <form className="wa-tabpanel" noValidate onSubmit={(e) => {
      e.preventDefault();
      if (unfinishedToken(e.currentTarget)) return;
      if (!draft) return;
      save.mutate({ revision: draft.revision, settings: {
        ...s, tls: { ...s.tls, mode: enumValue(TLS_MODES, mode, orig.tls.mode), engine: enumValue(TLS_ENGINES, engine, orig.tls.engine) },
      } });
    }}>
      {q.data!.problems.length > 0 && (
        <Banner tone="warn" title="settings.json has problems: the panel uses the last good settings">
          <ul className="wa-problems">{q.data!.problems.map((p) => <li key={p}>{sentence(p)}</li>)}</ul>
        </Banner>
      )}
      <fieldset className="wa-plain wa-tabpanel" disabled={!edit}>
        <Card title="Address" sub="Where browsers reach the panel.">
          <div className="wa-form wa-form-wide">
            <ChipChoice label="Listen on" value={bindChoice} disabled={off} hint={BIND_HINTS[bindChoice]}
              options={BINDS.map((b) => ({ value: b.value, icon: b.icon, label: b.addr ? <>{b.label} <span className="k-mono wa-chip-code">{b.addr}</span></> : b.label }))}
              onChange={(v) => { if (v === "custom" || v === null) { setCustom(true); } else { setCustom(false); set({ bind: v }); } }} />
            <div className="wa-set-grid">
              {bindChoice === "custom" && (
                <TextField label="Address" value={s.bind} onChange={(v) => set({ bind: v.trim() })} mono placeholder="192.168.1.20" disabled={off}
                  error={s.bind !== "" && !isIp(s.bind) ? "An IP address of this machine, such as 192.168.1.20." : undefined} hint="An IP address of this machine, such as 192.168.1.20." />
              )}
              <Stepper label="Port" value={s.port} min={0} max={65535} presets={PORTS} disabled={off} onChange={(v) => set({ port: v })}
                hint="Automatic (0): the game's query port + 100 (15737 with the default 15637)." />
            </div>
            {isPublic && !plainPublic && (
              <Banner tone="warn" title="Reachable from other machines">
                Anyone who can reach this address sees the sign-in page. Keep TLS on, use long passwords and two-factor sign-in, and limit who may connect below if you can.
                A public address takes effect once the owner account exists.
              </Banner>
            )}
            {plainPublic && (
              <Banner tone="err" title="TLS is off on a public address">
                Passwords and sign-in cookies would cross the network unencrypted, so the panel refuses this and keeps listening on 127.0.0.1 only.
                Turn TLS on, or switch on "I have a reverse proxy" if one in front of the panel does TLS.
              </Banner>
            )}
            <div className="wa-set-grid">
              <TokenList label="Host names the panel answers to" value={s.allowedHosts} onChange={(v) => set({ allowedHosts: v })} mono disabled={off} validate={hostProblem} suggestions={known}
                placeholder="panel.example.com"
                hint="Protects against DNS rebinding. None: localhost, IP addresses and the TLS host names. A public address needs its DNS names here." />
              <TokenList label="Who may connect" value={s.ipAllowlist} onChange={(v) => set({ ipAllowlist: v })} mono disabled={off} validate={addressRangeProblem} placeholder="192.168.1.0/24"
                hint="Addresses or ranges such as 192.168.1.0/24. None: everyone (within the limits). This machine is always allowed." />
            </div>
          </div>
        </Card>
        <Card title="TLS" sub="How the connection is encrypted.">
          <div className="wa-form wa-form-wide">
            <Segmented label="Certificate" value={mode} disabled={off} onChange={(v) => setTls({ mode: v })} hint={MODE_HINTS[mode]}
              options={MODE_ORDER.map((m) => ({ value: m, label: MODE_LABELS[m], icon: MODE_ICONS[m] }))} />
            {mode === "file" && (
              <div className="wa-set-grid">
                <TextField label="Certificate file (full chain, PEM)" value={s.tls.certFile} onChange={(v) => setTls({ certFile: v })} mono placeholder="certs/fullchain.pem" disabled={off}
                  hint="Absolute, or relative to the panel's data folder." />
                <TextField label="Key file (PEM)" value={s.tls.keyFile} onChange={(v) => setTls({ keyFile: v })} mono placeholder="certs/privkey.pem" disabled={off}
                  hint="Absolute, or relative to the panel's data folder." />
              </div>
            )}
            {mode === "off" && !isPublic && <Banner tone="warn" title="Plain HTTP">Fine on this machine only. Anything else should reach the panel over TLS.</Banner>}
            {mode !== "off" && (
              <>
                <Segmented label="TLS engine" value={engine} disabled={off} onChange={(v) => setTls({ engine: v })} hint={ENGINE_HINT}
                  options={TLS_ENGINES.map((m) => ({ value: m, label: ENGINE_LABELS[m] }))} />
                <TokenList label="Names in the self-signed certificate" value={s.tls.hostnames} onChange={(v) => setTls({ hostnames: v })} mono disabled={off} validate={hostProblem} suggestions={known}
                  placeholder="panel.example.com" hint="Besides localhost, 127.0.0.1 and ::1. Also counts as host names the panel answers to." />
                <Toggle label="Tell browsers to use HTTPS only (HSTS)" checked={s.hsts} onChange={(v) => set({ hsts: v })} disabled={off}
                  hint="Only for DNS names, never for localhost or IP addresses." />
              </>
            )}
          </div>
        </Card>
        <Card title="Reverse proxy" sub="A web server in front of the panel (nginx, Caddy...).">
          <div className="wa-form wa-form-wide">
            <Toggle label="I have a reverse proxy" checked={s.reverseProxy.enabled} onChange={(v) => set({ reverseProxy: { ...s.reverseProxy, enabled: v } })} disabled={off}
              hint="Allows TLS off on a public address and trusts X-Forwarded-For, -Proto and -Host from the addresses below." />
            {s.reverseProxy.enabled && (
              <TokenList label="Trusted proxies" value={s.reverseProxy.trustedProxies} onChange={(v) => set({ reverseProxy: { ...s.reverseProxy, trustedProxies: v } })} mono disabled={off}
                validate={addressRangeProblem} suggestions={[{ value: "127.0.0.1" }, { value: "::1" }]} placeholder="127.0.0.1" hint="The proxy's addresses or ranges." />
            )}
          </div>
        </Card>
        <Card title="Limits" sub="Connection and request limits. The defaults suit almost every server.">
          <details className="wa-details">
            <summary>Show the limits</summary>
            <div className="wa-form-grid wa-limit-grid">
              {LIMITS.map((l) => <LimitField key={l.k} limit={l} value={s.limits[l.k] ?? 0} disabled={off} onChange={(n) => set({ limits: { ...s.limits, [l.k]: n } })} />)}
            </div>
          </details>
        </Card>
      </fieldset>
      <SaveZone>
        <OutcomeBanner o={outcome} />
        {edit && (
          <SaveBar dirty={!!draft} saving={save.isPending} onDiscard={() => { setDraft(null); setCustom(false); setOutcome(null); }}
            note={listenerChange ? "Saving restarts the panel's listener: this page may need to be opened at the new address." : undefined} />
        )}
      </SaveZone>
    </form>
  );
}

// ------------------------------------------------------------------------------------------------ certificate

const CHALLENGES: { value: AcmeChallenge; label: string; hint: string }[] = [
  { value: "http-01", label: "HTTP (port 80)", hint: "Let's Encrypt connects to port 80 on each name. The panel answers there while an order is checked, so port 80 must reach this machine." },
  { value: "tls-alpn-01", label: "TLS (port 443)", hint: "Let's Encrypt connects to port 443, so the panel must listen on 443 or have 443 forwarded to it. The panel's own listener answers." },
  { value: "dns-01", label: "DNS (through the relay)", hint: "Needs hosted access (the relay): it sets the DNS record for your registered name. Nothing has to be reachable from outside." },
];

function CertificateTab({ edit }: { edit: boolean }) {
  const me = useSession((s) => s.me)!;
  const status = useQuery({ queryKey: ["acme-status"], queryFn: panel.acmeStatus, refetchInterval: 15_000, enabled: can(me, "acme.view") });
  const info = useQuery({ queryKey: ["panel-info"], queryFn: ep.info });
  const form = useSettingsFile("acme");
  const known = useKnownNames();
  const off = !edit;
  const [renew, setRenew] = useState<Outcome | null>(null);
  const go = useMutation({
    mutationFn: panel.acmeRenew,
    onSuccess: () => { setRenew({ tone: "ok", title: "Renewal started. The status below updates within a minute." }); void status.refetch(); },
    onError: (e) => setRenew(isApiError(e) && e.code === "acme_blocked" ? { tone: "warn", title: `Not started: ${sentence(e.message)}` } : refused(e)),
  });
  const cert = info.data?.tls.certificate;
  const a = status.data;
  return (
    <>
      <Card title="Certificate in use">
        {info.isError ? <LoadError what="The certificate" error={info.error} retry={() => void info.refetch()} />
          : !info.data ? <Loading />
          : !cert ? <Empty title="No certificate" icon={<LockOpen size={19} strokeWidth={1.75} />}>TLS is off: the panel answers over plain HTTP. Choose a certificate under Address and TLS.</Empty>
          : (
            <dl className="wa-kv">
              <dt>From</dt><dd>{cert.source}</dd>
              <dt>Names</dt><dd className="k-mono wa-break">{cert.names.join(", ")}</dd>
              <dt>Valid until</dt><dd>{when(cert.notAfter)}</dd>
              <dt>Key</dt><dd>{cert.keyType}, chain of {cert.chain}</dd>
              <dt>Engine</dt><dd>{info.data.tls.engine}</dd>
              <dt>Fingerprint</dt><dd><Copyable text={cert.sha256} name="the fingerprint" /></dd>
            </dl>
          )}
      </Card>
      {can(me, "acme.view") && (
        <Card title="Let's Encrypt" sub="Ordered and renewed by the panel itself while the TLS certificate is set to Let's Encrypt."
          actions={can(me, "acme.renew") && a?.active && <Button size="s" busy={go.isPending} onClick={() => go.mutate()}>Renew now</Button>}>
          {status.isError ? <LoadError what="The certificate's status" error={status.error} retry={() => void status.refetch()} />
            : !a ? <Loading />
            : (
              <div className="wa-form wa-form-wide">
                <div className="wa-row">
                  {a.active ? <Pill tone={a.lastError ? "warn" : "ok"}>active</Pill> : <Pill tone="idle">not in use</Pill>}
                  <span>{a.blocked === "tls.mode is not acme" ? "The panel's certificate is not set to Let's Encrypt." : sentence(a.blocked ? `Waiting: ${a.blocked}` : a.phase)}</span>
                </div>
                {!a.active && a.blocked?.includes("tls.mode") && <p className="wa-note">Set the certificate to Let's Encrypt under Address and TLS to use it.</p>}
                <dl className="wa-kv">
                  {a.certificate && <><dt>Certificate</dt><dd>{a.certificate.names.join(", ")}, until {when(a.certificate.notAfter)} ({a.certificate.keyType})</dd></>}
                  <dt>Last try</dt><dd>{a.lastAttempt ? `${when(a.lastAttempt)} (${ago(a.lastAttempt)})` : "never"}</dd>
                  <dt>Last success</dt><dd>{when(a.lastSuccess)}</dd>
                  {a.nextAttempt && <><dt>Next try</dt><dd>{when(a.nextAttempt)}</dd></>}
                  <dt>Orders this week</dt><dd>{a.ordersThisWeek} of {a.maxOrdersPerWeek}</dd>
                  {a.failures > 0 && <><dt>Failures in a row</dt><dd>{a.failures}</dd></>}
                </dl>
                {a.lastError && <Banner tone="err" title="The last try failed">{sentence(a.lastError)}</Banner>}
                <OutcomeBanner o={renew} />
              </div>
            )}
        </Card>
      )}
      <FileCard form={form} edit={edit} title="Let's Encrypt settings" sub="Used while the certificate is set to Let's Encrypt. Nothing is ordered until you accept the terms.">
        {(v) => {
          const ch = CHALLENGES.find((c) => c.value === v.challenge) ?? CHALLENGES[0];
          return (
            <>
              <TokenList label="Names to certify" value={v.names} onChange={(names) => form.set({ names })} mono max={20} disabled={off} validate={certNameProblem}
                suggestions={known.filter((k) => !certNameProblem(k.value))} placeholder="panel.example.com"
                hint="DNS names that point at this server (no wildcards, no IP addresses, at most 20)." />
              <Segmented label="Challenge" value={v.challenge} disabled={off} onChange={(challenge) => form.set({ challenge })} hint={ch.hint}
                options={CHALLENGES.map((c) => ({ value: c.value, label: c.label }))} />
              {v.challenge === "http-01" && (
                <div className="wa-set-grid">
                  <TextField label="Answer on address (optional)" value={v.http01Bind} onChange={(http01Bind) => form.set({ http01Bind: http01Bind.trim() })} mono disabled={off}
                    placeholder="every address" error={v.http01Bind !== "" && !isIp(v.http01Bind) ? "An IP address of this machine, or empty for every address." : undefined} hint="Empty: every address." />
                  <Stepper label="Answer on port" value={v.http01Port} min={0} max={65535} disabled={off} presets={[{ value: 80, label: "80" }, { value: 8080, label: "8080" }]}
                    onChange={(http01Port) => form.set({ http01Port })} hint="80 unless port 80 is forwarded to another port." />
                </div>
              )}
              {v.challenge === "dns-01" && (
                <DurationPicker label="Wait for the DNS record" unit="s" value={v.dns01PropagationSeconds} min={5} max={300} presets={[10, 30, 60, 120]} disabled={off}
                  onChange={(n) => form.set({ dns01PropagationSeconds: n })} hint="How long the record gets to spread before Let's Encrypt looks for it." />
              )}
              <div className="wa-narrow-field">
                <TextField label="Contact email (optional)" type="email" inputMode="email" value={v.email} onChange={(email) => form.set({ email })} autoComplete="email" placeholder="you@example.com"
                  spellCheck={false} disabled={off} hint="For expiry notices from the CA." />
              </div>
              <Toggle label="I accept the certificate authority's terms of service" checked={v.acceptTerms} onChange={(acceptTerms) => form.set({ acceptTerms })} disabled={off}
                hint={<>For Let's Encrypt: the subscriber agreement at <a href="https://letsencrypt.org/repository/" target="_blank" rel="noreferrer">letsencrypt.org/repository</a>.</>} />
              <details className="wa-details">
                <summary>The CA, renewal and limits</summary>
                <div className="wa-sections">
                  <TextField label="ACME directory" value={v.directory} onChange={(directory) => form.set({ directory: directory.trim() })} mono inputMode="url" disabled={off}
                    placeholder="https://acme-v02.api.letsencrypt.org/directory"
                    error={v.directory !== "" && !/^https:\/\/\S+$/.test(v.directory) ? "An https URL." : undefined} hint="An https URL. Let's Encrypt's is the default." />
                  <div className="wa-set-grid">
                    <Stepper label="Renew when fewer days are left" unit="days" value={v.renewDaysBefore} min={1} max={60} disabled={off}
                      presets={[{ value: 14, label: "14" }, { value: 30, label: "30" }]} onChange={(n) => form.set({ renewDaysBefore: n })} />
                    <Stepper label="Orders per week, at most" value={v.maxOrdersPerWeek} min={1} max={50} disabled={off} onChange={(n) => form.set({ maxOrdersPerWeek: n })} />
                    <DurationPicker label="Wait after a failure, at least" unit="min" value={v.minRetryMinutes} min={1} max={1440} presets={[5, 15, 60]} disabled={off}
                      onChange={(n) => form.set({ minRetryMinutes: n })} />
                    <DurationPicker label="Wait after failures, at most" unit="h" value={v.maxRetryHours} min={1} max={168} presets={[6, 12, 24, 48]} disabled={off}
                      onChange={(n) => form.set({ maxRetryHours: n })} />
                  </div>
                </div>
              </details>
            </>
          );
        }}
      </FileCard>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ sign-in

function SignInTab({ edit }: { edit: boolean }) {
  const me = useSession((s) => s.me)!;
  const status = useQuery({ queryKey: ["identity-status"], queryFn: panel.identityStatus, enabled: can(me, "users.view") });
  const identity = useSettingsFile("identity");
  const auth = useSettingsFile("auth");
  const st = status.data;
  const off = !edit;
  return (
    <>
      {can(me, "users.view") && (
        <Card title="Sign-in providers" sub="Steam and Discord only sign in accounts whose user linked them (My account). They never make an account or give a role.">
          {status.isError ? <LoadError what="The providers' status" error={status.error} retry={() => void status.refetch()} />
            : !st ? <Loading />
            : (
              <div className="wa-form wa-form-wide">
                <dl className="wa-kv">
                  <dt>Steam</dt><dd>{st.steam.active ? <Pill tone="ok">on</Pill> : st.steam.enabled ? <Pill tone="warn">switched on, not working</Pill> : <Pill tone="idle">off</Pill>}</dd>
                  <dt>Discord</dt><dd>{st.discord.active ? <Pill tone="ok">{st.discord.ownerOnly ? "on, owners only" : "on"}</Pill> : st.discord.enabled ? <Pill tone="warn">switched on, not working</Pill> : <Pill tone="idle">off</Pill>}</dd>
                  {st.discord.enabled && <><dt>Discord server</dt><dd className="k-mono">{st.discord.guildId || "not set"}</dd></>}
                  <dt>This panel's id</dt><dd><Copyable text={st.panelId} name="the panel's id" /></dd>
                </dl>
                {st.discord.enabled && !st.discord.keyPinned && (
                  <Banner tone="warn" title="Discord sign-in stays off">This build has no key for the broker {st.discord.broker}, so its answers cannot be checked.</Banner>
                )}
              </div>
            )}
        </Card>
      )}
      <FileCard form={identity} edit={edit} title="Steam and Discord" sub="Both are off until you switch them on.">
        {(v) => (
          <>
            <Toggle label="Sign in with Steam" checked={v.steam.enabled} onChange={(on) => identity.set({ steam: { ...v.steam, enabled: on } })} disabled={off}
              hint="Straight to steamcommunity.com, no broker. Linking a Steam account also marks its player as you on Player activity." />
            {v.steam.enabled && (
              <RoleMapEditor title="Panel roles from Kiln permission groups" value={v.steam.roleMap ?? []} onChange={(roleMap) => identity.set({ steam: { ...v.steam, roleMap } })}
                fromLabel="Permission group" fromHint="Group names come from kiln/config/permissions.json." mono={false} edit={edit} check={groupNameProblem} placeholder="admins"
                sentence="At each Steam sign-in, an account whose linked SteamID is in one of these groups gets the panel role beside it. These roles are kept apart from the ones set on Users and roles and go at once when you remove the line. The owner role is never given." />
            )}
            <Toggle label="Sign in with Discord" checked={v.discord.enabled} onChange={(on) => identity.set({ discord: { ...v.discord, enabled: on } })} disabled={off}
              hint="Through the frostdev.io broker, which tells the panel the user's roles on your Discord server." />
            {v.discord.enabled && (
              <div className="wa-sections">
                <Toggle label="Owners only" checked={!!v.discord.ownerOnly} onChange={(ownerOnly) => identity.set({ discord: { ...v.discord, ownerOnly } })} disabled={off}
                  hint="Only owner accounts may link Discord and use it to sign in (the setup wizard turns this on for you). Off: everyone with an account here who links their Discord." />
                <div className="wa-set-grid">
                  <TextField label="Discord server (guild) id" value={v.discord.guildId} onChange={(guildId) => identity.set({ discord: { ...v.discord, guildId: guildId.replace(/\s/g, "") } })} mono inputMode="numeric"
                    placeholder="1568454645683195976" disabled={off} error={v.discord.guildId !== "" ? discordIdProblem(v.discord.guildId) ?? undefined : undefined}
                    hint="Right-click the server in Discord (developer mode on) and copy its id." />
                  <TextField label="Broker" value={v.discord.broker} onChange={(broker) => identity.set({ discord: { ...v.discord, broker: broker.trim() } })} mono inputMode="url" placeholder="https://frostdev.io"
                    disabled={off} error={v.discord.broker !== "" ? originProblem(v.discord.broker) ?? undefined : undefined} hint="An https origin. Only a broker this build has a key for works." />
                </div>
                <TokenList label="Discord roles that may sign in" value={v.discord.allowedRoles} onChange={(allowedRoles) => identity.set({ discord: { ...v.discord, allowedRoles } })} mono disabled={off}
                  validate={discordIdProblem} placeholder="a role's id"
                  hint="Role ids (right-click a role in Discord, Copy ID). None: any member of the server. A role here only lets a linked account sign in; it never gives a panel role." />
                <RoleMapEditor title="Panel roles from Discord roles" value={v.discord.roleMap ?? []} onChange={(roleMap) => identity.set({ discord: { ...v.discord, roleMap } })}
                  fromLabel="Discord role id" fromHint="Role ids are digits: right-click the role in Discord (developer mode on) and copy its id." mono edit={edit} check={discordIdProblem} placeholder="a role's id"
                  sentence="At each Discord sign-in, an account whose user has one of these Discord roles gets the panel role beside it. These roles are kept apart from the ones set on Users and roles and go at once when you remove the line. The owner role is never given." />
              </div>
            )}
          </>
        )}
      </FileCard>
      <FileCard form={auth} edit={edit} title="Sessions and passwords">
        {(v) => (
          <>
            <div className="wa-set-grid">
              <DurationPicker label="Sign out after idle" unit="min" value={v.sessionIdleMinutes} min={5} max={1440} presets={[15, 30, 60, 240, 1440]} disabled={off}
                onChange={(n) => auth.set({ sessionIdleMinutes: n })} hint="A session nobody uses for this long ends." />
              <DurationPicker label="Sign out after, whatever the use" unit="h" value={v.sessionAbsoluteHours} min={1} max={720} presets={[12, 24, 168, 720]} disabled={off}
                onChange={(n) => auth.set({ sessionAbsoluteHours: n })} hint="Even a session in use ends after this long." />
              <Stepper label="Shortest password" unit="characters" value={v.passwordMinLength} min={8} max={128} presets={[{ value: 12, label: "12" }, { value: 16, label: "16" }, { value: 20, label: "20" }]} disabled={off}
                onChange={(n) => auth.set({ passwordMinLength: n })} />
              <Stepper label="Sessions per account" value={v.maxSessionsPerAccount} min={1} max={100} disabled={off} onChange={(n) => auth.set({ maxSessionsPerAccount: n })}
                hint="The oldest ends when one more signs in." />
              <Stepper label="Live connections per account" value={v.maxSocketsPerAccount} min={1} max={64} disabled={off} onChange={(n) => auth.set({ maxSocketsPerAccount: n })} />
            </div>
            <Toggle label="One-time sign-in from the Kiln Launcher" checked={v.launcherLogin} onChange={(launcherLogin) => auth.set({ launcherLogin })} disabled={off}
              hint={`"Open web panel" in the launcher signs in as the owner with a link that works once.`} />
            <details className="wa-details">
              <summary>Sign-in attempts and lockouts</summary>
              <div className="wa-set-grid">
                <Stepper label="Attempts per minute per address" value={v.signIn.attemptsPerMinutePerIp} min={1} max={600} disabled={off} onChange={(n) => auth.set({ signIn: { ...v.signIn, attemptsPerMinutePerIp: n } })} />
                <Stepper label="Attempts per minute per account" value={v.signIn.attemptsPerMinutePerAccount} min={1} max={60} disabled={off} onChange={(n) => auth.set({ signIn: { ...v.signIn, attemptsPerMinutePerAccount: n } })} />
                <Stepper label="Failures before an account locks" value={v.signIn.accountFreeFailures} min={1} max={100} disabled={off} onChange={(n) => auth.set({ signIn: { ...v.signIn, accountFreeFailures: n } })} />
                <Stepper label="Failures before an address locks" value={v.signIn.ipFreeFailures} min={1} max={1000} disabled={off} onChange={(n) => auth.set({ signIn: { ...v.signIn, ipFreeFailures: n } })} />
                <DurationPicker label="First lockout" unit="s" value={v.signIn.lockoutBaseSeconds} min={1} max={3600} presets={[30, 60, 300, 900]} disabled={off}
                  onChange={(n) => auth.set({ signIn: { ...v.signIn, lockoutBaseSeconds: n } })} hint="It doubles with each further failure, up to the longest lockout." />
                <DurationPicker label="Longest lockout" unit="s" value={v.signIn.lockoutMaxSeconds} min={1} max={86400} presets={[900, 3600, 21600, 86400]} disabled={off}
                  onChange={(n) => auth.set({ signIn: { ...v.signIn, lockoutMaxSeconds: n } })} error={v.signIn.lockoutMaxSeconds < v.signIn.lockoutBaseSeconds ? "Not shorter than the first lockout." : undefined} />
              </div>
            </details>
            <details className="wa-details">
              <summary>Password hashing (applies at the next start)</summary>
              <div className="wa-set-grid">
                <Stepper label="PBKDF2 iterations" value={v.pbkdf2Iterations} min={600000} max={10000000} step={50000} disabled={off} onChange={(n) => auth.set({ pbkdf2Iterations: n })}
                  presets={[{ value: 600000, label: "600,000" }, { value: 1000000, label: "1 million" }, { value: 2000000, label: "2 million" }]} hint="More is slower to guess and slower to check." />
                <Stepper label="Password checks at once" value={v.maxConcurrentHashes} min={1} max={16} disabled={off} onChange={(n) => auth.set({ maxConcurrentHashes: n })} hint="Each uses one core for a moment." />
              </div>
            </details>
          </>
        )}
      </FileCard>
    </>
  );
}

/** Lines of "this provider group gives that panel role" (at most 32; never the owner role). The group or role id on
 * the left comes from the provider, so it is typed (and checked for its shape); the panel role is chosen. */
function RoleMapEditor({ title, value, onChange, fromLabel, fromHint, sentence: line, mono, edit, check, placeholder }: {
  title: string; value: RoleMapping[]; onChange: (v: RoleMapping[]) => void; fromLabel: string; fromHint: string; sentence: string; mono: boolean; edit: boolean;
  check: (from: string) => string | null; placeholder: string;
}) {
  const me = useSession((s) => s.me)!;
  const roles = useQuery({ queryKey: ["roles"], queryFn: ep.roles, enabled: can(me, "users.view") });
  const options = (roles.data ?? []).filter((r) => r.id !== "owner").map((r) => ({ value: r.id, label: r.name, sub: r.id !== r.name.toLowerCase() ? r.id : undefined }));
  const set = (i: number, patch: Partial<RoleMapping>) => onChange(value.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <fieldset className="wa-fieldset">
      <legend>{title}</legend>
      <p className="wa-note">{line} {fromHint}</p>
      {!value.length && <p className="k-muted wa-p">None: sign-in gives no roles.</p>}
      {value.map((m, i) => (
        <div key={i} className="wa-key-row wa-map-row">
          <TextField label={fromLabel} value={m.from} onChange={(from) => set(i, { from: from.trim() })} mono={mono} placeholder={placeholder} disabled={!edit}
            inputMode={mono ? "numeric" : undefined} error={m.from !== "" ? check(m.from) ?? undefined : undefined} />
          {options.length ? (
            <Combo label="Panel role" value={m.role} onChange={(role) => set(i, { role })} placeholder="Choose a role" disabled={!edit}
              options={[...(m.role && !options.some((o) => o.value === m.role) ? [{ value: m.role, label: m.role, sub: "not a role now" }] : []), ...options]} />
          ) : <TextField label="Panel role id" value={m.role} onChange={(role) => set(i, { role: role.trim() })} mono disabled={!edit} />}
          <Button kind="ghost" aria-label={`Remove the line for ${m.from || `line ${i + 1}`}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <div className="wa-row"><Button size="s" disabled={value.length >= 32} onClick={() => onChange([...value, { from: "", role: options[0]?.value ?? "" }])}>Add a line</Button></div>
    </fieldset>
  );
}

// ------------------------------------------------------------------------------------------------ hosted access

const RELAY_STATE: Record<string, [Tone, string]> = {
  off: ["idle", "off"], waiting: ["warn", "waiting"], connected: ["ok", "connected"], error: ["err", "error"],
};

function RelayTab({ edit }: { edit: boolean }) {
  const status = useQuery({ queryKey: ["relay-status"], queryFn: panel.relay, refetchInterval: 10_000 });
  const form = useSettingsFile("relay");
  const r = status.data;
  const [tone, label] = RELAY_STATE[r?.state ?? "off"] ?? ["idle", r?.state ?? "?"];
  return (
    <>
      <Card title="Hosted access" sub="Your panel at a kiln.nexus name, with no port to open." actions={r && <Pill tone={tone}>{label}</Pill>}>
        <div className="wa-form wa-form-wide">
          <p className="wa-p" data-testid="kiln-nexus-note"><strong>{KILN_NEXUS_NOTE}</strong></p>
          {status.isError ? <LoadError what="The relay's status" error={status.error} retry={() => void status.refetch()} />
            : !r ? <Loading />
            : (
              <>
                <dl className="wa-kv">
                  <dt>Name</dt><dd className="k-mono">{r.host ? <a href={`https://${r.host}/`} target="_blank" rel="noopener noreferrer">{r.host}</a> : "not set"}</dd>
                  {r.scheduled && (
                    <><dt>Scheduled</dt><dd>{r.scheduled.to === null ? "released" : `moved to the key ${shortFingerprint(r.scheduled.to)}`} on {when(r.scheduled.at)} (see the notice at the top: Undo)</dd></>
                  )}
                </dl>
                {r.movingHere && (
                  <Banner tone="info" title={`${r.host} is moving to this server`}>
                    It switches on {when(r.movingHere)}: for 24 hours the server it leaves keeps the name and can undo the move. This panel connects then
                    by itself, and gets its certificate after that.
                  </Banner>
                )}
                {r.enabled && r.waitingFor.length > 0 && (
                  <Banner tone="warn" title="Waiting for">
                    <ul className="wa-problems">{r.waitingFor.map((w) => <li key={w}>{sentence(w)}</li>)}</ul>
                  </Banner>
                )}
                {r.lastError && <Banner tone="err" title="The last connection failed">{sentence(r.lastError)}</Banner>}
                <details className="wa-details">
                  <summary>Details</summary>
                  <div className="wa-stack">
                    <p className="wa-p">The panel keeps one connection open to the relay, and the relay passes browsers' encrypted traffic through to it by name.
                      <strong> The relay never decrypts the traffic:</strong> TLS ends here, with a certificate whose key never leaves this server.</p>
                    <dl className="wa-kv">
                      <dt>Relay</dt><dd className="k-mono">{r.origin}</dd>
                      {r.since && <><dt>Since</dt><dd>{when(r.since)}</dd></>}
                    </dl>
                    {r.publicKey ? (
                      <>
                        <span className="k-label">This panel's public key</span>
                        <Copyable text={r.publicKey.trim()} block name="the public key" />
                        <p className="wa-note">Not a secret. To register the name by hand instead of claiming it, the owner sends this key to the relay's operator.</p>
                      </>
                    ) : <p className="wa-note">The panel makes its key pair when hosted access is first switched on, or with the first claim link; its public key then shows here.</p>}
                  </div>
                </details>
              </>
            )}
        </div>
      </Card>
      <FileCard form={form} edit={edit} title="Relay settings">
        {(v) => (
          <>
            <Toggle label="Use hosted access" checked={v.enabled} onChange={(enabled) => form.set({ enabled })} disabled={!edit} hint="Needs TLS on and the name in the certificate's names." />
            <div className="wa-set-grid">
              <TextField label="Registered name" value={v.host} onChange={(host) => form.set({ host: host.trim().toLowerCase() })} mono placeholder="myserver.kiln.nexus" spellCheck={false} disabled={!edit}
                error={v.host !== "" ? certNameProblem(v.host) ?? undefined : undefined}
                hint="Such as myserver.kiln.nexus, in lower case: the name you claim (or the relay's operator registered)." />
              <TextField label="Relay" value={v.origin} onChange={(origin) => form.set({ origin: origin.trim() })} mono inputMode="url" placeholder="https://frostdev.io" disabled={!edit}
                error={v.origin !== "" ? originProblem(v.origin) ?? undefined : undefined} hint="An https origin." />
            </div>
          </>
        )}
      </FileCard>
      {r && <ClaimCard r={r} edit={edit} />}
    </>
  );
}

/** A claim refused: the dialog for a recent proof, what to fix, or the message. */
function claimRefused(e: unknown): Outcome {
  if (isApiError(e) && e.code === "reauth_required") return { tone: "warn", title: "Confirm it is you in the dialog, then press Make a claim link again." };
  if (isApiError(e) && e.status === 409) return { tone: "warn", title: sentence(e.message) };
  if (isApiError(e) && e.status === 403) return { tone: "err", title: "Your account may not make claim links." };
  return { tone: "err", title: `No claim link. ${explain(e)}` };
}

/** Claim this name (lane L1): a one-time link to the relay's Discord claim pages, signed with this panel's relay key. */
function ClaimCard({ r, edit }: { r: RelayStatus; edit: boolean }) {
  const [link, setLink] = useState<RelayClaimLink | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const qc = useQueryClient();
  const make = useMutation({
    mutationFn: panel.relayClaim,
    onSuccess: (l) => {
      setLink(l);
      setOutcome(null);
      void qc.invalidateQueries({ queryKey: ["relay-status"] });
    },
    onError: (e) => {
      setLink(null);
      setOutcome(claimRefused(e));
    },
  });
  const where = isClaimPages(r.namesPage) ? new URL(r.namesPage).host : "the relay";
  return (
    <Card title="Claim this name" sub="With your Discord account (a member of the Kiln Discord).">
      <div className="wa-form wa-form-wide">
        {!r.host && <p className="wa-note">Set the registered name above (such as myserver.kiln.nexus) and save first.</p>}
        {edit ? (
          <div className="wa-row">
            <Button kind="primary" onClick={() => make.mutate()} busy={make.isPending} disabled={!r.host}>Make a claim link</Button>
          </div>
        ) : <p className="wa-note">Only the owner can make a claim link.</p>}
        <OutcomeBanner o={outcome} />
        {link && (
          <Banner tone="ok" title="Claim link ready">
            <div className="wa-stack">
              {isClaimUrl(link.url) && (
                <p><a className="k-btn k-btn-primary" href={link.url} target="_blank" rel="noopener noreferrer">Open the claim page</a></p>
              )}
              <Copyable text={link.url} block name="the claim link" />
              <p className="wa-note">Open it yourself and sign in with the Discord account that should own the name: whoever opens it first can claim
                the name for this server. It works until {when(link.expires)}.</p>
              {r.fingerprint && <p className="wa-note">The claim page shows this server's key: <span className="k-mono" title={r.fingerprint}>{shortFingerprint(r.fingerprint)}</span></p>}
              {link.warnings.length > 0 && <ul className="wa-problems">{link.warnings.map((w) => <li key={w}>{sentence(w)}</li>)}</ul>}
            </div>
          </Banner>
        )}
        <details className="wa-details">
          <summary>Details</summary>
          <div className="wa-stack">
            <p className="wa-p">Members of the Kiln Discord server claim the name above for this server themselves, on the claim pages at {where} (one name per
              Discord account). The link proves the claim comes from this server's key; it works once, for 15 minutes. Once the name is claimed, the
              panel connects within seconds if hosted access is on; an unused claim lapses after an hour. A name already in use on another server
              moves here 24 hours after the claim: that server keeps it until then and can undo the move.</p>
          </div>
        </details>
        {isClaimPages(r.namesPage) && (
          <p className="wa-note">Your name, its state, what is scheduled for it, releasing it and moving it to a new key: <a href={r.namesPage} target="_blank" rel="noopener noreferrer">Your panel name</a>.</p>
        )}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ branding

function BrandingTab({ edit }: { edit: boolean }) {
  const form = useSettingsFile("branding");
  const branding = useSession((s) => s.branding);
  const qc = useQueryClient();
  const refreshBranding = async () => {
    const b = await ep.branding().catch(() => null);
    if (b) session.setState({ branding: b });
    void qc.invalidateQueries({ queryKey: FILES });
  };
  // the shell shows the new name and colour as soon as they are saved
  useEffect(() => {
    if (form.outcome?.tone === "ok") void refreshBranding();
  }, [form.outcome]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <FileCard form={form} edit={edit} title="Name and colour" sub="Shown in the top bar, on the sign-in page and on the public page.">
        {(v) => <NameAndColour v={v} set={form.set} fallback={branding.name} edit={edit} />}
      </FileCard>
      <Card title="Logo and favicon" sub="A PNG, WebP or ICO image, at most 512 KiB. SVG is refused.">
        <div className="wa-sections">
          <BrandImage kind="logo" title="Logo" url={branding.logo} edit={edit} onChange={refreshBranding} />
          <BrandImage kind="favicon" title="Favicon (the browser tab's icon)" url={branding.favicon} edit={edit} onChange={refreshBranding} />
        </div>
      </Card>
    </>
  );
}

function NameAndColour({ v, set, fallback, edit }: { v: SettingsFiles["branding"]; set: (p: Partial<SettingsFiles["branding"]>) => void; fallback: string; edit: boolean }) {
  const accent = v.accent && /^#[0-9a-f]{6}$/i.test(v.accent) ? v.accent.toLowerCase() : null;
  const warning = accentWarning(accent);
  return (
    <>
      <div className="wa-narrow-field">
        <TextField label="Server name" value={v.name ?? ""} onChange={(name) => set({ name: name === "" ? null : name })} maxLength={64} disabled={!edit} placeholder={fallback}
          hint={`Empty: the game server's name (now "${fallback}").`} />
      </div>
      <Swatches label="Accent colour" value={accent} onChange={(a) => set({ accent: a })} colors={ACCENTS} allowNone={{ label: "None: Kiln's ember" }} disabled={!edit}
        hint="The colour of the main button, the page you are on and what is switched on. None: Kiln's ember." />
      {warning && <p className="k-error-text wa-p" role="status">{warning}</p>}
      <AccentPreview accent={accent} name={v.name ?? fallback} />
    </>
  );
}

/** How the chosen accent looks where it is used: the main button, the page you are on, a switch that is on. Drawn with
 * the panel's own pieces, tinted for this box only (the saved accent tints the whole panel). */
function AccentPreview({ accent, name }: { accent: string | null; name: string }) {
  const tint = (accent ? accentVars(accent) : accentVars("#ff6a1a")) as unknown as CSSProperties;
  return (
    <div className="wa-accent-preview" style={tint} aria-hidden>
      <span className="wa-accent-brand"><span className="wa-mark" /> <span className="wa-ellipsis">{name}</span></span>
      <span className="wa-nav-item active wa-accent-nav"><CheckIcon className="wa-icon" size={17} strokeWidth={1.75} /> <span>The page you are on</span></span>
      <span className="k-toggle"><input type="checkbox" checked readOnly tabIndex={-1} /><span className="k-toggle-track" /></span>
      <span className="k-btn k-btn-primary k-btn-s">Save</span>
    </div>
  );
}

function BrandImage({ kind, title, url, edit, onChange }: { kind: "logo" | "favicon"; title: string; url: string | null; edit: boolean; onChange: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [v, setV] = useState(0);
  const type = file ? imageType(file) : null;
  const tooBig = !!file && file.size > 512 * 1024;
  const upload = useMutation({
    mutationFn: () => panel.uploadBrandImage(kind, file!, type!),
    onSuccess: async () => { setOutcome({ tone: "ok", title: `${title}: uploaded.` }); setFile(null); setV((n) => n + 1); await onChange(); },
    onError: (e) => setOutcome(refused(e)),
  });
  const remove = useMutation({
    mutationFn: () => panel.removeBrandImage(kind),
    onSuccess: async () => { setOutcome({ tone: "ok", title: `${title}: removed.` }); setFile(null); setV((n) => n + 1); await onChange(); },
    onError: (e) => setOutcome(refused(e)),
  });
  const preview = useMemo(() => (file && type ? URL.createObjectURL(file) : null), [file, type]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const shown = preview ?? (url ? `${url}?v=${v}` : null);
  return (
    <fieldset className="wa-fieldset">
      <legend>{title}</legend>
      <div className="wa-brand-img">
        <div className={"wa-brand-preview" + (kind === "favicon" ? " small" : "")}>
          {shown ? <img src={shown} alt={preview ? `The new ${kind}` : `The current ${kind}`} /> : <span className="k-muted">none</span>}
        </div>
        {edit ? (
          <div className="wa-brand-pick">
            <FileDrop key={v} label={url ? "Replace it" : "Upload one"} accept="image/png,image/webp,image/x-icon,image/vnd.microsoft.icon,.ico,.png,.webp" file={file}
              onChange={(f) => { setOutcome(null); setFile(f); }}
              error={file && !type ? "Choose a PNG, WebP or ICO file." : tooBig ? "That file is larger than 512 KiB." : undefined}
              hint="PNG, WebP or ICO, at most 512 KiB." />
            <div className="wa-row">
              <Button kind="primary" size="s" disabled={!file || !type || tooBig} busy={upload.isPending} onClick={() => upload.mutate()}>Upload</Button>
              {url && <Button kind="ghost" size="s" busy={remove.isPending} onClick={() => remove.mutate()}>Remove the {kind}</Button>}
            </div>
          </div>
        ) : !url && <span className="k-muted">The default Kiln {kind} is used.</span>}
      </div>
      <OutcomeBanner o={outcome} />
    </fieldset>
  );
}

// ------------------------------------------------------------------------------------------------ modules

function ModulesTab() {
  const me = useSession((s) => s.me)!;
  const signIns = useSession((s) => s.signIns);
  const qc = useQueryClient();
  // every module with its switch, switched-off ones too (core.settings.view, which this page needs anyway)
  const all = useQuery({ queryKey: ["module-switches", me.id, signIns], queryFn: panel.moduleSwitches });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const editable = can(me, "core.modules.edit");
  const list: ModuleSwitch[] = useMemo(
    () => [...(all.data?.modules ?? [])].sort((a, b) => a.title.localeCompare(b.title)),
    [all.data],
  );
  const set = useMutation({
    mutationFn: ({ m, on }: { m: ModuleSwitch; on: boolean }) => panel.setModule(m.id, on),
    onSuccess: (_, { m, on }) => {
      setOutcome({ tone: "ok", title: `${m.title} is ${on ? "on" : "off"}.` });
      void qc.invalidateQueries({ queryKey: ["module-switches"] });
      void qc.invalidateQueries({ queryKey: ["modules"] });
    },
    onError: (e, { m }) => setOutcome(isApiError(e) && e.status === 409 ? { tone: "warn", title: `${m.title}: ${sentence(e.message)}` } : refused(e)),
  });
  const q = all;
  return (
    <Card title="Modules" sub="Every page, widget and background job belongs to a module. A module switched off hides its pages and stops its routes for everyone.">
      {q.isError ? <LoadError what="The module list" error={q.error} retry={() => void q.refetch()} />
        : q.isLoading ? <Loading />
        : (
          <div className="wa-form wa-form-wide">
            {!editable && <ReadOnlyNote>Only the owner can switch modules.</ReadOnlyNote>}
            <div className="wa-module-list">
              {list.map((m) => {
                const fixed = m.canDisable === false || (m.canDisable === null && ALWAYS_ON.has(m.id));
                return (
                  <Toggle key={m.id} label={m.title} checked={m.enabled} disabled={!editable || (fixed && m.enabled) || set.isPending}
                    hint={fixed ? "Always on: the panel needs it." : m.description ? <>{sentence(m.description)} <span className="k-mono wa-chip-code">{m.id}</span></> : <span className="k-mono">{m.id}</span>}
                    onChange={(on) => { setOutcome(null); set.mutate({ m, on }); }} />
                );
              })}
            </div>
            <OutcomeBanner o={outcome} />
          </div>
        )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ map art

function MapArtCard() {
  const q = useMapArt();
  // 0.3.5: with the asset API on, the Map page draws its hosted map art at this server's game build where it has some
  const hosted = useStore(gameArt, (s) => usableBase(s.cfg));
  return (
    <Card title="Map art" sub="The terrain tiles behind the Map page.">
      {q.isError ? <LoadError what="The map art's status" error={q.error} retry={() => void q.refetch()} />
        : !q.data ? <Loading />
        : q.data.present ? (
          <div className="wa-form wa-form-wide">
            <div className="wa-row"><Pill tone="ok">present</Pill><span>The map shows the game's terrain.</span></div>
            <p className="wa-note">From <span className="k-mono">{q.data.folder}</span> on the server.</p>
          </div>
        ) : (
          <div className="wa-form wa-form-wide">
            <div className="wa-row"><Pill tone="idle">not on the server</Pill><span>{hosted
              ? <>The Map page loads the map art for this server's game build from <span className="k-mono">{new URL(hosted).host}</span> when it has it, else it shows the live overlays (players, zones) on a plain background.</>
              : "The map shows the live overlays (players, zones) on a plain background."}</span></div>
            <p className="wa-p">The terrain art is the game's own, so the panel never ships it.</p>
            <MapArtFix status={q.data} />
          </div>
        )}
    </Card>
  );
}

function MapArtTab({ edit }: { edit: boolean }) {
  return (
    <div className="wa-tabpanel">
      <MapArtCard />
      <GameArtCard edit={edit} />
    </div>
  );
}

/** The default base of the asset API (settings.json gameArt.cdnBase); another one is set in the file. */
const ASSET_API = "https://assets.kiln.nexus/v1/";

/** Item and creature pictures (0.2.1): settings.json gameArt.cdn, saved with the rest of settings.json. */
export function GameArtCard({ edit }: { edit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["core-settings"], queryFn: panel.settings });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const s = q.data?.settings;
  const art = s?.gameArt;
  const save = useMutation({
    mutationFn: (cdn: boolean) => panel.saveSettings({ ...s!, gameArt: { ...art!, cdn } }, q.data!.revision),
    onSuccess: (_, cdn) => {
      setOutcome({ tone: "ok", title: cdn ? "Saved. Pictures load from the CDN after the page is opened again." : "Saved. The admin pages show plain tiles after the page is opened again." });
      void qc.invalidateQueries({ queryKey: ["core-settings"] });
      // off: the pages stop asking the API now. On: this page's policy has no API in it until the page is opened
      // again, so asking now would only be refused (CSP violations, and the pickers giving up on the icons)
      if (!cdn) clearGameArt();
    },
    // the switch saves at once, so there is no Save to press again after the proof
    onError: (e) => setOutcome(isApiError(e) && e.code === "reauth_required" ? { tone: "warn", title: "Confirm it is you in the dialog, then use the switch again. Nothing was saved." } : refused(e)),
  });
  const host = (() => {
    try {
      return new URL(art?.cdnBase ?? ASSET_API).host;
    } catch {
      return art?.cdnBase ?? "";
    }
  })();
  return (
    <Card title="Item and creature pictures" sub="The game's item icons, creature pictures and names on the admin pages, and the Map's art and Find & filter data where this server has none.">
      {q.isError ? <LoadError what="The panel's settings" error={q.error} retry={() => void q.refetch()} />
        : !s ? <Loading />
        : !art ? <p className="wa-p">This panel's settings have no picture setting yet: restart the server once after the update.</p>
        : (
          <div className="wa-form wa-form-wide">
            <Toggle label={art.cdnBase === ASSET_API ? "Load item and creature pictures from frostdev's CDN" : "Load item and creature pictures from the configured server"} checked={art.cdn} disabled={!edit || save.isPending}
              onChange={(v) => { setOutcome(null); save.mutate(v); }}
              hint={<>Admins' browsers fetch pictures and names from <span className="k-mono">{host}</span>. That server sees the browser's IP address. Requests for names, creature availability and the Map's art and Find & filter data also send the panel's origin. Turn this off to use plain tiles without fetching game art.</>} />
            <OutcomeBanner o={outcome} />
          </div>
        )}
    </Card>
  );
}
