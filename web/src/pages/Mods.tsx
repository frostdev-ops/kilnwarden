// Mods (DESIGN §5, §7): every mod folder with its on/off switch for the next start (and, 0.1.5, Remove), what is loaded
// now, what waits for the next start (staged installs, updates and removals, rollbacks, the verdict on the last one), and
// adding mods: drop zips anywhere on the page or choose them with "Add mods" (0.1.5), or check one from an allowed URL
// with an optional SHA-256 and minisign signature. Each package is checked by the server first: what it is (a Kiln mod,
// another engine's, client-only) and where it goes, before anything is staged. Nothing is replaced while the server
// runs: a checked package is staged through Kiln.Admin and applied at the next start, keeping the old version for a
// rollback; the restart is offered right there. Installing is an owner account's (or a role's the owner gave
// updates.install) and asks for a recent proof; switches and sources stay the owner's.
// 0.2.1: the folders and what is loaded are one list of mods (a row each: its switch, its state now, its actions),
// files are dropped or chosen in a zone, lists are chips, a folder or a mod id is picked from what the server has, the
// browser's confirm box is the panel's own dialog, and /mods#add goes to "Add mods".
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Package, PackagePlus } from "lucide-react";
import { Fragment, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSession } from "../app/context";
import { ops } from "../app/ops";
import { isApiError } from "../api/http";
import { isPartError, size, type Detected, type ModFolder, type ModInfo, type PackagePlan, type TrustedKey, type UpdateSources, type UpdateUnit } from "../api/ops";
import { busy, dropped, outcome, precheck, statusText, type DropItem } from "../state/modQueue";
import { sentence } from "../ui/format";
import { Combo, FileDrop, TokenList, unfinishedToken } from "../ui/pick";
import {
  Banner, Button, Card, Check, ConfirmDialog, Copyable, Empty, LoadError, Loading, Modal, Page, Pill, ReadOnlyNote, Tabs, TextField, Toggle, explain, when, type Tone,
} from "../ui/kit";
import { canShowRemove, FOLDER_NAME, isModWaiting, MINISIGN_KEY, modFolderPath, modRows, originProblem, stagedReplaces, stateTone, urlProblem, type ModRow } from "./modsModel";
import { RestartControls } from "./OverviewCards";

const KEY = ["updates"];

/** A failed check or staging in plain words (also the setup wizard's "Add mods to your server"). */
export function problem(e: unknown): string {
  if (isApiError(e) && e.code === "reauth_required") return "Confirm your identity in the dialog, then try again. Nothing was changed.";
  if (isApiError(e) && e.code === "signature_required") return "Not staged: this server stages only packages a trusted key signed (Sources below). Get the package's .minisig from its publisher and check it again with the signature.";
  if (isApiError(e) && e.code === "bad_signature") return `Refused: ${sentence(e.message)} The package may have been altered, or the signature is for another file.`;
  if (isApiError(e) && e.code === "owner_only") return "Only an owner account, or a role the owner gave updates.install, may install, update or remove mods. Switches and sources are an owner account's.";
  if (isApiError(e) && e.code === "kiln_too_old") return `${sentence(e.message)}`;
  return explain(e);
}

/** A question the page asks before something that is not undone with one click. */
interface Ask { title: string; body: ReactNode; confirm: string; run: () => void }

