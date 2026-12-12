// My account (DESIGN §3): who I am, my password, two-factor sign-in (set up with a QR code, recovery codes shown once,
// turn off, new codes) and my sessions (revoke one, or every other). The password and two-factor parts are also the
// restricted session's way out (shell/Restricted.tsx).
// 0.2.1: passwords can be shown while typed and say how long they are, the authenticator's code goes in six cells,
// the recovery codes are a grid that copies and downloads, and each session is a row that says which device it is.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, KeyRound, Laptop, MonitorSmartphone, ShieldCheck, ShieldOff, Smartphone, Terminal } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { ep, useSession } from "../app/context";
import { isApiError } from "../api/http";
import type { SessionInfo } from "../api/types";
import { Qr } from "../ui/Qr";
import { LinkedSignInsCard } from "../identity/ExternalSignIn";
import { CodeField, SecretField } from "../ui/pick";
import { Banner, Button, Card, Copyable, Empty, LoadError, Loading, Page, Pill, TextField, errorText, when } from "../ui/kit";

const msg = (e: unknown) => (isApiError(e) ? e.message + (e.retryAfter ? ` (try again in ${e.retryAfter} s)` : "") : errorText(e));

export function AccountPage() {
  const me = useSession((s) => s.me)!;
  const loc = useLocation();
  useEffect(() => {
    if (!loc.hash) return;
    document.getElementById(loc.hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [loc.hash]);
  return (
    <Page title="My account" sub={<>{me.name} · {me.roles.join(", ")} · commands up to <strong>{me.commandLevel}</strong></>}>
      <div className="wa-grid">
        <PasswordCard />
        <TwoFactorCard />
      </div>
      <LinkedSignInsCard />
      <SessionsCard />
    </Page>
  );
}

export function PasswordCard({ required }: { required?: boolean }) {
  const refresh = useSession((s) => s.refresh);
  const owner = useSession((s) => s.me?.owner === true);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await ep.changePassword(current, next);
      setDone(true);
      setCurrent("");
      setNext("");
      setAgain("");
      await refresh();
    } catch (x) {
      setError(msg(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Password" sub={required ? "Choose your own password before you go on." : undefined}>
      <form className="wa-form" onSubmit={submit}>
        <SecretField label="Current password" value={current} onChange={setCurrent} autoComplete="current-password"
          hint={owner ? "Don't know it? Run kilnwarden owner reset <your name> in the server console (or a text file in kiln/control/console over FTP) for a one-time link to set a new one." : undefined} />
        <SecretField label="New password" value={next} onChange={setNext} autoComplete="new-password" meter={{ min: 12 }} error={next && next.length < 12 ? "At least 12 characters." : undefined} />
        <SecretField label="New password again" value={again} onChange={setAgain} autoComplete="new-password" error={again && again !== next ? "The passwords differ." : undefined} />
        {error && <Banner tone="err" title={error} />}
        {done && !error && <Banner tone="ok" title="Password changed." />}
        <Button kind="primary" type="submit" busy={busy} disabled={!current || next.length < 12 || next !== again}>Change password</Button>
      </form>
    </Card>
  );
}

export function TwoFactorCard({ required }: { required?: boolean }) {
  const me = useSession((s) => s.me)!;
  const refresh = useSession((s) => s.refresh);
  const [step, setStep] = useState<"idle" | "password" | "scan" | "codes" | "disable" | "newCodes">("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  // turning it off: a recovery code instead of the app's (a lost phone)
  const [recovery, setRecovery] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => {
    setPassword("");
    setCode("");
    setRecovery(false);
    setError(null);
  };
  const act = async (e: FormEvent | null, f: () => Promise<void>) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (x) {
      setError(msg(x));
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (step === "password" || step === "newCodes" || step === "disable") {
    body = (
      <form className="wa-form" onSubmit={(e) => act(e, async () => {
        if (step === "password") {
          setSetup(await ep.twoFactorBegin(password));
          setStep("scan");
        } else if (step === "newCodes") {
          setCodes((await ep.recoveryCodes(password)).recoveryCodes);
          setStep("codes");
          await refresh();
        } else {
          await ep.twoFactorDisable(password, recovery ? code.trim() : code.replace(/\s/g, ""));
          setStep("idle");
          await refresh();
        }
        reset();
      })}>
        <p className="wa-note">{step === "password" ? "First, your password: it proves the setup is yours." : step === "newCodes" ? "New codes replace the old ones, which stop working." : "Sign-in will ask only for your password again."}</p>
        <SecretField label="Your password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus />
        {step === "disable" && <TwoFactorOffCode value={code} onChange={setCode} recovery={recovery} onRecovery={(on) => { setRecovery(on); setCode(""); setError(null); }} />}
        {error && <Banner tone="err" title={error} />}
        <div className="wa-row">
          <Button kind={step === "disable" ? "danger" : "primary"} type="submit" busy={busy} disabled={!password || step === "disable" && !code.trim()}>
            {step === "password" ? "Continue" : step === "newCodes" ? "Make new recovery codes" : "Turn off two-factor"}
          </Button>
          <Button kind="ghost" onClick={() => { setStep("idle"); reset(); }}>Cancel</Button>
        </div>
      </form>
    );
  } else if (step === "scan" && setup) {
    body = (
      <form className="wa-form" onSubmit={(e) => act(e, async () => {
        const r = await ep.twoFactorEnable(code.replace(/\s/g, ""));
        setCodes(r.recoveryCodes);
        setSetup(null);
        setStep("codes");
        reset();
        // Keep required setup mounted until the user saves the once-only codes. Refreshing here would clear the
        // restriction, unmount this page and discard the only copy of those codes before they could read them.
      })}>
        <div className="wa-qr-row">
          <Qr text={setup.uri} label="QR code for your authenticator app" />
          <ol className="wa-steps">
            <li>Scan this with your authenticator app (any TOTP app).</li>
            <li>
              Or type the key in by hand:
              <span className="wa-stack wa-gap"><Copyable text={setup.secret.replace(/(.{4})/g, "$1 ").trim()} name="the key" /></span>
            </li>
            <li>Type the code the app shows.</li>
          </ol>
        </div>
        <CodeField label="The 6-digit code the app shows now" value={code} onChange={setCode} autoFocus />
        {error && <Banner tone="err" title={error} />}
        <div className="wa-row">
          <Button kind="primary" type="submit" busy={busy} disabled={code.replace(/\s/g, "").length < 6}>Turn on two-factor</Button>
          <Button kind="ghost" onClick={() => { setStep("idle"); setSetup(null); reset(); }}>Cancel</Button>
        </div>
      </form>
    );
  } else if (step === "codes" && codes) {
    body = <RecoveryCodes codes={codes} onSaved={() => { setCodes(null); setStep("idle"); void refresh(); }} />;
  } else {
    body = me.twoFactor ? (
      <div className="wa-form">
        <p className="wa-state-line"><ShieldCheck className="wa-state-icon ok" size={20} aria-hidden /> <Pill tone="ok">On</Pill> <span>{me.recoveryCodesLeft} recovery code{me.recoveryCodesLeft === 1 ? "" : "s"} left.</span></p>
        {me.recoveryCodesLeft <= 2 && <Banner tone="warn" title="Few recovery codes left">Make new ones (the old ones stop working).</Banner>}
        <div className="wa-row">
          <Button onClick={() => setStep("newCodes")}>New recovery codes</Button>
          <Button kind="danger" onClick={() => setStep("disable")}>Turn off</Button>
        </div>
      </div>
    ) : (
      <div className="wa-form">
        <p className="wa-state-line"><ShieldOff className="wa-state-icon" size={20} aria-hidden /> <Pill tone="idle">Off</Pill> <span>Sign-in asks only for your password.</span></p>
        {required && <Banner tone="warn" title="One of your roles requires two-factor sign-in">Set it up to use the panel.</Banner>}
        <Button kind="primary" onClick={() => setStep("password")}>Set up two-factor</Button>
      </div>
    );
  }
  return <Card title={<span id="two-factor">Two-factor sign-in</span>}>{body}</Card>;
}

/** The code that turns two-factor off: the app's six digits, or one of the recovery codes (the server takes either
 * there, so whoever lost their phone can still turn it off; the six cells take digits only). */
export function TwoFactorOffCode({ value, onChange, recovery, onRecovery }: { value: string; onChange: (v: string) => void; recovery: boolean; onRecovery: (on: boolean) => void }) {
  return (
    <div className="wa-stack">
      {recovery
        ? <TextField key="recovery" label="Recovery code" value={value} onChange={onChange} autoComplete="one-time-code" mono spellCheck={false} hint="One of the codes you saved when you set up two-factor." />
        : <CodeField key="app" label="Code from your authenticator app" value={value} onChange={onChange} />}
      <div><button type="button" className="k-link" onClick={() => onRecovery(!recovery)}>{recovery ? "Use the code from my app" : "Use a recovery code instead"}</button></div>
    </div>
  );
}

/** The recovery codes, shown once: a grid to read, one press to copy them all, a file to keep. */
export function RecoveryCodes({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  const text = codes.join("\n");
  const [copied, setCopied] = useState<"ok" | "no" | null>(null);
  // one address for the file while the codes are on screen, given back when they go
  const [href, setHref] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" }));
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [text]);
  const copy = () => {
    const done = (r: "ok" | "no") => { setCopied(r); setTimeout(() => setCopied(null), 2000); };
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(() => done("ok"), () => done("no"));
    else done("no");
  };
  return (
    <div className="wa-form">
      <Banner tone="warn" title="Save these recovery codes now">Each signs you in once if you lose your phone. They are not shown again.</Banner>
      <ol className="wa-codes" role="list" aria-label="Recovery codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ol>
      <div className="wa-row">
        <Button onClick={copy}>{copied === "ok" ? <Check aria-hidden /> : <Copy aria-hidden />} {copied === "ok" ? "Copied" : "Copy all"}</Button>
        <a className="k-btn" download="recovery-codes.txt" href={href}><Download aria-hidden /> Download</a>
        <Button kind="primary" onClick={onSaved}>I saved them</Button>
      </div>
      <div aria-live="polite">{copied === "no" && <p className="k-muted wa-p">Select the codes and copy them by hand.</p>}</div>
    </div>
  );
}

function SessionsCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sessions"], queryFn: ep.sessions });
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (x) {
      setError(msg(x));
    }
    await qc.invalidateQueries({ queryKey: ["sessions"] });
  };
  const others = (q.data ?? []).filter((s) => !s.current).length;
  return (
    <Card title={<span id="sessions">Sessions</span>} sub="Where you are signed in." actions={
      <Button size="s" disabled={!others} onClick={() => void run(ep.revokeOtherSessions)}>Sign out everywhere else</Button>
    }>
      {error && <Banner tone="err" title={error} />}
      {q.isError && <LoadError what="Your sessions" error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading ? <Loading /> : <SessionTable sessions={q.data ?? []} onRevoke={(s) => void run(() => ep.revokeSession(s.handle))} />}
    </Card>
  );
}

/** Sessions as rows: the device in plain words, where from, when, how; with `onRevoke`, a way to end each. */
export function SessionTable({ sessions, onRevoke }: { sessions: SessionInfo[]; onRevoke?: (s: SessionInfo) => void }) {
  if (!sessions.length) return <Empty title="No sessions" icon={<MonitorSmartphone size={19} strokeWidth={1.75} />}>Nobody is signed in with this account.</Empty>;
  return (
    <div className="wa-table-wrap">
      <table className="wa-table wa-table-compact wa-sessions">
        <thead>
          <tr><th>Device</th><th>From</th><th>Signed in</th><th>Last seen</th><th>How</th>{onRevoke && <th><span className="k-sr-only">Actions</span></th>}</tr>
        </thead>
        <tbody>
          {sessions.map((s) => {
            const name = agent(s.userAgent);
            const Icon = deviceIcon(s.userAgent);
            return (
              <tr key={s.handle} className={s.current ? "wa-session-current" : undefined}>
                <td data-label="Device"><span className="wa-device"><Icon className="wa-device-icon" size={17} aria-hidden /> <span>{name}</span> {s.current && <Pill tone="ember">this one</Pill>}</span></td>
                <td data-label="From" className="k-mono">{s.ip}</td>
                <td data-label="Signed in">{when(s.created)}</td>
                <td data-label="Last seen">{when(s.lastSeen)}</td>
                <td data-label="How">{s.via}{s.twoFactor ? " + 2FA" : ""}</td>
                {onRevoke && (
                  <td className="wa-actions">
                    <Button size="s" kind={s.current ? "danger" : "default"} onClick={() => onRevoke(s)} aria-label={s.current ? undefined : `Sign out ${name} at ${s.ip}`}>Sign out</Button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A short name for a user agent: the browser and the system. */
export function agent(ua: string): string {
  if (!ua) return "Unknown";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl|python|Go-http/i.test(ua) ? "Script" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** A phone, a computer, or a script, as far as the user agent says. */
function deviceIcon(ua: string) {
  if (/curl|python|Go-http/i.test(ua)) return Terminal;
  if (/Android|iPhone|iPad|Mobile/.test(ua)) return Smartphone;
  return ua ? Laptop : KeyRound;
}
