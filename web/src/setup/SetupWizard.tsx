// The setup wizard (0.1.2) at /setup: one question per page, in plain words, until the panel opens at its address.
// Before the owner exists: welcome, then the account (the one-time link from kiln.log, the console or the launcher).
// After: how you open the panel (hosted access, the Kiln Launcher, your own address), that route's pages with a live
// checklist, then (0.1.3) Discord sign-in for you and for helpers, mods, your dashboard (all optional), done. The place
// is kept on the server (setup.json): the wizard comes back to it after a restart, and Panel settings runs it again.
// Anything technical sits behind "Details".
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { api, ep, useSession } from "../app/context";
import { isApiError } from "../api/http";
import { takeExternalFragment } from "../identity/external";
import { Splash, takeFragment } from "../pages/Public";
import { SecretField, Stepper } from "../ui/pick";
import { Banner, Button, TextField } from "../ui/kit";
import { DashboardStep } from "./DashboardStep";
import { DiscordStep, HelpersStep } from "./DiscordSteps";
import { DoneStep } from "./DoneStep";
import { Details, Frame, PagesContext, say } from "./Frame";
import { ModsStep } from "./ModsStep";
import {
  allDone, checkLabel, firstProblem, nameProblem, nextPage, normalizeName, prevPage, reasonText, resumeAt, routeOf, setupApi, suggestName,
  type HostedAnswer, type PageOptions, type Route, type SetupState, type SetupStep, type StepId,
} from "./wizard";

const setup = setupApi(api);
const KILN_DISCORD = "https://discord.gg/7pjr8SMTfU";
const LE_TERMS = "https://letsencrypt.org/repository/";

/** A Discord link that came back to the wizard (#ext=), taken once from the address before anything else reads it. */
type ExtAnswer = ReturnType<typeof takeExternalFragment>;

export function SetupWizard() {
  const phase = useSession((s) => s.phase);
  const status = useSession((s) => s.status);
  const me = useSession((s) => s.me);
  const loc = useLocation() as { state?: { setupToken?: string } };
  // the Discord link's answer first: reading the setup link's token wipes the whole fragment
  const ext = useRef<ExtAnswer | undefined>(undefined);
  if (ext.current === undefined) ext.current = takeExternalFragment();
  const token = useRef<string | null>(null);
  if (token.current === null) token.current = loc.state?.setupToken ?? takeFragment("token") ?? "";
  const [started, setStarted] = useState(false);

  if (phase === "loading") return <Splash />;
  if (phase === "signedIn") {
    if (!me?.owner) return <Navigate to="/" replace />;
    return <OwnerWizard ext={ext.current} />;
  }
  if (status?.ownerExists) {
    return (
      <Frame step="owner" route="" title="Sign in to go on">
        <p className="wa-lead">Your account exists. Sign in, and the setup carries on.</p>
        <SignInLink />
      </Frame>
    );
  }
  if (!token.current) return <NoLink />;
  if (!started) {
    return (
      <Frame step="welcome" route="" title="Set up your panel">
        <p className="wa-lead">Run your server from any browser. This takes about 2 minutes.</p>
        <Button kind="primary" onClick={() => setStarted(true)}>Start</Button>
      </Frame>
    );
  }
  return <OwnerStep token={token.current} back={() => setStarted(false)} />;
}

function SignInLink() {
  const nav = useNavigate();
  return <Button kind="primary" onClick={() => nav("/signin?next=/setup")}>Sign in</Button>;
}

function NoLink() {
  return (
    <Frame step="welcome" route="" title="Open your setup link">
      <p className="wa-lead">This page needs the setup link from your server.</p>
      <Details label="Where is it?">
        <p className="wa-note">On the server's computer: in <code>kiln/logs/kiln.log</code>, the line with <code>/setup#token=</code>.</p>
        <p className="wa-note">A rented server: type <code>kilnwarden setup hosted &lt;a name&gt;</code> in its console.</p>
        <p className="wa-note">Or press Open web panel in the Kiln Launcher.</p>
      </Details>
    </Frame>
  );
}

