// Users and roles (DESIGN §3): accounts (create with a temporary password, roles, disable, reset password or
// two-factor, sessions, delete) and roles (built-in and custom: permissions per module, the command level, command
// rules, required two-factor). The server enforces who may hand out what (nobody gives more than they have); this
// page shows its refusals as they come.
// 0.2.1: roles are picked as chips, the command level as a switch of four, the commands a role may not (or may only)
// run from the server's own list, permissions from a list that can be searched; deleting is confirmed by holding the
// button, and /users#new opens "New account".
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAdminQuery, useAdminState, type CommandInfo } from "@kiln/admin-ui";
import { Search, ShieldCheck, UserPlus, Users as UsersIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ep, useSession } from "../app/context";
import { SERVER_ID } from "../api/kapSocket";
import type { Account, CommandLevelName, PermissionModule, Role, RoleInput } from "../api/types";
import { can } from "../state/session";
import { Chips, HoldToConfirm, MultiCombo, SecretField, Segmented, type ComboOption } from "../ui/pick";
import { Banner, Button, Card, Empty, LoadError, Loading, Modal, Page, Pill, ReadOnlyNote, Tabs, TextField, Toggle, explain, when } from "../ui/kit";
import { SessionTable } from "./Account";
import { ROLE_ID, commandOptions, filterModules, levelOptions, roleNotes, sameRoles } from "./usersModel";

const msg = (e: unknown) => explain(e);
/** A role's name from its id (the id when the list has not loaded). */
const roleName = (roles: Role[] | undefined, id: string) => roles?.find((r) => r.id === id)?.name ?? id;
const RANK: Record<string, number> = { viewer: 0, moderator: 1, admin: 2, owner: 3 };

export function UsersPage() {
  const me = useSession((s) => s.me)!;
  const [tab, setTab] = useState<"accounts" | "roles">("accounts");
  const loc = useLocation();
  useEffect(() => {
    if (loc.hash === "#new") setTab("accounts");
  }, [loc.hash]);
  return (
    <Page title="Users and roles" wide sub="Accounts that may sign in to the panel, and what each role may do.">
      <Tabs label="Users and roles" value={tab} onChange={setTab} tabs={[{ id: "accounts", label: "Accounts" }, { id: "roles", label: "Roles" }]} />
      {!can(me, "users.view") ? <Banner tone="warn" title="Your account may not see the accounts">Ask the server's owner for a role that may.</Banner> : tab === "accounts" ? <Accounts /> : <Roles />}
    </Page>
  );
}

function useUsersData() {
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: ep.accounts });
  const roles = useQuery({ queryKey: ["roles"], queryFn: ep.roles });
  return { accounts, roles };
}

