// The pages before sign-in: sign-in (password, then the two-factor code or a recovery code), the first-run setup from
// the one-time link in kiln.log (/setup#token=...), the launcher's one-time login (/launcher#secret=...), and (kw-owner-recovery) a new
// owner password with the server console's one-time code (/reset#code=..., kilnwarden owner reset <name>). Secrets
// come in the URL's fragment (never sent to a server, never in a Referer) and are removed from the address bar at once.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ep, useSession } from "../app/context";
import { isApiError } from "../api/http";
import { useBranding } from "../shell/useBranding";
import { ProviderButtons, useExternalCompletion } from "../identity/ExternalSignIn";
import { CodeField, SecretField } from "../ui/pick";
import { Banner, Button, TextField, errorText } from "../ui/kit";

/** The value of `key` in the location's fragment (#token=...&x=...), and the fragment wiped from the address bar. */
export function takeFragment(key: string): string | null {
  const hash = location.hash.replace(/^#/, "");
  if (!hash) return null;
  const v = new URLSearchParams(hash).get(key);
  history.replaceState(history.state, "", location.pathname + location.search);
  return v;
}

function AuthFrame({ title, children, section }: { title: string; children: ReactNode; section: string }) {
  const b = useSession((s) => s.branding);
  useBranding(b, section);
  return (
    <div className="wa-auth">
      <main className="wa-auth-card" aria-labelledby="wa-auth-title" key={title}>
        <div className="wa-auth-brand">
          {b.logo ? <img className="wa-auth-logo" src={b.logo} alt="" /> : <span className="wa-mark wa-mark-l" aria-hidden />}
          <div className="wa-auth-server">{b.name}</div>
        </div>
        <h1 id="wa-auth-title" className="wa-auth-title">{title}</h1>
        {children}
      </main>
    </div>
  );
}

const wait = (s: number | null) => (s ? ` Try again in ${s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`}.` : "");

function useNext() {
  const [params] = useSearchParams();
  const next = params.get("next");
  // only a path on this panel
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/signin") ? next : "/";
}

export function SignInPage() {
  const phase = useSession((s) => s.phase);
  const status = useSession((s) => s.status);
  const notice = useSession((s) => s.notice);
  const signIn = useSession((s) => s.signIn);
  const twoFactor = useSession((s) => s.twoFactor);
  const cancelTwoFactor = useSession((s) => s.cancelTwoFactor);
  const next = useNext();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const external = useExternalCompletion();

  if (phase === "signedIn") return <Navigate to={next} replace />;
  if (phase === "loading" || external.busy) return <Splash />;

  const run = async (e: FormEvent, f: () => Promise<unknown>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (x) {
      setError(isApiError(x) ? x.message + wait(x.retryAfter) : errorText(x));
    } finally {
      setBusy(false);
    }
  };

  if (phase === "twoFactor") {
    return (
      <AuthFrame title="Two-factor sign-in" section="Sign in">
        <form className="wa-form" onSubmit={(e) => run(e, () => (recovery ? twoFactor(null, code.trim()) : twoFactor(code.replace(/\s/g, ""), null)))}>
          {recovery ? (
            <TextField label="Recovery code" value={code} onChange={setCode} autoComplete="one-time-code" mono autoFocus hint="One of the codes you saved when you set up two-factor. Each works once." />
          ) : (
            <CodeField label="Code from your authenticator app" value={code} onChange={setCode} autoFocus hint="The six digits it shows now." />
          )}
          {error && <Banner tone="err" title={error} />}
          <Button kind="primary" type="submit" busy={busy} disabled={!code.trim()}>Sign in</Button>
          <button type="button" className="k-link wa-link-btn" onClick={() => { setRecovery((r) => !r); setCode(""); setError(null); }}>
            {recovery ? "Use the code from my app" : "Use a recovery code instead"}
          </button>
          <button type="button" className="k-link wa-link-btn" onClick={() => { setCode(""); setPassword(""); setError(null); cancelTwoFactor(); }}>Start over</button>
        </form>
      </AuthFrame>
    );
  }

  const providers = (status?.providers ?? []).filter((p): p is { id: string; title: string } => typeof p === "object" && p !== null);
  return (
    <AuthFrame title="Sign in" section="Sign in">
      {notice && <Banner tone="info" title={notice} />}
      {status && !status.ownerExists ? (
        <Banner tone="warn" title="This panel isn't set up yet">
          Open the setup link from your server. For a new one, type <code>kilnwarden setup</code> in the server console.
        </Banner>
      ) : (
        <form className="wa-form" onSubmit={(e) => run(e, () => signIn(name.trim(), password))}>
          <TextField label="Name" value={name} onChange={setName} autoComplete="username" autoFocus name="username" />
          <SecretField label="Password" value={password} onChange={setPassword} autoComplete="current-password" name="password" />
          {(error ?? external.error) && <Banner tone="err" title={error ?? external.error} />}
          <Button kind="primary" type="submit" busy={busy} disabled={!name.trim() || !password}>Sign in</Button>
          <ProviderButtons providers={providers} />
        </form>
      )}
      {!status && <Banner tone="err" title="The panel did not answer">Reload the page in a moment.</Banner>}
    </AuthFrame>
  );
}

export function Splash() {
  return (
    <div className="wa-splash" role="status" aria-live="polite">
      <span className="wa-mark wa-mark-l" aria-hidden />
      <span className="k-sr-only">Loading</span>
    </div>
  );
}

/** Owner name and password with a confirmation; the server checks the rules again (at least 12 characters, ...). */
function OwnerForm({ submit, busy, error }: { submit: (name: string, password: string) => void; busy: boolean; error: string | null }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm !== "" && confirm !== password;
  const short = password !== "" && password.length < 12;
  return (
    <form className="wa-form" onSubmit={(e) => { e.preventDefault(); submit(name.trim(), password); }}>
      <TextField label="Owner name" value={name} onChange={setName} autoComplete="username" autoFocus hint="3 to 32 letters, digits, dots, dashes or underscores." />
      <SecretField label="Password" value={password} onChange={setPassword} autoComplete="new-password" error={short ? "At least 12 characters." : undefined} meter={{ min: 12 }} />
      <SecretField label="Password again" value={confirm} onChange={setConfirm} autoComplete="new-password" error={mismatch ? "The passwords differ." : undefined} />
      {error && <Banner tone="err" title={error} />}
      <Button kind="primary" type="submit" busy={busy} disabled={!name.trim() || short || !password || password !== confirm}>Create the owner account</Button>
    </form>
  );
}

export function SetupPage() {
  const phase = useSession((s) => s.phase);
  const status = useSession((s) => s.status);
  const accept = useSession((s) => s.accept);
  const nav = useNavigate();
  const loc = useLocation() as { state?: { setupToken?: string } };
  const token = useRef<string | null>(null);
  if (token.current === null) token.current = loc.state?.setupToken ?? takeFragment("token") ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (phase === "loading") return <Splash />;
  if (phase === "signedIn") return <Navigate to="/" replace />;
  if (status?.ownerExists) {
    return (
      <AuthFrame title="Set up" section="Setup">
        <Banner tone="info" title="The owner account exists already">Sign in with it.</Banner>
        <Button kind="primary" onClick={() => nav("/signin")}>Go to sign-in</Button>
      </AuthFrame>
    );
  }
  if (!token.current) {
    return (
      <AuthFrame title="Set up" section="Setup">
        <Banner tone="warn" title="This page needs the one-time setup link">
          The server writes it to kiln.log at start while no owner exists. Open it on the server's machine; it works once.
        </Banner>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Create the owner account" section="Setup">
      <p className="wa-lead">The owner can do everything in this panel, including making other accounts. There is no default password: choose one now.</p>
      <OwnerForm busy={busy} error={error} submit={async (name, password) => {
        setBusy(true);
        setError(null);
        try {
          const r = await ep.setup(token.current!, name, password);
          await accept(r);
          nav("/", { replace: true });
        } catch (x) {
          setError(isApiError(x) ? x.message + wait(x.retryAfter) : errorText(x));
        } finally {
          setBusy(false);
        }
      }} />
    </AuthFrame>
  );
}

export function LauncherPage() {
  const accept = useSession((s) => s.accept);
  const phase = useSession((s) => s.phase);
  const nav = useNavigate();
  const secret = useRef<string | null>(null);
  if (secret.current === null) secret.current = takeFragment("secret") ?? "";
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (phase === "loading" || started.current) return;
    started.current = true;
    if (!secret.current) {
      setError("This link has no sign-in secret. Use \"Open web panel\" in the Kiln Launcher again.");
      return;
    }
    ep.launcher(secret.current)
      .then(async (r) => {
        if (!r.ok && r.next === "setup") return nav("/setup", { replace: true, state: { setupToken: r.setupToken } });
        await accept(r);
        nav("/", { replace: true });
      })
      .catch((x) => setError(isApiError(x) ? x.message + wait(x.retryAfter) : errorText(x)));
  }, [phase, accept, nav]);
  return (
    <AuthFrame title="Signing in from the launcher" section="Sign in">
      {error ? (
        <>
          <Banner tone="err" title="The launcher's sign-in did not work">{error} Each link works once, for a minute.</Banner>
          <Button onClick={() => nav("/signin")}>Sign in with a password</Button>
        </>
      ) : (
        <p className="wa-lead wa-row" role="status"><span className="k-spin" aria-hidden /> One moment…</p>
      )}
    </AuthFrame>
  );
}

/** kw-owner-recovery: a new password for an owner who lost it, with the one-time code from the server console (kilnwarden owner reset
 *  <name>): from the link's #code=, or pasted. No session comes with it: the owner signs in with the new password. */
export function OwnerResetPage() {
  const nav = useNavigate();
  const phase = useSession((s) => s.phase);
  const refresh = useSession((s) => s.refresh);
  const fromLink = useRef<string | null>(null);
  if (fromLink.current === null) fromLink.current = takeFragment("code") ?? "";
  const [code, setCode] = useState(fromLink.current);
  // the link's code is not shown; once the server says it is wrong, used or expired, a fresh one can be pasted here
  const [askCode, setAskCode] = useState(!fromLink.current);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const short = password !== "" && password.length < 12;
  const mismatch = confirm !== "" && confirm !== password;

  if (done) {
    return (
      <AuthFrame title="New password set" section="Sign in">
        <Banner tone="ok" title="The owner account has its new password">It is signed out everywhere: sign in with the new password.</Banner>
        <Button kind="primary" onClick={() => nav("/signin")}>Go to sign-in</Button>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Set a new owner password" section="Sign in">
      <p className="wa-lead">For an owner who lost the password. The code comes from <code>kilnwarden owner reset &lt;name&gt;</code> in the server console; it works once, for 15 minutes.</p>
      <form className="wa-form" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await ep.ownerReset(code.trim(), password);
          setDone(true);
          // every session of the account ended: a signed-in tab of this browser learns it now, not at its next call
          if (phase === "signedIn") await refresh().catch(() => undefined);
        } catch (x) {
          setError(isApiError(x) ? x.message + wait(x.retryAfter) : errorText(x));
          if (isApiError(x) && (x.code === "invalid_reset_code" || x.code === "reset_code_expired") && !askCode) {
            setCode("");
            setAskCode(true);
          }
        } finally {
          setBusy(false);
        }
      }}>
        {askCode && <TextField label="Reset code" value={code} onChange={setCode} autoComplete="one-time-code" mono autoFocus hint="The code from the server console's answer." />}
        <SecretField label="New password" value={password} onChange={setPassword} autoComplete="new-password" autoFocus={!askCode} error={short ? "At least 12 characters." : undefined} meter={{ min: 12 }} />
        <SecretField label="New password again" value={confirm} onChange={setConfirm} autoComplete="new-password" error={mismatch ? "The passwords differ." : undefined} />
        {error && <Banner tone="err" title={error} />}
        <Button kind="primary" type="submit" busy={busy} disabled={!code.trim() || short || !password || password !== confirm}>Set the new password</Button>
      </form>
    </AuthFrame>
  );
}