export function ModsPage() {
  const me = useSession((s) => s.me)!;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: ops.updates, refetchInterval: 20_000 });
  const [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const act = useMutation({
    mutationFn: ({ f }: { f: () => Promise<unknown>; done: string }) => f(),
    onSuccess: (_, v) => setMsg({ tone: "ok", text: v.done }),
    onError: (e) => setMsg({ tone: "err", text: problem(e) }),
    onSettled: refresh,
  });
  const owner = me.owner;
  const data = q.data;
  const installer = !!data?.install;
  const mods: ModInfo[] = !data || isPartError(data.mods) ? [] : Array.isArray(data.mods) ? data.mods : data.mods.mods ?? [];
  const units: UpdateUnit[] = !data || isPartError(data.updates) ? [] : data.updates.units ?? [];
  const waiting = units.filter((u) => u.staged || u.rollback || u.open || (u.probation && u.probation.state !== "ok"));
  const shown = units.filter((u) => u.staged || u.rollback || u.open || u.probation || u.previous);
  return (
    <Page title="Mods" wide sub="Add mods, switch them on or off, update, remove and roll them back. Changes apply at the next start; the old version is kept for a rollback.">
      {q.isError && <LoadError what="The mod list" error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading && <Loading />}
      <div aria-live="polite">{msg && <Banner tone={msg.tone} title={msg.text} actions={<Button size="s" kind="ghost" onClick={() => setMsg(null)}>Close</Button>} />}</div>
      {waiting.length > 0 && (
        <Banner tone="warn" title={`${waiting.length} ${waiting.length > 1 ? "changes wait" : "change waits"} for the next start`}
          actions={data?.restart?.supported === "supported" ? <RestartControls supported compact via={data?.restart?.via} /> : undefined}>
          {data?.restart?.supported === "supported" ? `Restart the server to apply ${waiting.length > 1 ? "them" : "it"}: the world is saved first, and players see a countdown.` : `Stop and start the server to apply ${waiting.length > 1 ? "them" : "it"} (nothing known brings this server back after a stop).`}
        </Banner>
      )}
      {data && !installer && !owner && <ReadOnlyNote>You can look, not change: only an owner account, or a role the owner gave updates.install, adds or removes mods.</ReadOnlyNote>}
      {installer && data && <AddMods maxBytes={data.limits.maxUploadBytes} onChanged={() => void refresh()} />}
      {(data?.plans ?? []).map((p) => <PlanCard key={p.id} plan={p} owner={owner} installer={installer} onDone={(t) => { setMsg(t); void refresh(); }} />)}
      {data && (
        <Installed folders={data.folders} mods={mods} modsError={isPartError(data.mods) ? sentence(data.mods.error.message) : null} owner={owner} installer={installer}
          canRemove={!!data.canRemove} units={units} busy={act.isPending} onDone={(m) => { setMsg(m); void refresh(); }}
          onLifecycle={(verb, value, done) => act.mutate({ f: () => ops.modLifecycle(verb, value), done })} onAsk={setAsk} />
      )}
      {data && (
        <Card title="Next start" sub="Staged updates, requested rollbacks and the result of the last change, per mod and for Kiln.">
          {isPartError(data.updates) ? <Banner tone="err" title="The update list did not load">{sentence(data.updates.error.message)}</Banner>
            : !shown.length ? <Empty title="Nothing waits for the next start">{installer ? "Add a mod above, or check a package below to stage an update." : "Staged installs, updates and removals show here."}</Empty>
            : (
              <div className="wa-table-wrap">
                <table className="wa-table">
                  <thead><tr><th>Unit</th><th>Installed</th><th>At the next start</th><th>Last change</th><th><span className="k-sr-only">Actions</span></th></tr></thead>
                  <tbody>{shown.map((u) => (
                    <tr key={u.unit}>
                      <td data-label="Unit" className="k-mono">{u.unit}</td>
                      <td data-label="Installed">{u.current?.version ?? <span className="k-muted">not installed</span>}</td>
                      <td data-label="At the next start">
                        {u.staged && (u.staged.removal
                          ? <div><Pill tone="warn">remove{u.staged.from ? ` ${u.staged.from}` : ""}</Pill> <span className="k-muted">by {u.staged.by}, {when(u.staged.staged)}</span></div>
                          : <div><Pill tone="info">{u.current || u.staged.from || stagedReplaces(u).length > 0 ? "update" : "install"} {u.staged.version}</Pill> <span className="k-muted">by {u.staged.by}, {when(u.staged.staged)}</span></div>)}
                        {stagedReplaces(u).length > 0 && (
                          <div className="k-muted wa-break">Replaces <span className="k-mono">{stagedReplaces(u).join(", ")}</span> (kept for rollback)</div>
                        )}
                        {u.rollback && <div><Pill tone="warn">rollback{u.previous ? ` to ${u.previous.version || "not installed"}` : ""}</Pill> <span className="k-muted">by {u.rollback.by}</span></div>}
                        {u.open && <div><Pill tone="warn">a change is still open</Pill></div>}
                        {!u.staged && !u.rollback && !u.open && <span className="k-muted">nothing</span>}
                      </td>
                      <td data-label="Last change">
                        {u.probation && <Pill tone={u.probation.state === "failed" ? "err" : "idle"} title={u.probation.error ?? undefined}>{u.probation.state} {u.probation.version}</Pill>}
                        {u.probation?.error && <div className="k-muted wa-break">{u.probation.error}</div>}
                        {u.previous && <div className="k-muted">kept {u.previous.version || "(none)"} ({u.previous.reason})</div>}
                      </td>
                      <td className="wa-actions">{(installer && (u.unit !== "kiln" || owner)) && <>
                        {(u.staged || u.rollback) && <Button size="s" kind="ghost" aria-label={`Cancel ${u.unit}`} onClick={() => act.mutate({ f: () => ops.cancelUnit(u.unit), done: `${u.unit}: canceled.` })}>Cancel</Button>}
                        {u.previous && !u.staged && !u.rollback && (
                          <Button size="s" kind="danger" aria-label={`Roll ${u.unit} back`} onClick={() => setAsk({
                            title: `Roll ${u.unit} back?`, confirm: "Roll back at the next start",
                            body: <p className="wa-p">At the next start of the server, {u.unit} goes back to {u.previous!.version || "not installed"}. Until then, Cancel takes the request back.</p>,
                            run: () => act.mutate({ f: () => ops.rollbackUnit(u.unit), done: `${u.unit}: rollback requested for the next start.` }),
                          })}>Roll back</Button>
                        )}
                      </>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
        </Card>
      )}
      {installer && data && <Install limits={data.limits} origins={data.allowedOrigins} folders={data.folders ?? []} onPlan={refresh} />}
      {owner && <Sources />}
      {ask && <ConfirmDialog title={ask.title} confirm={ask.confirm} cancel="Keep it" onClose={() => setAsk(null)} onConfirm={() => { const run = ask.run; setAsk(null); run(); }}>{ask.body}</ConfirmDialog>}
    </Page>
  );
}

/** The mods on this server, a row each: the folders of kiln/mods with their switch for the next start, how each is
 * loaded in this session, and what can be done with it now. A mod that is loaded without a folder there has its row too. */
function Installed({ folders, mods, modsError, owner, installer, canRemove, units, busy, onDone, onLifecycle, onAsk }: {
  folders: ModFolder[] | undefined; mods: ModInfo[]; modsError: string | null; owner: boolean; installer: boolean; canRemove: boolean; units: UpdateUnit[]; busy: boolean;
  onDone: (m: { tone: Tone; text: string }) => void; onLifecycle: (verb: "load" | "unload" | "reload", value: string, done: string) => void; onAsk: (a: Ask) => void;
}) {
  const [now, setNow] = useState(false);
  const [removing, setRemoving] = useState<ModFolder | null>(null);
  const remove = useMutation({
    mutationFn: (f: ModFolder) => ops.removeMod(f.folder, f.id),
    onSuccess: (_, f) => {
      setRemoving(null);
      onDone({ tone: "ok", text: `${f.name ?? f.id ?? f.folder} is removed at the next start of the server. Until then, Cancel under Next start keeps it; afterwards, one rollback brings it back.` });
    },
  });
  const waiting = (f: ModFolder) => isModWaiting(f, units);
  const flip = useMutation({
    mutationFn: ({ f, on }: { f: ModFolder; on: boolean }) => ops.switchMod(f.folder, on, now),
    onSuccess: (r, { f, on }) => {
      const label = f.name ?? f.id ?? f.folder;
      const base = !r.changed ? `${label} was already ${on ? "on" : "off"}.` : on ? `${label} is on: it loads at the next start.` : `${label} is off: it is skipped at the next start.`;
      const live = r.now === null ? "" : r.now.ok ? (on ? " Loaded now too." : " Unloaded now too.") : ` It could not be ${on ? "loaded" : "unloaded"} now (the server answered ${r.now.status ?? "no"}); it changes at the next start.`;
      onDone({ tone: r.now && !r.now.ok ? "warn" : "ok", text: base + live });
    },
    onError: (e) => onDone({ tone: "err", text: problem(e) }),
  });
  const rows = modRows(folders, mods);
  const notLoaded = rows.filter((r) => r.folder && !r.folder.locked && !r.loaded && !(r.folder.package && r.folder.disabled)).map((r) => r.folder!);
  return (
    <Card title="Installed" sub="Off: skipped at the next start (a .disabled file in its folder; a .kiln file moves to kiln/disabled/kiln). Remove: the mod goes at the next start, kept for one rollback. Reload and unload last until the server stops.">
      {modsError && <Banner tone="err" title="The loaded mods did not load">{modsError}</Banner>}
      {!rows.length ? (
        <Empty title="No mods yet" icon={<Package size={19} strokeWidth={1.75} />}>Mods go in kiln/mods on the server, one folder or .kiln file each; Kiln loads them at start. {installer ? "Add one above." : ""}</Empty>
      ) : (
        <div className="wa-form wa-form-wide">
          {owner && !!folders?.length && <Toggle label="Also load or unload it now, in this session" checked={now} onChange={setNow} hint="Otherwise a switch only counts at the next start." />}
          <ul className="wa-mods" aria-label="Mods on this server">
            {rows.map((r) => <ModLine key={r.key} r={r} owner={owner} installer={installer} canRemove={canRemove} knowLoaded={!modsError} flipping={flip.isPending} busy={busy}
              waiting={r.folder ? waiting(r.folder) : false} onFlip={(f, on) => flip.mutate({ f, on })} onRemove={(f) => { remove.reset(); setRemoving(f); }} onLifecycle={onLifecycle} onAsk={onAsk} />)}
          </ul>
          {installer && !canRemove && !!folders?.length && <p className="k-hint wa-p">Removing a mod from here needs Kiln 0.2.0-dev.31.31 or later on this server; until then, switch it off.</p>}
        </div>
      )}
      {owner && <LoadFolder folders={notLoaded} onLoad={(folder) => onLifecycle("load", folder, `${folder}: loaded.`)} />}
      {removing && (
        <Modal title={`Remove ${removing.name ?? removing.id ?? removing.folder}?`} onClose={() => setRemoving(null)} footer={
          <>
            <Button kind="ghost" onClick={() => setRemoving(null)}>Keep it</Button>
            <Button kind="danger" busy={remove.isPending} onClick={() => remove.mutate(removing)}>Remove at the next start</Button>
          </>
        }>
          <div className="wa-form">
            <p className="wa-p">
              <span className="k-mono wa-break">{modFolderPath(removing)}</span> is removed at the next start of the server, before any mod loads; nothing is deleted while it runs.
              Until the restart, Cancel under Next start keeps it. After it, one rollback brings it back as it was.
            </p>
            <p className="k-hint wa-p">Its settings and data (kiln/config, kiln/data) stay. Players who join need nothing new.</p>
            <div aria-live="polite">{remove.isError && <Banner tone="err" title={problem(remove.error)} />}</div>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function ModLine({ r, owner, installer, canRemove, knowLoaded, flipping, busy, waiting, onFlip, onRemove, onLifecycle, onAsk }: {
  r: ModRow; owner: boolean; installer: boolean; canRemove: boolean; knowLoaded: boolean; flipping: boolean; busy: boolean; waiting: boolean;
  onFlip: (f: ModFolder, on: boolean) => void; onRemove: (f: ModFolder) => void; onLifecycle: (verb: "load" | "unload" | "reload", value: string, done: string) => void; onAsk: (a: Ask) => void;
}) {
  const f = r.folder;
  const m = r.loaded;
  return (
    <li className={"wa-mod" + (f?.disabled ? " off" : "")}>
      <span className="wa-mod-icon" aria-hidden><Package size={18} strokeWidth={1.75} /></span>
      <div className="wa-mod-name">
        <div><strong className="wa-break">{r.name}</strong> {r.version && <span className="k-muted">{r.version}</span>}</div>
        <div className="k-muted k-mono wa-break">{f ? modFolderPath(f) : typeof m?.folder === "string" && m.folder ? `kiln/mods/${m.folder}` : r.id}</div>
      </div>
      <div className="wa-mod-state">
        {/* a folder that is always on (the panel's own, Kiln.Admin's) is running whatever the list of loaded mods says */}
        {m ? (m.state ? <Pill tone={stateTone(m.state)}>{String(m.state).toLowerCase()}</Pill> : <Pill tone="ok">loaded</Pill>) : knowLoaded && !f?.locked ? <Pill tone="idle">not loaded</Pill> : null}
      </div>
      <div className="wa-mod-switch">
        {!f ? null : f.locked ? (
          <span className="wa-row"><Pill tone="ok">on</Pill><span className="k-muted">Always on: {f.locked}.</span></span>
        ) : owner ? (
          <Toggle label={f.disabled ? "Off" : "On"} checked={!f.disabled} disabled={flipping} ariaLabel={`${f.name ?? f.id ?? f.folder} at the next start`} onChange={(on) => onFlip(f, on)} />
        ) : <Pill tone={f.disabled ? "idle" : "ok"}>{f.disabled ? "off" : "on"}</Pill>}
      </div>
      <div className="wa-mod-actions">
        {owner && m && <>
          <Button size="s" kind="ghost" disabled={busy} aria-label={`Reload ${m.id}`} onClick={() => onLifecycle("reload", m.id, `${m.id}: reloaded.`)}>Reload</Button>
          <Button size="s" kind="ghost" disabled={busy} aria-label={`Unload ${m.id}`} onClick={() => onAsk({
            title: `Unload ${r.name}?`, confirm: "Unload",
            body: <p className="wa-p">{m.id} is unloaded until the server stops; at the next start it loads again, unless it is switched off.</p>,
            run: () => onLifecycle("unload", m.id, `${m.id}: unloaded until the server stops.`),
          })}>Unload</Button>
        </>}
        {owner && f && !f.locked && !m && knowLoaded && !(f.package && f.disabled) && <Button size="s" kind="ghost" disabled={busy} aria-label={`Load ${f.folder} now`} onClick={() => onLifecycle("load", f.folder, `${f.folder}: loaded.`)}>Load now</Button>}
        {canShowRemove(f, installer, canRemove) && (
          <Button size="s" kind="ghost" aria-label={`Remove ${f!.name ?? f!.id ?? f!.folder}`} disabled={waiting}
            title={waiting ? "A change of this mod waits for the next start: cancel it first (Next start)" : undefined} onClick={() => onRemove(f!)}>Remove</Button>
        )}
      </div>
    </li>
  );
}

/** A folder of kiln/mods loaded now, by name: the ones the list has that are not loaded, or another typed as it is. */
function LoadFolder({ folders, onLoad }: { folders: ModFolder[]; onLoad: (folder: string) => void }) {
  const [folder, setFolder] = useState("");
  const ok = FOLDER_NAME.test(folder);
  return (
    <form className="wa-row wa-end wa-gap wa-load-folder" onSubmit={(e) => { e.preventDefault(); if (ok) { onLoad(folder); setFolder(""); } }}>
      <div className="wa-grow">
        <Combo label="Load a mod folder now (kiln/mods/…)" value={folder} onChange={setFolder} clearable placeholder={folders.length ? "Choose a folder" : "A folder's name"}
          options={folders.map((f) => ({ value: f.folder, label: f.name ?? f.id ?? f.folder, sub: `kiln/mods/${f.folder}`, icon: <Package size={16} aria-hidden /> }))}
          emptyText="No folder in the list is waiting to be loaded."
          allowCustom={{ hint: "another folder of kiln/mods, as typed", validate: (t) => (FOLDER_NAME.test(t) ? null : "A folder's name: letters, digits, dots, dashes and underscores.") }} />
      </div>
      <Button type="submit" disabled={!ok}>Load</Button>
    </form>
  );
}

/** What a refused package is, in rows (what, where it would go). */
function DetectedRows({ d }: { d: Detected }) {
  return (
    <dl className="wa-kv">
      <dt>What it is</dt><dd>{sentence(d.what)}</dd>
      {d.target && <><dt>Goes to</dt><dd className="k-mono wa-break">{d.target}</dd></>}
      {d.side && <><dt>Runs on</dt><dd>{d.side === "both" ? "the server and every player's game" : d.side === "client" ? "each player's game only" : "the server"}</dd></>}
    </dl>
  );
}

/** "Add mods" (0.1.5): drop zips anywhere on the page, or choose them. One at a time, each is read and hashed in slices,
 * uploaded in chunks with progress, then checked by the server; a checked one shows below as a plan to stage. */
function AddMods({ maxBytes, onChanged }: { maxBytes: number; onChanged: () => void }) {
  const [items, setItems] = useState<DropItem[]>([]);
  const [over, setOver] = useState(false);
  const files = useRef(new Map<string, File>());
  const running = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const seq = useRef(0);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const zone = useRef<HTMLDivElement>(null);
  // /mods#add (Jump to's and the overview's "Add a mod"): the drop zone comes into view with the focus on it, and the
  // address is put back as it was
  const loc = useLocation();
  const go = useNavigate();
  useEffect(() => {
    if (loc.hash !== "#add") return;
    zone.current?.scrollIntoView({ block: "center" });
    zone.current?.focus({ preventScroll: true });
    go({ pathname: loc.pathname, search: loc.search, hash: "" }, { replace: true });
  }, [loc.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (key: string, p: Partial<DropItem>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const add = (list: { file: File | null; name: string; size: number; folder: boolean }[]) => {
    const next: DropItem[] = [];
    for (const f of list) {
      const key = `d${++seq.current}`;
      const why = precheck(f.name, f.size, maxBytes, f.folder);
      if (f.file && !why) files.current.set(key, f.file);
      next.push({ key, name: f.name, size: f.size, state: why ? "refused" : "waiting", progress: 0, message: why ?? undefined });
    }
    setItems((xs) => [...xs, ...next]);
  };
  const addRef = useRef(add);
  addRef.current = add;

  // one at a time: the next waiting file when nothing runs
  useEffect(() => {
    if (running.current) return;
    const next = items.find((x) => x.state === "waiting");
    const file = next && files.current.get(next.key);
    if (!next || !file) return;
    running.current = next.key;
    const ctl = new AbortController();
    abort.current = ctl;
    patch(next.key, { state: "hashing", progress: 0, message: undefined, detected: null });
    void ops.upload({ name: file.name, blob: file }, {
      signal: ctl.signal,
      onHash: (f) => patch(next.key, { state: "hashing", progress: f }),
      onProgress: (f) => patch(next.key, f >= 1 ? { state: "checking", progress: 1 } : { state: "uploading", progress: f }),
    }).then((plan) => {
      files.current.delete(next.key);
      patch(next.key, { state: "checked", plan, progress: 1 });
      onChanged();
    }).catch((e) => {
      const o = outcome(e);
      if (o.state !== "proof" && o.state !== "failed") files.current.delete(next.key);
      patch(next.key, o);
    }).finally(() => {
      running.current = null;
      abort.current = null;
      setItems((xs) => [...xs]);  // look for the next one
    });
  }, [items]);

  // a file dropped anywhere on the page is added (and never opened by the browser instead)
  useEffect(() => {
    // a file dropped on one of the page's own file zones (a zip to check, a signature) is that zone's, not a mod to add
    const elsewhere = (e: globalThis.DragEvent) => e.target instanceof Element && !!e.target.closest(".kw-drop");
    const onOver = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || elsewhere(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const onLeave = (e: globalThis.DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const onDrop = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || elsewhere(e)) { setOver(false); return; }
      e.preventDefault();
      setOver(false);
      addRef.current(dropped(e.dataTransfer));
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const remove = (key: string) => {
    if (running.current === key) abort.current?.abort();
    files.current.delete(key);
    setItems((xs) => xs.filter((x) => x.key !== key));
  };
  const onZoneDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    add(dropped(e.dataTransfer));
  };
  return (
    <Card title="Add mods" sub="Drop a mod's .kiln or zip anywhere on this page, or choose files. Each is checked first: you see what it is and where it goes before anything is staged.">
      <div ref={zone} className={`wa-drop${over ? " wa-drop-over" : ""}`} role="button" tabIndex={0} aria-label="Add mods: drop .kiln files or zips here, or press to choose them" aria-describedby={`${inputId}-hint`}
        onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) input.current?.click(); }}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onZoneDrop}>
        <PackagePlus className="wa-drop-icon" size={26} strokeWidth={1.6} aria-hidden />
        <strong>{over ? "Drop to add" : "Drop mods here"}</strong>
        <span className="k-muted">or</span>
        <Button kind="primary" onClick={() => input.current?.click()}>Add mods…</Button>
        <input ref={input} id={inputId} type="file" multiple accept=".kiln,.zip,.dll,application/zip" className="k-sr-only" tabIndex={-1}
          onChange={(e) => { add([...(e.target.files ?? [])].map((f) => ({ file: f, name: f.name, size: f.size, folder: false }))); e.target.value = ""; }} />
      </div>
      <p className="k-hint wa-p" id={`${inputId}-hint`}>
        A mod's .kiln file, or its zip (a release zip with a .kiln, or a mod folder with kiln.mod.json), up to {size(maxBytes)} each, staged for the next start. Mods run as code in the server: add only mods from publishers you trust.
        On a rented host, the panel installs them as your own action as the server's owner, and your host's terms still apply.
      </p>
      {items.length > 0 && (
        <ul className="wa-drop-list" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className="wa-drop-item">
              <div className="wa-row wa-gap">
                <span className="wa-break"><strong>{i.name}</strong> <span className="k-muted">{size(i.size)}</span></span>
                <Pill tone={i.state === "checked" ? "ok" : i.state === "refused" || i.state === "failed" ? "err" : i.state === "proof" ? "warn" : "info"}>{statusText(i)}</Pill>
                <span className="wa-actions">
                  {(i.state === "proof" || i.state === "failed") && files.current.has(i.key) &&
                    <Button size="s" onClick={() => patch(i.key, { state: "waiting", progress: 0, message: undefined })}>Retry</Button>}
                  <Button size="s" kind="ghost" onClick={() => remove(i.key)}>{busy(i.state) ? "Cancel" : "Dismiss"}</Button>
                </span>
              </div>
              {(i.state === "hashing" || i.state === "uploading") && <progress max={1} value={i.progress} aria-label={`${i.name}: ${statusText(i)}`} />}
              {i.state === "refused" && (
                <Banner tone="warn" title={sentence(i.message ?? "Not added.")}>{i.detected && <DetectedRows d={i.detected} />}</Banner>
              )}
              {(i.state === "failed" || i.state === "proof") && i.message && <Banner tone={i.state === "proof" ? "info" : "err"} title={sentence(i.message)} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A .minisig file's text (or null), at most 4 KiB. */
async function readSignature(f: File | null): Promise<string | undefined> {
  if (!f) return undefined;
  if (f.size > 4096) throw new Error("That signature file is larger than 4 KiB: choose the package's .minisig file.");
  return f.text();
}

function Install({ limits, origins, folders, onPlan }: { limits: { maxUploadBytes: number }; origins: string[]; folders: ModFolder[]; onPlan: () => void }) {
  const [tab, setTab] = useState<"upload" | "url">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [sig, setSig] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [sigUrl, setSigUrl] = useState("");
  const [sha, setSha] = useState("");
  const [expectId, setExpectId] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const go = useMutation({
    mutationFn: async () => {
      const signature = await readSignature(sig);
      if (tab === "url") return ops.fetchUrl(url.trim(), sha.trim().toLowerCase(), expectId.trim(), { signature, signatureUrl: signature ? undefined : sigUrl.trim() || undefined });
      return ops.upload({ name: file!.name, blob: file! }, { sha256: sha.trim().toLowerCase() || undefined, expectId: expectId.trim(), signature, onProgress: setProgress });
    },
    onSettled: () => { setProgress(null); onPlan(); },
  });
  const shaOk = /^[0-9a-f]{64}$/i.test(sha.trim());
  const tooBig = !!file && file.size > limits.maxUploadBytes;
  const ids = folders.filter((f) => f.id).map((f) => ({ value: f.id!, label: f.name ?? f.id!, sub: f.id!, icon: <Package size={16} aria-hidden /> }));
  return (
    <Card title="From a link, or with a checksum or signature" sub="A mod's .kiln file or zip (kiln.mod.json at its top or in one folder) or a Kiln runtime bundle, with the publisher's SHA-256 or minisign signature, or from an allowed URL. It is checked first; nothing is staged yet.">
      <Tabs label="Source" value={tab} onChange={setTab} tabs={[{ id: "upload", label: "Upload a zip" }, { id: "url", label: "From a URL" }]} />
      <form className="wa-form wa-form-wide" noValidate onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
        <div className="wa-form-grid wa-install-grid">
          {tab === "upload" ? (
            <FileDrop label={`Zip or .kiln file (at most ${size(limits.maxUploadBytes)})`} accept=".zip,.kiln,application/zip" file={file} onChange={setFile}
              error={tooBig ? `That file is larger than ${size(limits.maxUploadBytes)}.` : undefined} />
          ) : (
            <TextField label="URL (https)" value={url} onChange={setUrl} mono inputMode="url" placeholder="https://…" error={urlProblem(url, origins) ?? undefined}
              hint={origins.length ? `Allowed: ${origins.join(", ")}.` : "No source is allowed yet: add one under Sources."} />
          )}
          <FileDrop label="Signature (.minisig, optional)" accept=".minisig,text/plain" file={sig} onChange={setSig}
            hint="The publisher's minisign signature of this package. Checked against your trusted keys (Sources); a signature that does not match is refused." />
          <TextField label={tab === "url" ? "SHA-256 (required)" : "SHA-256 from the publisher (recommended)"} value={sha} onChange={setSha} mono maxLength={64} placeholder="64 hex digits"
            error={sha && !shaOk ? "64 hex digits." : undefined} />
          {tab === "url" && !sig && <TextField label="Signature URL (optional)" value={sigUrl} onChange={setSigUrl} mono inputMode="url" placeholder="https://…"
            error={urlProblem(sigUrl, origins) ?? undefined} hint="Where the .minisig file is, on an allowed source." />}
          <Combo label="Expected mod id (optional)" value={expectId} onChange={setExpectId} options={ids} clearable placeholder={ids.length ? "A mod on this server, or another id" : "A mod id"}
            hint="The check fails if the package is another mod." emptyText="No mod on this server has that id."
            allowCustom={{ hint: "another mod's id, as typed", validate: (t) => (/\s/.test(t) ? "A mod id has no spaces." : null) }} />
        </div>
        <div className="wa-row">
          <Button kind="primary" type="submit" busy={go.isPending} disabled={tab === "upload" ? !file || tooBig || (!!sha && !shaOk) : !url || !shaOk}>Check package</Button>
        </div>
        {progress !== null && <progress max={1} value={progress} aria-label="Upload progress" />}
        <div aria-live="polite">
          {go.isError && <Banner tone="err" title={problem(go.error)} />}
          {go.isSuccess && <Banner tone="ok" title="Checked. Review it below, then stage it." />}
        </div>
      </form>
    </Card>
  );
}

function SignatureLine({ plan }: { plan: PackagePlan }) {
  const s = plan.signature;
  if (!s) return null;
  switch (s.state) {
    case "verified": return <div className="wa-signature"><Pill tone="ok">signed</Pill><span>by your trusted key <strong>{s.key}</strong>{s.trustedComment && <span className="k-muted"> · {s.trustedComment}</span>}</span></div>;
    case "unsigned": return <div className="wa-signature"><Pill tone="warn">not signed</Pill><span className="k-muted">Compare the SHA-256 with the publisher's before you stage it.</span></div>;
    case "unknown_key": return <div className="wa-signature"><Pill tone="warn">signed by an unknown key</Pill><span className="k-muted">Key id <span className="k-mono">{s.keyId}</span> is not one of your trusted keys (Sources).</span></div>;
    case "invalid": return <div className="wa-signature"><Pill tone="err">bad signature</Pill><span>The signature does not match this package.</span></div>;
  }
}

function PlanCard({ plan, owner, installer, onDone }: { plan: PackagePlan; owner: boolean; installer: boolean; onDone: (m: { tone: Tone; text: string }) => void }) {
  const [label, setLabel] = useState("");
  const [checked, setChecked] = useState(false);
  const sources = useQuery({ queryKey: [...KEY, "sources"], queryFn: ops.sources, enabled: owner });
  const needsSig = plan.source.type !== "official" && !!sources.data?.settings.requireSignature && plan.signature?.state !== "verified";
  const mayStage = installer && (plan.kind !== "kiln" || owner);
  const stage = useMutation({
    mutationFn: () => ops.stage(plan.id, plan.sha256, label || undefined),
    onSuccess: (r) => onDone({ tone: "ok", text: `${plan.name ?? plan.modId ?? r.unit} ${plan.version}: staged. It is applied at the next start of the server; restart the server to apply it now.` }),
  });
  const remove = useMutation({ mutationFn: () => ops.removePlan(plan.id), onSuccess: () => onDone({ tone: "ok", text: "The checked package was removed." }) });
  const verb = plan.change === "kiln" || plan.kind === "kiln" ? "Kiln update" : plan.change === "update" ? "Update" : "Install";
  const title = plan.kind === "kiln" ? `Kiln ${plan.version}` : `${plan.name ?? plan.modId} ${plan.version}`;
  const warnings = plan.warnings.filter((w) => !/^(not signed|signed by key)/.test(w));
  const d = plan.detected;
  return (
    <Card title={<>{verb}: {title}</>} sub={`${plan.current ? `Installed now: ${plan.current}` : "Not on this server yet"} · ${plan.files} files, ${size(plan.bytes)} · the check expires ${when(plan.expiresAt)}`}>
      <div className="wa-form">
        {d && (
          <dl className="wa-kv">
            <dt>What it is</dt><dd>{sentence(d.what)}</dd>
            {d.target && <><dt>Goes to</dt><dd className="k-mono wa-break">{d.target}{plan.current ? ` (replacing ${plan.current}, kept for one rollback)` : ""}</dd></>}
            <dt>When</dt><dd>At the next start of the server, before any mod loads. Nothing changes while it runs.</dd>
            {d.notes.map((n) => <Fragment key={n}><dt>Players</dt><dd>{sentence(n)}</dd></Fragment>)}
          </dl>
        )}
        <SignatureLine plan={plan} />
        <div className="wa-stack">
          <span className="k-label">SHA-256</span><Copyable text={plan.sha256} name="the SHA-256" />
          <span className="k-muted wa-break">From {plan.source.type === "url" ? plan.source.url : `${plan.source.type === "official" ? "official download" : "upload"} ${plan.source.name}`}{plan.folder ? (plan.package ? ` · package ${plan.detected?.target ?? `kiln/mods/${plan.folder}`}` : ` · folder kiln/mods/${plan.folder}`) : ""}</span>
        </div>
        {warnings.map((w) => <Banner key={w} tone="warn" title={sentence(w)} />)}
        {needsSig && <Banner tone="warn" title="This server stages signed packages only">A trusted key must sign this package (Sources below). Check it again with its .minisig file.</Banner>}
        {mayStage && <>
          <TextField label="Label (optional, kept in Kiln's records)" value={label} onChange={setLabel} maxLength={120} />
          <Check label="I trust where this file comes from: it runs as code in the server (and its SHA-256 matches the publisher's, if they publish one)" checked={checked} onChange={setChecked} />
          <div className="wa-row">
            <Button kind="danger" busy={stage.isPending} disabled={!checked || needsSig} onClick={() => stage.mutate()}>{plan.change === "update" ? "Stage the update" : plan.kind === "kiln" ? "Stage the Kiln update" : "Stage the install"}</Button>
            <Button kind="ghost" busy={remove.isPending} onClick={() => remove.mutate()}>Remove</Button>
          </div>
        </>}
        <div aria-live="polite">
          {stage.isError && <Banner tone="err" title={problem(stage.error)} />}
          {remove.isError && <Banner tone="err" title={problem(remove.error)} />}
        </div>
      </div>
    </Card>
  );
}

function Sources() {
  const q = useQuery({ queryKey: [...KEY, "sources"], queryFn: ops.sources });
  const qc = useQueryClient();
  const [draft, setDraft] = useState<UpdateSources | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (s: UpdateSources) => ops.saveSources(s),
    onSuccess: () => { setDraft(null); setSaved(true); void qc.invalidateQueries({ queryKey: [...KEY] }); },
  });
  if (q.isError) return <Card title="Sources and signatures"><LoadError what="The sources" error={q.error} retry={() => void q.refetch()} /></Card>;
  if (!q.data) return null;
  const s = draft ?? q.data.settings;
  const keys = s.trustedKeys ?? [];
  const set = (patch: Partial<UpdateSources>) => { setSaved(false); setDraft({ ...s, ...patch }); };
  const setKey = (i: number, k: Partial<TrustedKey>) => set({ trustedKeys: keys.map((x, j) => (j === i ? { ...x, ...k } : x)) });
  return (
    <Card title="Sources and signatures" sub="Where packages may come from, and the publishers whose signatures you trust.">
      <form className="wa-form wa-form-wide" noValidate onSubmit={(e) => { e.preventDefault(); if (unfinishedToken(e.currentTarget)) return; save.mutate(s); }}>
        {q.data.problems.length > 0 && <Banner tone="warn" title="updates.json has problems: the panel uses the last good settings"><ul className="wa-problems">{q.data.problems.map((p) => <li key={p}>{sentence(p)}</li>)}</ul></Banner>}
        <TokenList label="Allowed origins" value={s.allowedOrigins} onChange={(allowedOrigins) => set({ allowedOrigins })} mono placeholder="https://host"
          validate={originProblem} suggestions={[{ value: "https://github.com" }, { value: "https://objects.githubusercontent.com" }, { value: "https://release-assets.githubusercontent.com" }]}
          hint="The only origins a package URL (and each redirect) may use: https://host or https://host:port." />
        <fieldset className="wa-fieldset">
          <legend>Trusted publisher keys</legend>
          <p className="wa-note">minisign public keys: the line that starts with RW in the publisher's .pub file. A package signed by one of these shows as signed.</p>
          {!keys.length && <p className="k-muted wa-p">No trusted keys yet: every package shows as not signed.</p>}
          {keys.map((k, i) => (
            <div key={i} className="wa-key-row">
              <TextField label="Name" value={k.name} onChange={(name) => setKey(i, { name })} maxLength={64} />
              <TextField label="Public key" value={k.publicKey} onChange={(publicKey) => setKey(i, { publicKey: publicKey.trim() })} mono placeholder="RW…" spellCheck={false}
                error={k.publicKey !== "" && !MINISIGN_KEY.test(k.publicKey) ? "56 characters that start with RW: the second line of the .pub file." : undefined} />
              <Button kind="ghost" aria-label={`Remove the key ${k.name || i + 1}`} onClick={() => set({ trustedKeys: keys.filter((_, j) => j !== i) })}>Remove</Button>
            </div>
          ))}
          <div className="wa-row"><Button size="s" onClick={() => set({ trustedKeys: [...keys, { name: "", publicKey: "" }] })} disabled={keys.length >= 16}>Add a key</Button></div>
        </fieldset>
        <Toggle label="Stage only signed packages" checked={!!s.requireSignature} onChange={(requireSignature) => set({ requireSignature })}
          hint="A trusted key must have signed a package before it can be staged. Off: unsigned packages can be staged after you compare their SHA-256. A signature that does not match is always refused." />
        <div className="wa-save-row">
          <Button kind="primary" type="submit" disabled={!draft} busy={save.isPending}>Save sources</Button>
          {draft && <Button kind="ghost" onClick={() => { setDraft(null); save.reset(); }}>Discard changes</Button>}
        </div>
        <div aria-live="polite">
          {save.isError && <Banner tone="err" title={isApiError(save.error) && save.error.status === 422 ? "Not saved: fix these first." : problem(save.error)}>
            {isApiError(save.error) && save.error.status === 422 && <ul className="wa-problems">{save.error.message.split("; ").map((p) => <li key={p}>{sentence(p)}</li>)}</ul>}
          </Banner>}
          {saved && <Banner tone="ok" title="Sources saved." />}
        </div>
      </form>
    </Card>
  );
}