function Accounts() {
  const me = useSession((s) => s.me)!;
  const qc = useQueryClient();
  const loc = useLocation();
  const go = useNavigate();
  const { accounts, roles } = useUsersData();
  const [creating, setCreating] = useState(false);
  const [managingId, setManagingId] = useState<string | null>(null);
  const manage = can(me, "users.manage");
  const reload = () => Promise.all([qc.invalidateQueries({ queryKey: ["accounts"] }), qc.invalidateQueries({ queryKey: ["roles"] })]);
  // /users#new (Jump to's and the overview's "New account"): the dialog opens, and the address is put back as it was
  useEffect(() => {
    if (loc.hash !== "#new") return;
    if (manage) setCreating(true);
    go({ pathname: loc.pathname, search: loc.search, hash: "" }, { replace: true });
  }, [loc.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = accounts.data ?? [];
  const managing = list.find((a) => a.id === managingId);
  return (
    <Card title="Accounts" sub={accounts.data ? `${list.length} account${list.length === 1 ? "" : "s"}` : undefined}
      actions={manage && <Button kind="primary" size="s" onClick={() => setCreating(true)}><UserPlus aria-hidden /> New account</Button>}>
      {!manage && <ReadOnlyNote>You can look, not change: your role may not manage accounts.</ReadOnlyNote>}
      {accounts.isError && <LoadError what="The accounts" error={accounts.error} retry={() => void accounts.refetch()} />}
      {accounts.isLoading && <Loading />}
      {accounts.data && !list.length && <Empty title="No accounts" icon={<UsersIcon size={19} strokeWidth={1.75} />}>Accounts that may sign in to the panel show here.</Empty>}
      {list.length > 0 && (
        <div className="wa-table-wrap">
          <table className="wa-table wa-table-compact wa-accounts">
            <thead><tr><th>Name</th><th>Roles</th><th>Two-factor</th><th>Last sign-in</th><th>Sessions</th><th><span className="k-sr-only">Actions</span></th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className={a.disabled ? "wa-dim" : undefined}>
                  <td data-label="Name">
                    <span className="wa-account-cell">
                      <span className="wa-avatar" aria-hidden>{a.name.slice(0, 1).toUpperCase()}</span>
                      <strong className="wa-break">{a.name}</strong>
                      {a.id === me.id && <Pill tone="ember">you</Pill>} {a.disabled && <Pill tone="err">disabled</Pill>} {a.mustChangePassword && <Pill tone="warn">temporary password</Pill>}
                    </span>
                  </td>
                  <td data-label="Roles">
                    <span className="wa-role-badges">{a.roles.map((r) => <span key={r} className="k-badge k-tone-idle">{roleName(roles.data, r)}</span>)}</span>
                    {!!a.mappedRoles?.length && <div className="k-muted">from Steam or Discord: {a.mappedRoles.map((r) => roleName(roles.data, r)).join(", ")}</div>}
                  </td>
                  <td data-label="Two-factor">{a.twoFactor ? <Pill tone="ok">on</Pill> : <Pill>off</Pill>}</td>
                  <td data-label="Last sign-in">{when(a.lastSignIn)}</td>
                  <td data-label="Sessions" className="wa-num-cell">{a.sessions}</td>
                  <td className="wa-actions">{a.id !== me.id ? <Button size="s" aria-label={`${manage && a.canManage ? "Manage" : "Details of"} ${a.name}`} onClick={() => setManagingId(a.id)}>{manage && a.canManage ? "Manage" : "Details"}</Button>
                    : <Link className="k-btn k-btn-s k-btn-ghost" to="/account">My account</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <CreateAccount roles={roles.data ?? []} onClose={() => setCreating(false)} onDone={reload} />}
      {managing && <ManageAccount account={managing} roles={roles.data ?? []} canManage={manage && managing.canManage} onClose={() => setManagingId(null)} onDone={reload} />}
    </Card>
  );
}

/** The roles of an account, as chips: each role once, pressed when the account has it. */
function RolePicker({ roles, value, onChange }: { roles: Role[]; value: string[]; onChange: (v: string[]) => void }) {
  return <Chips label="Roles" value={value} onChange={onChange} hint={roles.length ? undefined : "The roles did not load."}
    options={roles.map((r) => ({ value: r.id, label: r.name, hint: roleNotes(r) || undefined }))} />;
}

function CreateAccount({ roles, onClose, onDone }: { roles: Role[]; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [picked, setPicked] = useState<string[]>(["viewer"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="New account" onClose={onClose} footer={
      <>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={!name.trim() || password.length < 12 || !picked.length} onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await ep.createAccount(name.trim(), password, picked);
            await onDone();
            onClose();
          } catch (e) {
            setError(msg(e));
          } finally {
            setBusy(false);
          }
        }}>Create</Button>
      </>
    }>
      <div className="wa-form">
        <TextField label="Name" value={name} onChange={setName} autoComplete="off" autoFocus hint="3 to 32 letters, digits, dots, dashes or underscores." />
        <SecretField label="Temporary password" value={password} onChange={setPassword} autoComplete="new-password" meter={{ min: 12 }} hint="At least 12 characters. They choose their own at the first sign-in." />
        <RolePicker roles={roles.filter((r) => r.id !== "owner")} value={picked} onChange={setPicked} />
        {error && <Banner tone="err" title={error} />}
      </div>
    </Modal>
  );
}

function ManageAccount({ account, roles, canManage, onClose, onDone }: { account: Account; roles: Role[]; canManage: boolean; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [picked, setPicked] = useState(account.roles);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const sessions = useQuery({ queryKey: ["account-sessions", account.id], queryFn: () => ep.accountSessions(account.id) });
  const act = async (key: string, f: () => Promise<unknown>, done: string, close = false) => {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await f();
      await onDone();
      await sessions.refetch();
      if (close) onClose();
      else setNote(done);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal wide title={`Account: ${account.name}`} onClose={onClose}>
      <div className="wa-form wa-form-wide">
        <p className="k-muted wa-p">Created {when(account.created)}{account.createdBy ? ` by ${account.createdBy}` : ""} · last sign-in {when(account.lastSignIn)}</p>
        <div aria-live="polite" className="wa-stack">
          {error && <Banner tone="err" title={error} />}
          {note && <Banner tone="ok" title={note} />}
        </div>
        {!!account.mappedRoles?.length && (
          <Banner tone="info" title={`From Steam or Discord: ${account.mappedRoles.map((r) => roleName(roles, r)).join(", ")}`}>
            Given at each sign-in by the role mapping in Panel settings (Sign-in), apart from the roles below. Change the mapping there to change these.
          </Banner>
        )}
        {!canManage && <ReadOnlyNote>Your account has read-only access to this user.</ReadOnlyNote>}
        {canManage && (
          <>
            <section className="wa-section" aria-label="Roles">
              <RolePicker roles={roles} value={picked} onChange={setPicked} />
              <div className="wa-row">
                <Button kind="primary" busy={busy === "roles"} disabled={!picked.length || sameRoles(picked, account.roles)} onClick={() => act("roles", () => ep.updateAccount(account.id, { roles: picked }), "Roles saved. Their sessions get the new rights at the next request.")}>Save roles</Button>
              </div>
            </section>
            <section className="wa-section" aria-labelledby="wa-acc-access">
              <h3 className="wa-h3" id="wa-acc-access">Access</h3>
              <div className="wa-row">
                <Button busy={busy === "disable"} onClick={() => act("disable", () => ep.updateAccount(account.id, { disabled: !account.disabled }), account.disabled ? "Enabled." : "Disabled and signed out.", true)}>{account.disabled ? "Enable" : "Disable"}</Button>
                <Button busy={busy === "revoke"} disabled={!sessions.data?.length} onClick={() => act("revoke", () => ep.revokeAccountSessions(account.id), "Signed out everywhere.")}>Sign out everywhere</Button>
                {account.twoFactor && <Button busy={busy === "2fa"} onClick={() => act("2fa", () => ep.resetTwoFactor(account.id), "Two-factor turned off for this account. Their sessions ended.")}>Reset two-factor</Button>}
              </div>
              <div className="wa-row wa-end wa-reset-row">
                <SecretField label="New temporary password" value={password} onChange={setPassword} autoComplete="new-password" meter={{ min: 12 }} />
                <Button busy={busy === "password"} disabled={password.length < 12} onClick={() => act("password", () => ep.resetPassword(account.id, password), "Password reset; they choose a new one at sign-in. Their sessions ended.")}>Reset password</Button>
              </div>
            </section>
          </>
        )}
        <section className="wa-section" aria-labelledby="wa-acc-sessions">
          <h3 className="wa-h3" id="wa-acc-sessions">Sessions</h3>
          {sessions.isLoading ? <Loading /> : <SessionTable sessions={sessions.data ?? []} />}
        </section>
        {canManage && !account.primary && (
          <div className="wa-danger-zone">
            <p className="wa-p">Deleting <strong>{account.name}</strong> ends its sessions and takes its sign-in away for good.</p>
            <HoldToConfirm kind="danger" busy={busy === "delete"} onConfirm={() => void act("delete", () => ep.deleteAccount(account.id), "Deleted.", true)}>Hold to delete the account</HoldToConfirm>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- roles

function Roles() {
  const me = useSession((s) => s.me)!;
  const qc = useQueryClient();
  const { roles } = useUsersData();
  const perms = useQuery({ queryKey: ["permissions"], queryFn: ep.permissions });
  const [editing, setEditing] = useState<Role | "new" | null>(null);
  const canEdit = can(me, "users.roles");
  const reload = () => Promise.all([qc.invalidateQueries({ queryKey: ["roles"] }), qc.invalidateQueries({ queryKey: ["accounts"] })]);
  const list = roles.data ?? [];
  return (
    <Card title="Roles" sub="What each role may do. Built-in roles keep their defaults unless an owner changes them."
      actions={canEdit && <Button kind="primary" size="s" onClick={() => setEditing("new")}><ShieldCheck aria-hidden /> New role</Button>}>
      {!canEdit && <ReadOnlyNote>You can look, not change: your role may not change roles.</ReadOnlyNote>}
      {roles.isError && <LoadError what="The roles" error={roles.error} retry={() => void roles.refetch()} />}
      {roles.isLoading && <Loading />}
      {list.length > 0 && (
        <div className="wa-table-wrap">
          <table className="wa-table">
            <thead><tr><th>Role</th><th>Commands up to</th><th>Permissions</th><th>Two-factor</th><th>Members</th><th><span className="k-sr-only">Actions</span></th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td data-label="Role"><strong>{r.name}</strong> <span className="k-mono k-muted">{r.id}</span> {r.builtin && <span className="k-badge k-tone-idle">built-in</span>}</td>
                  <td data-label="Commands up to">{r.commandLevel}{r.commandOnly ? " (only listed)" : r.commandDeny.length ? ` (${r.commandDeny.length} denied)` : ""}</td>
                  <td data-label="Permissions" className="wa-num-cell">{r.effective.length}</td>
                  <td data-label="Two-factor">{r.require2fa ? <Pill tone="warn">required</Pill> : "optional"}</td>
                  <td data-label="Members" className="wa-num-cell">{r.members}</td>
                  <td className="wa-actions"><Button size="s" onClick={() => setEditing(r)}>{canEdit && r.id !== "owner" ? "Edit" : "View"}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <RoleEditor role={editing === "new" ? null : editing} modules={perms.data ?? []} canEdit={canEdit} owner={me.owner}
          onClose={() => setEditing(null)} onDone={reload} />
      )}
    </Card>
  );
}

/** Whether `perm` is covered by a grant pattern ("spawn.*", "*"). */
function covered(patterns: string[], perm: string): string | null {
  for (const p of patterns) if (p === perm || p === "*" || p.endsWith(".*") && perm.startsWith(p.slice(0, -1))) return p;
  return null;
}

/** The server's commands, for the lists of what a role may not (or may only) run; none while the server is away. */
function useCommandOptions(): { options: ComboOption[]; loading: boolean } {
  const hub = useAdminState(SERVER_ID);
  const q = useAdminQuery<CommandInfo[]>("commands_describe", {}, { serverId: SERVER_ID, staleTime: 60_000, enabled: hub.ready && hub.ops.has("commands_describe") });
  const options = useMemo(() => commandOptions(Array.isArray(q.data) ? q.data : []), [q.data]);
  return { options, loading: q.isLoading && q.fetchStatus !== "idle" };
}

const COMMAND_RULE = { hint: "A command's name or permission node as typed; \".*\" ends a prefix.", validate: (t: string) => (/\s/.test(t) ? "One name or node, without spaces." : null) };

function RoleEditor({ role, modules, canEdit, owner, onClose, onDone }: {
  role: Role | null; modules: PermissionModule[]; canEdit: boolean; owner: boolean; onClose: () => void; onDone: () => Promise<unknown>;
}) {
  const creating = role === null;
  const [id, setId] = useState("");
  const [name, setName] = useState(role?.name ?? "");
  const [grants, setGrants] = useState<string[]>(role?.grants ?? []);
  const [revokes, setRevokes] = useState<string[]>(role?.revokes ?? []);
  const [level, setLevel] = useState<CommandLevelName>(role?.commandLevel ?? "none");
  const [deny, setDeny] = useState<string[]>(role?.commandDeny ?? []);
  const [onlyOn, setOnlyOn] = useState(role?.commandOnly != null);
  const [only, setOnly] = useState<string[]>(role?.commandOnly ?? []);
  const [require2fa, setRequire2fa] = useState(role?.require2fa ?? false);
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isOwnerRole = role?.id === "owner";
  const editable = canEdit && (!role?.builtin || owner);
  const rank = role?.builtin ? RANK[role.id] ?? -1 : -1;
  const maxLevel = role?.maxCommandLevel ?? "admin";
  const commands = useCommandOptions();
  const idOk = ROLE_ID.test(id.trim());

  const has = useMemo(() => (perm: string, defaultRole: string) => {
    if (isOwnerRole) return true;
    const byDefault = rank >= 0 && RANK[defaultRole] <= rank;
    if (byDefault) return !covered(revokes, perm);
    return !!covered(grants, perm) && !covered(revokes, perm);
  }, [grants, revokes, rank, isOwnerRole]);

  const grantPatterns = grants.filter((g) => g.endsWith(".*"));
  // A custom role has exactly its grants. Individual revokes under a wildcard cannot be saved.
  const patternGrant = (perm: string) => !role?.builtin && covered(grantPatterns, perm);
  const toggle = (perm: string, defaultRole: string, on: boolean) => {
    if (patternGrant(perm)) return;
    const byDefault = rank >= 0 && RANK[defaultRole] <= rank;
    if (on) {
      setRevokes((r) => r.filter((x) => x !== perm));
      if (!byDefault && !covered(grants, perm)) setGrants((g) => (g.includes(perm) ? g : [...g, perm]));
    } else {
      setGrants((g) => g.filter((x) => x !== perm));
      if (byDefault || covered(grants.filter((x) => x !== perm), perm)) setRevokes((r) => (r.includes(perm) ? r : [...r, perm]));
    }
  };

  const save = async () => {
    setBusy("save");
    setError(null);
    const body: RoleInput = isOwnerRole ? { require2fa } : {
      name: name.trim() || undefined, grants, revokes: role?.builtin ? revokes : [], commandLevel: level, commandDeny: deny,
      commandOnly: onlyOn ? only : null, require2fa,
    };
    try {
      if (creating) await ep.createRole({ id: id.trim(), ...body });
      else await ep.updateRole(role!.id, body);
      await onDone();
      onClose();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    setBusy("delete");
    setError(null);
    try {
      await ep.deleteRole(role!.id);
      await onDone();
      onClose();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(null);
    }
  };
  const shown = filterModules(modules, find);
  const changeable = editable && !isOwnerRole;

  return (
    <Modal wide title={creating ? "New role" : `Role: ${role!.name}`} onClose={onClose} footer={editable && (
      <>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy === "save"} disabled={creating && !idOk} onClick={save}>Save</Button>
      </>
    )}>
      <div className="wa-form wa-form-wide">
        {!editable && <ReadOnlyNote>{canEdit ? "You can look, not change: only an owner changes a built-in role." : "You can look, not change: your role may not change roles."}</ReadOnlyNote>}
        <section className="wa-section" aria-label="The role">
          <div className="wa-form-grid">
            {creating && <TextField label="Role id" value={id} onChange={setId} mono autoFocus error={id.trim() !== "" && !idOk ? "a-z, 0-9, _ and -, starting with a letter, at most 32." : undefined}
              hint="a-z, 0-9, _ and -, starting with a letter (never changes)." />}
            {!isOwnerRole && <TextField label="Name" value={name} onChange={setName} disabled={!editable} />}
          </div>
          {isOwnerRole && <p className="k-muted wa-p">The owner role has every permission. Only its two-factor rule can change.</p>}
          <Toggle label="Members must use two-factor sign-in" checked={require2fa} disabled={!editable} onChange={setRequire2fa} />
        </section>
        {!isOwnerRole && (
          <>
            <section className="wa-section" aria-labelledby="wa-role-commands">
              <h3 className="wa-h3" id="wa-role-commands">Commands</h3>
              <Segmented label="Commands up to" value={level} onChange={setLevel} disabled={!editable} options={levelOptions(maxLevel)}
                hint={`The highest Kiln command level this role's lines run at (at most ${maxLevel} for this role).`} />
              <div className="wa-form-grid">
                <MultiCombo label="Commands it may not run" value={deny} onChange={setDeny} options={commands.options} loading={commands.loading} disabled={!editable}
                  placeholder="Find a command" allowCustom={COMMAND_RULE} hint={commands.options.length ? "From the server's commands, or a permission node." : "A command's name or permission node; \".*\" ends a prefix."} />
                <div className="wa-stack">
                  <Toggle label="Only these commands" checked={onlyOn} disabled={!editable} onChange={setOnlyOn} hint="Off: every command up to the level above, but the ones it may not run." />
                  {onlyOn && <MultiCombo label="The only commands it may run" value={only} onChange={setOnly} options={commands.options} loading={commands.loading} disabled={!editable}
                    placeholder="Find a command" allowCustom={COMMAND_RULE} />}
                </div>
              </div>
            </section>
            <section className="wa-section" aria-labelledby="wa-role-perms">
              <div className="wa-perm-head">
                <h3 className="wa-h3" id="wa-role-perms">Permissions</h3>
                <label className="k-well wa-perm-find">
                  <Search size={16} aria-hidden />
                  <input type="search" placeholder="Find a permission" aria-label="Find a permission" value={find} onChange={(e) => setFind(e.target.value)} />
                </label>
              </div>
              {grantPatterns.length > 0 && <div className="wa-stack">
                <p className="k-hint wa-p">Pattern grants: {grantPatterns.join(", ")}.{!role?.builtin && " Remove a pattern to choose its permissions individually."}</p>
                {changeable && !role?.builtin && <div className="wa-row">
                  {grantPatterns.map((pattern) => <Button key={pattern} size="s" onClick={() => setGrants((g) => g.filter((p) => p !== pattern))}>Remove {pattern}</Button>)}
                </div>}
              </div>}
              {!shown.length && <p className="k-muted wa-p" role="status">{modules.length ? "No permission matches." : "The permissions did not load."}</p>}
              <div className="wa-perms">
                {shown.map((m) => {
                  const on = m.permissions.filter((p) => has(p.name, p.defaultRole)).length;
                  return (
                    <fieldset key={m.module} className="wa-perm-group">
                      <legend>{m.title} {!m.enabled && <span className="k-muted">(module off)</span>} <span className="wa-perm-count">{on} of {m.permissions.length}</span></legend>
                      {changeable && m.permissions.length > 1 && m.permissions.some((p) => !patternGrant(p.name)) && (
                        <div className="wa-perm-all">
                          <button type="button" className="k-link" aria-label={`All of ${m.title}`} onClick={() => m.permissions.forEach((p) => toggle(p.name, p.defaultRole, true))}>All</button>
                          <button type="button" className="k-link" aria-label={`None of ${m.title}`} onClick={() => m.permissions.forEach((p) => toggle(p.name, p.defaultRole, false))}>None</button>
                        </div>
                      )}
                      {m.permissions.map((p) => (
                        <label key={p.name} className="wa-check wa-perm" title={p.description ?? undefined}>
                          <input type="checkbox" className="k-check" checked={has(p.name, p.defaultRole)} disabled={!changeable || !!patternGrant(p.name)} onChange={(e) => toggle(p.name, p.defaultRole, e.target.checked)} />
                          <span className="wa-perm-text">
                            <span>{p.title} {p.sensitive && <Pill tone="warn">sensitive</Pill>}</span>
                            <span className="k-mono k-muted">{p.name}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  );
                })}
              </div>
            </section>
          </>
        )}
        <div aria-live="polite">{error && <Banner tone="err" title={error} />}</div>
        {editable && role && !role.builtin && (
          <div className="wa-danger-zone">
            <p className="wa-p">Deleting <strong>{role.name}</strong> takes it from {role.members === 0 ? "nobody: it has no members" : `${role.members} member${role.members === 1 ? "" : "s"}, who lose what it gave`}.</p>
            <HoldToConfirm kind="danger" busy={busy === "delete"} onConfirm={() => void remove()}>Hold to delete the role</HoldToConfirm>
          </div>
        )}
      </div>
    </Modal>
  );
}