/** The account: a name and a password (twice). The link's token creates it; then this browser is signed in. */
function OwnerStep({ token, back }: { token: string; back: () => void }) {
  const accept = useSession((s) => s.accept);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode | null>(null);
  const short = password !== "" && password.length < 12;
  const differ = again !== "" && again !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await ep.setup(token, name.trim(), password);
      // the settings the next pages save ask for a recent proof: the password just typed is that proof
      await ep.reauth({ password }).catch(() => undefined);
      await accept(r);
    } catch (x) {
      // kw-claim-flow (JaceTheGrayOne): an expired link says so, and where a fresh one comes from in one step
      if (isApiError(x) && x.code === "setup_link_expired") setError(<>This setup link expired (links from the game work 15 minutes). For a fresh one: in the game, type <code>/kilnwarden setup</code> again (or open Kiln menu &gt; Server &gt; Kilnwarden and create the account there); in the server console, type <code>kilnwarden setup</code>.</>);
      else if (isApiError(x) && x.code === "invalid_setup_token") setError(<>This setup link was used already, or is not complete. For a new one: in the game, type <code>/kilnwarden setup</code>; in the server console, type <code>kilnwarden setup</code>.</>);
      else if (isApiError(x) && x.code === "setup_link_this_machine") setError(<>This link only works on the server's own computer. Over the internet, type <code>kilnwarden setup</code> in the server console for a link that works here.</>);
      else setError(say(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame step="owner" route="" title="Create your account" back={back}>
      <p className="wa-lead">You sign in with this. There is no default password.</p>
      <form className="wa-form" onSubmit={submit}>
        <TextField label="Your name" value={name} onChange={setName} autoComplete="username" autoFocus name="username" />
        <SecretField label="Password" value={password} onChange={setPassword} autoComplete="new-password" name="password"
          error={short ? "At least 12 characters." : undefined} />
        <SecretField label="Password again" value={again} onChange={setAgain} autoComplete="new-password" name="password-again"
          error={differ ? "The passwords differ." : undefined} />
        {error && <Banner tone="err" title={error} />}
        <Button kind="primary" type="submit" busy={busy} disabled={name.trim().length < 3 || short || !password || password !== again}>Next</Button>
      </form>
    </Frame>
  );
}

/** After the account: the server keeps the place; every page reads its state. Back and Next follow the route's list of
 * pages (wizard.ts pagesOf), so the dots, Back and a restart agree on where a page is. */
function OwnerWizard({ ext }: { ext: ExtAnswer }) {
  const [state, setState] = useState<SetupState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [step, setStep] = useState<StepId | null>(null);
  const [route, setRoute] = useState<Route | "">("");
  const misses = useRef(0);

  const load = async () => {
    try {
      const s = await setup.state();
      misses.current = 0;
      setFailed(null);
      setState(s);
      return s;
    } catch (e) {
      // the listener restarts for a moment when the settings change: only say so when it lasts
      if (++misses.current >= 4) setFailed(say(e));
      return null;
    }
  };

  const initialize = async () => {
    const s = await load();
    if (s) {
      setRoute(s.route || "");
      // back from Discord with the link's answer: the Discord page, whatever was saved
      setStep(ext && s.discord?.available !== false ? "discord" : resumeAt(s));
    }
    return s;
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // A listener restart can interrupt the first request too, before a live page starts polling.
      for (let attempt = 0; attempt < 4 && !cancelled; attempt++) {
        if (await initialize()) return;
        if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // the live pages poll every 2 s
  const live = step === "claim" || step === "progress" || step === "own-progress";
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (next: StepId, r: Route | "" = route) => {
    setStep(next);
    setRoute(r);
    void setup.progress({ route: r, step: next }).catch(() => undefined);
  };

  if (!state || !step) {
    return failed ? (
      <Frame step="route" route="" title="The panel did not answer">
        <Banner tone="err" title={failed} />
        <Button onClick={() => void initialize()}>Try again</Button>
      </Frame>
    ) : <Splash />;
  }
  const o: PageOptions = { discord: state.discord?.available !== false };
  const nav = routeOf({ route, hosted: state.hosted });
  const next = () => go(nextPage(nav, step, o) ?? "done");
  const back = () => { const p = prevPage(nav, step, o); if (p) go(p); };
  const lost = failed && <Banner tone="warn" title="Lost touch with the panel for a moment">This page keeps trying.</Banner>;
  const page = (() => {
    switch (step) {
      case "route": return <RouteStep state={state} pick={(r) => go(r === "hosted" ? "name" : r === "own" ? "own" : "launcher", r)} skip={() => go("done", "")} />;
      case "name": return <NameStep state={state} back={back} next={next} />;
      case "claim": return <ClaimStep state={state} lost={lost} back={back} next={next} />;
      case "progress": return <ProgressStep state={state} lost={lost} route="hosted" back={back} next={next} recheck={() => void setup.check().then(load)} />;
      case "own": return <OwnStep state={state} back={back} next={() => { void load(); next(); }} />;
      case "own-progress": return <ProgressStep state={state} lost={lost} route="own" back={back} next={next} recheck={() => void setup.check().then(load)} />;
      case "launcher": return <LauncherStep state={state} back={back} next={next} />;
      case "discord": return <DiscordStep state={state} route={nav} ext={ext} reload={load} back={back} next={next} />;
      case "helpers": return <HelpersStep state={state} route={nav} reload={load} back={back} next={next} />;
      case "mods": return <ModsStep route={nav} back={back} next={next} />;
      case "dashboard": return <DashboardStep route={nav} back={back} next={next} />;
      default: return <DoneStep state={state} route={route} back={back} />;
    }
  })();
  return <PagesContext.Provider value={o}>{page}</PagesContext.Provider>;
}

// ------------------------------------------------------------------------------------------------ how you open it

const ROUTES: { id: Route; title: string; line: (s: SetupState) => string }[] = [
  { id: "hosted", title: "From anywhere", line: (s) => `At yourname.${s.zone}, on any device. Nothing to set up on your router.` },
  { id: "launcher", title: "With the Kiln Launcher", line: () => "On this PC, or a server you reach over SSH." },
  { id: "own", title: "At my own web address", line: () => "For servers with an open port and a domain name." },
];

function RouteStep({ state, pick, skip }: { state: SetupState; pick: (r: Route) => void; skip: () => void }) {
  const [choice, setChoice] = useState<Route>((state.route || state.suggested) as Route);
  const why = reasonText(state.reason);
  return (
    <Frame step="route" route={choice} title="How will you open your panel?">
      <div className="wa-choices" role="radiogroup" aria-label="How will you open your panel?">
        {ROUTES.map((r) => (
          <label key={r.id} className={"wa-choice" + (choice === r.id ? " on" : "")}>
            <input type="radio" name="route" value={r.id} checked={choice === r.id} onChange={() => setChoice(r.id)} />
            <span className="wa-choice-text">
              <span className="wa-choice-title">{r.title}{r.id === state.suggested && <span className="k-pill k-tone-ember wa-choice-tag">Recommended</span>}</span>
              <span className="wa-choice-line">{r.line(state)}</span>
            </span>
          </label>
        ))}
      </div>
      {why && choice === state.suggested && <p className="wa-note">{why}</p>}
      <Button kind="primary" onClick={() => pick(choice)}>Next</Button>
      <button type="button" className="k-link wa-link-btn" onClick={skip}>Skip setup for now</button>
    </Frame>
  );
}

// ------------------------------------------------------------------------------------------------ hosted access

function NameStep({ state, back, next }: { state: SetupState; back: () => void; next: () => void }) {
  const branding = useSession((s) => s.branding);
  const [typed, setTyped] = useState(() => state.hosted?.name ?? suggestName(branding.name));
  const name = normalizeName(typed, state.zone);
  const problem = typed === "" ? null : nameProblem(name);
  const [touched, setTouched] = useState(false);
  const ok = name !== "" && !nameProblem(name);
  // kw-claim-flow: the name this server already holds, offered as is (no claim step follows for it)
  const suffix = `.${state.zone}`;
  const known = state.claimedHost?.endsWith(suffix) ? state.claimedHost.slice(0, -suffix.length) : null;
  const use = (n: string) => {
    sessionStorage.setItem("wa-setup-name", n);
    next();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (ok) use(name);
  };
  return (
    <Frame step="name" route="hosted" title="Pick a name for your panel" back={back}>
      <p className="wa-lead">It becomes your panel's address.</p>
      <form className="wa-form" onSubmit={submit} noValidate>
        <div className="k-field">
          <label className="k-label" htmlFor="wa-name">Name</label>
          <div className="wa-suffix">
            <input id="wa-name" className="k-input k-mono" value={typed} onChange={(e) => setTyped(e.target.value)} onBlur={() => setTouched(true)}
              autoFocus autoComplete="off" spellCheck={false} maxLength={60} aria-describedby="wa-name-hint" aria-invalid={!!problem && touched} />
            <span className="wa-suffix-zone" aria-hidden>.{state.zone}</span>
          </div>
          <div id="wa-name-hint" className={problem && (touched || name.length >= 3) ? "k-error-text" : "k-hint"} role={problem ? "alert" : undefined}>
            {problem && (touched || name.length >= 3) ? problem : ok ? <>Your address: <strong className="k-mono">https://{name}.{state.zone}</strong></> : "Letters, digits and dashes."}
          </div>
        </div>
        <Button kind="primary" type="submit" disabled={!ok}>Next</Button>
      </form>
      {known && known !== name && !nameProblem(known) && (
        <div className="wa-known">
          <p className="wa-note">This server previously used <strong className="k-mono">{state.claimedHost}</strong>.</p>
          <Button onClick={() => use(known)}>Use {state.claimedHost}</Button>
        </div>
      )}
    </Frame>
  );
}

/** One button: the settings are written, a claim link is made and opened in a new tab; the page notices the claim. */
function ClaimStep({ state, lost, back, next }: { state: SetupState; lost: ReactNode; back: () => void; next: () => void }) {
  const name = sessionStorage.getItem("wa-setup-name") ?? state.hosted?.name ?? "";
  const host = state.hosted?.host && state.hosted.name === name ? state.hosted.host : `${name}.${state.zone}`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ fallback: string | null; expires: string | null } | null>(null);
  const [expired, setExpired] = useState(false);
  const [mine, setMine] = useState<"already" | "moving" | "checking" | null>(null);
  const claimStep = state.hosted?.host === host && !state.hosted.off ? state.hosted.steps?.find((s) => s.id === "claimed") : undefined;
  const rejected = claimStep?.note === "claim";
  const known = state.claimedHost === host && !rejected;
  const claimed = claimStep?.state === "done";
  useEffect(() => {
    if (!name) back(); // came back here after a restart without a name: pick it again
    else if (claimed && !busy) next();
  }, [busy, claimed, name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!link?.expires) return;
    const remaining = Date.parse(link.expires) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [link]);
  const submit = async (openTab: boolean) => {
    setBusy(true);
    setError(null);
    // a tab opened in the click itself (browsers block one opened later); it goes to the claim page once the link is made
    const tab = openTab ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      const answer: HostedAnswer = await setup.hosted(name, host);
      if (!("claimUrl" in answer)) {
        tab?.close();
        setLink(null);
        if ("alreadyClaimed" in answer && !openTab) next();
        else setMine("alreadyClaimed" in answer ? "already" : "movingHere" in answer ? "moving" : "checking");
        return;
      }
      if (tab) tab.location.href = answer.claimUrl;
      setMine(null);
      setExpired(false);
      setLink({ fallback: tab ? null : answer.claimUrl, expires: answer.expires });
    } catch (x) {
      tab?.close();
      setError(isApiError(x) && x.code === "reauth_required" ? "Confirm it's you in the box that opened, then try again." : say(x));
    } finally {
      setBusy(false);
    }
  };
  const result = rejected && mine === "checking" ? null : mine;
  const title = result === "already" ? "Already yours" : result === "moving" ? "Moving to this server"
    : result === "checking" ? "Checking your previous name" : link ? "Waiting for your claim" : known ? "Use your previous name" : "Claim it with Discord";
  return (
    <Frame step="claim" route="hosted" title={title} back={busy ? undefined : back}>
      {error && <Banner tone="err" title={error} />}
      {result === "already" ? (
        <>
          <p className="wa-lead" role="status"><strong className="k-mono">{host}</strong> is already this server's name. There is nothing to claim.</p>
          <Button kind="primary" onClick={next}>Use it</Button>
        </>
      ) : result === "moving" ? (
        <>
          <p className="wa-lead" role="status"><strong className="k-mono">{host}</strong> moves to this server once its 24 hours are up. The server will connect automatically.</p>
          <Button kind="primary" onClick={next}>Continue</Button>
        </>
      ) : result === "checking" ? (
        <>
          <p className="wa-lead" role="status">The relay has yet to confirm <strong className="k-mono">{host}</strong>. The server will keep checking.</p>
          {lost}
          <Button kind="primary" busy={busy} onClick={() => void submit(false)}>Check again</Button>
        </>
      ) : known && !link ? (
        <>
          <p className="wa-lead">This server previously used <strong className="k-mono">{host}</strong>. Check whether it still holds the name.</p>
          <Button kind="primary" busy={busy} onClick={() => void submit(false)}>Use it</Button>
        </>
      ) : !link ? (
        <>
          <p className="wa-lead">Sign in with Discord to make <strong className="k-mono">{host}</strong> yours.</p>
          <Button kind="primary" busy={busy} onClick={() => void submit(true)}>Claim with Discord</Button>
          <p className="wa-fine">You need to be in the <a href={KILN_DISCORD} target="_blank" rel="noopener noreferrer">Kiln Discord</a>. Going on accepts the <a href={LE_TERMS} target="_blank" rel="noopener noreferrer">Let's Encrypt terms</a>.</p>
        </>
      ) : (
        <>
          {expired ? (
            <>
              <p className="wa-lead" role="status">Your claim link expired.</p>
              <Button kind="primary" busy={busy} onClick={() => void submit(true)}>Make a fresh claim link</Button>
            </>
          ) : (
            <>
              <p className="wa-lead" role="status"><span className="k-spin wa-spin" aria-hidden /> {link.fallback ? "Open the claim page and press Claim." : "Press Claim on the page that opened."} This page moves on by itself.</p>
              {link.fallback && <p><a className="k-btn k-btn-primary" href={link.fallback} target="_blank" rel="noopener noreferrer">Open the claim page</a></p>}
            </>
          )}
          {lost}
          <Details label="It didn't work?">
            <p className="wa-note">The page said the name is taken: <button type="button" className="k-link wa-link-btn" onClick={back}>pick another name</button>.</p>
            <p className="wa-note">"Only for members": <a href={KILN_DISCORD} target="_blank" rel="noopener noreferrer">join the Kiln Discord</a>, then claim again.</p>
            {!expired && <p className="wa-note">The link expired or was used: <button type="button" className="k-link wa-link-btn" disabled={busy} onClick={() => void submit(true)}>make a new one</button>.</p>}
          </Details>
        </>
      )}
    </Frame>
  );
}

function CheckIcon({ s }: { s: SetupStep }) {
  if (s.state === "done") return <span className="wa-check-icon done" aria-hidden>✓</span>;
  if (s.state === "failed") return <span className="wa-check-icon failed" aria-hidden>!</span>;
  if (s.state === "working" || (s.id === "claimed" && s.note === "claim")) return <span className="k-spin wa-spin wa-check-icon" aria-hidden />;
  return <span className="wa-check-icon idle" aria-hidden />;
}

function Checklist({ steps }: { steps: SetupStep[] }) {
  return (
    <ul className="wa-checklist" aria-live="polite">
      {steps.map((s) => (
        <li key={s.id} className={`wa-check ${s.state}`} data-step={s.id} data-state={s.state}>
          <CheckIcon s={s} />
          <span>{checkLabel(s)}</span>
        </li>
      ))}
    </ul>
  );
}

function ProgressStep({ state, lost, route, back, next, recheck }: { state: SetupState; lost: ReactNode; route: "hosted" | "own"; back: () => void; next: () => void; recheck: () => void }) {
  const steps = (route === "hosted" ? state.hosted?.steps : state.own?.steps) ?? [];
  const url = route === "hosted" ? state.hosted?.url : state.own?.url;
  const done = allDone(steps);
  const problem = firstProblem(steps);
  return (
    <Frame step={route === "hosted" ? "progress" : "own-progress"} route={route} title={done ? "Your panel is ready" : "Getting your panel ready"} back={back}>
      <Checklist steps={steps} />
      {problem?.problem && (
        <Banner tone="err" title={problem.problem.title}>
          {problem.problem.fix}
          {problem.problem.detail && <Details><code className="wa-break">{problem.problem.detail}</code></Details>}
        </Banner>
      )}
      {lost}
      {done ? (
        <>
          <p className="wa-lead">It opens at <a className="k-mono" href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>
          <Button kind="primary" onClick={next}>Next</Button>
        </>
      ) : (
        <>
          <p className="wa-note">{problem ? "It keeps trying by itself." : "This takes a minute or two. You can leave this page open."}</p>
          {problem && <Button onClick={recheck}>Check again</Button>}
        </>
      )}
    </Frame>
  );
}

// ------------------------------------------------------------------------------------------------ own address

function OwnStep({ state, back, next }: { state: SetupState; back: () => void; next: () => void }) {
  const [host, setHost] = useState(state.own?.host ?? "");
  const [portNo, setPort] = useState(state.own?.port ?? 443);
  const [challenge, setChallenge] = useState<"http-01" | "tls-alpn-01">(state.own?.challenge === "tls-alpn-01" ? "tls-alpn-01" : "http-01");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await setup.own(host.trim(), portNo, challenge);
      next();
    } catch (x) {
      setError(isApiError(x) && x.code === "reauth_required" ? "Confirm it's you in the box that opened, then press Next again." : say(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame step="own" route="own" title="Your own address" back={back}>
      <p className="wa-lead">The name must already point at this server.</p>
      <form className="wa-form" onSubmit={(e) => void submit(e)} noValidate>
        <TextField label="Web address" value={host} onChange={setHost} placeholder="panel.example.com" mono autoFocus spellCheck={false} />
        <Stepper label="Port" value={portNo} onChange={setPort} min={1} max={65535} presets={[{ value: 443, label: "443" }, { value: 8443, label: "8443" }]} hint="The port your router forwards." />
        <fieldset className="wa-plain wa-choices" aria-label="How Let's Encrypt checks your address">
          <legend className="k-label">How Let's Encrypt checks it</legend>
          <label className={"wa-choice" + (challenge === "http-01" ? " on" : "")}>
            <input type="radio" name="challenge" checked={challenge === "http-01"} onChange={() => setChallenge("http-01")} />
            <span className="wa-choice-text"><span className="wa-choice-title">Port 80 is open</span><span className="wa-choice-line">The usual way.</span></span>
          </label>
          <label className={"wa-choice" + (challenge === "tls-alpn-01" ? " on" : "")}>
            <input type="radio" name="challenge" checked={challenge === "tls-alpn-01"} onChange={() => setChallenge("tls-alpn-01")} />
            <span className="wa-choice-text"><span className="wa-choice-title">Port 443 reaches the panel</span><span className="wa-choice-line">When port 80 is blocked.</span></span>
          </label>
        </fieldset>
        {error && <Banner tone="err" title={error} />}
        <Button kind="primary" type="submit" busy={busy} disabled={!host.trim() || !(portNo >= 1 && portNo <= 65535)}>Next</Button>
        <p className="wa-fine">Going on accepts the <a href={LE_TERMS} target="_blank" rel="noopener noreferrer">Let's Encrypt terms</a>.</p>
      </form>
    </Frame>
  );
}

// ------------------------------------------------------------------------------------------------ the launcher

function LauncherStep({ state, back, next }: { state: SetupState; back: () => void; next: () => void }) {
  return (
    <Frame step="launcher" route="launcher" title="Use the Kiln Launcher" back={back}>
      <p className="wa-lead">In the Kiln Launcher, go to <strong>Servers</strong>, pick this server, and press <strong>Open web panel</strong>.</p>
      <Button kind="primary" onClick={next}>Next</Button>
      <Details>
        <p className="wa-note">The button needs Kiln {state.launcher} or newer. A server on another computer works through its SSH connection in the launcher.</p>
        {state.address && <p className="wa-note">On this computer, the panel is also at <span className="k-mono">{state.address}</span>.</p>}
      </Details>
    </Frame>
  );
}

