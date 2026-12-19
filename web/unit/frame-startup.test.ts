// kilnwarden#2 (YotaPower04): a custom page's start-up messages were dropped. The host answers nothing until the frame's
// first document has loaded (frameGuard, security review S6) and its listener is attached (after the module's
// description), and a page's script runs before its document's load event: its first kiln.query(...) and the bridge's own
// "ready" went nowhere. Now the frame's bridge holds the page's messages and sends "ready" until the host's first theme,
// and the host greets the frame with that theme as soon as it both listens and accepts the frame.
//
// These tests run the real frame bridge: the script the server puts in every custom page (ExtensionPages.cs, Bridge),
// read from the C# source (KW_EXTPAGES_CS names another copy, e.g. an older one, to see these tests fail on it).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { allowed, frameGuard, fromOurFrame, greeter, parseFrameMessage, rateLimiter, type FrameAllow } from "../src/ext/bridge";

const CS = process.env.KW_EXTPAGES_CS ?? resolve(import.meta.dir, "../../src/Kilnwarden.Core/Extensions/ExtensionPages.cs");
const BRIDGE = (() => {
  const m = /Bridge = """\r?\n([\s\S]*?)\r?\n""";/.exec(readFileSync(CS, "utf8"));
  if (!m) throw new Error(`no Bridge in ${CS}`);
  return m[1];
})();
const ORIGIN = "http://panel.test";

type Msg = Record<string, unknown>;
type Kiln = {
  module: string;
  ready: Promise<void>;
  call(action: string, args?: Msg): Promise<unknown>;
  query(query: string, params?: Msg): Promise<unknown>;
  subscribe(topic: string, fn: (payload: unknown) => void): () => void;
  onTheme(fn: (tokens: Record<string, string>) => void): void;
  resize(height: number): void;
};

type FrameEvent = { source: unknown; data: unknown; origin: string; isTrusted: boolean };

/** The bridge in a stand-in window: what it posts to its parent, a clock for its timers, and a way to send it messages.
 * `origin`: the panel's origin as the server writes it into __KWA__ (the browser's own form is ORIGIN). */
function frame(onPost: (m: Msg, target: string) => void = () => {}, origin = ORIGIN) {
  const posted: Msg[] = [];
  const parent = { postMessage(m: Msg, target: string) { posted.push(m); onPost(m, target); } };
  const listeners: ((e: FrameEvent) => void)[] = [];
  let now = 0;
  let nextId = 1;
  const timers: { at: number; id: number; fn: () => void }[] = [];
  const setTimer = (fn: () => void, ms: number) => { const id = nextId++; timers.push({ at: now + ms, id, fn }); return id; };
  const clearTimer = (id: number) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const style = new Map<string, string>();
  const document = { documentElement: { style: { setProperty: (k: string, v: string) => void style.set(k, v) } } };
  const win: { __KWA__: Msg; kiln?: Kiln } = { __KWA__: { module: "raids", origin } };
  const on = (type: string, fn: (e: FrameEvent) => void) => { if (type === "message") listeners.push(fn); };
  new Function("window", "parent", "addEventListener", "document", "setTimeout", "clearTimeout", BRIDGE)(win, parent, on, document, setTimer, clearTimer);
  return {
    kiln: win.kiln!,
    posted,
    style,
    /** a message event in the frame: one the browser delivered (isTrusted) from its parent at the panel's origin, unless
     * the event says otherwise (another source or origin, or one a page script made: isTrusted false) */
    deliver(data: unknown, source: unknown = parent, e: Partial<Omit<FrameEvent, "source" | "data">> = {}) {
      for (const l of listeners) l({ source, data, origin: ORIGIN, isTrusted: true, ...e });
    },
    /** moves the frame's clock on, running its timers in order */
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
    pending: () => timers.length,
  };
}

const readies = (posted: Msg[]) => posted.filter((m) => m.type === "ready").length;
const settled = async <T,>(p: Promise<T>) => {
  let done = false;
  void p.then(() => { done = true; }, () => { done = true; });
  await tick();
  return done;
};
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
/** How a promise has ended so far: "answered", its error's message, or "pending" (never `expect(p).rejects`, which in bun
 * blocks on a promise that never settles: the red check runs these tests on older bridges). Call it as the promise is
 * made, so a rejection is handled at once. */
const track = (p: Promise<unknown>) => {
  const t = { now: "pending" };
  void p.then(() => { t.now = "answered"; }, (e: Error) => { t.now = e.message; });
  return t;
};
const outcome = async (p: Promise<unknown>) => {
  const t = track(p);
  await tick();
  return t.now;
};

describe("the frame bridge's start-up handshake (kilnwarden#2)", () => {
  test("sends ready at once, to the panel's origin only", () => {
    const targets: string[] = [];
    const f = frame((_, t) => targets.push(t));
    expect(f.posted).toEqual([{ kwa: 1, type: "ready" }]);
    expect(targets).toEqual([ORIGIN]);
    expect(Object.isFrozen(f.kiln)).toBe(true);
    expect(f.kiln.module).toBe("raids");
  });

  test("holds the page's messages and sends ready again (0.1, 0.2, 0.4, 0.8 s, then every second) until the host's theme", async () => {
    const f = frame();
    const q = f.kiln.query("status", { n: 2 });
    f.kiln.subscribe("raid", () => {});
    f.kiln.resize(300);
    expect(f.posted.map((m) => m.type)).toEqual(["ready"]);
    f.advance(99);
    expect(readies(f.posted)).toBe(1);
    f.advance(1);
    expect(readies(f.posted)).toBe(2);
    f.advance(200);
    expect(readies(f.posted)).toBe(3);
    f.advance(400 + 800);
    expect(readies(f.posted)).toBe(5);
    f.advance(1000);
    expect(readies(f.posted)).toBe(6);
    f.advance(3000);
    expect(readies(f.posted)).toBe(9);
    expect(f.posted.every((m) => m.type === "ready")).toBe(true);
    expect(await settled(q)).toBe(false);
    expect(await settled(f.kiln.ready)).toBe(false);
  });

  test("ignores a theme that does not come from its parent", async () => {
    const f = frame();
    void f.kiln.query("status");
    f.deliver({ kwa: 1, type: "theme", tokens: { "--kwa-text": "#fff" } }, { notTheParent: true });
    expect(f.posted.map((m) => m.type)).toEqual(["ready"]);
    expect(f.style.size).toBe(0);
    expect(await settled(f.kiln.ready)).toBe(false);
    f.advance(100);
    expect(readies(f.posted)).toBe(2); // still asking
  });

  test("takes only what the browser delivered from the panel's origin: a page script cannot fake the theme or resolve kiln.ready", async () => {
    const f = frame();
    const q = f.kiln.query("status");
    const theme = { kwa: 1, type: "theme", tokens: { "--kwa-text": "#f00" } };
    f.deliver(theme, undefined, { isTrusted: false }); // window.dispatchEvent(new MessageEvent("message", { source: parent, ... }))
    f.deliver(theme, undefined, { origin: "http://evil.test" });
    f.deliver(theme, undefined, { origin: "null" });
    f.deliver({ kwa: 1, type: "result", id: 1, ok: true, result: "forged" }, undefined, { isTrusted: false });
    expect(f.style.size).toBe(0);
    expect(f.posted.map((m) => m.type)).toEqual(["ready"]);
    expect(await settled(f.kiln.ready)).toBe(false);
    expect(await settled(q)).toBe(false);
    f.deliver(theme); // the panel's own answer
    expect(await settled(f.kiln.ready)).toBe(true);
    expect(f.style.get("--kwa-text")).toBe("#f00");
    f.deliver({ kwa: 1, type: "result", id: 1, ok: true, result: "forged" }, undefined, { isTrusted: false });
    f.deliver({ kwa: 1, type: "result", id: 1, ok: true, result: "forged" }, undefined, { origin: "http://evil.test" });
    expect(await settled(q)).toBe(false);
    f.deliver({ kwa: 1, type: "result", id: 1, ok: true, result: "real" });
    expect(await q).toBe("real");
  });

  test("compares the panel's origin as the browser writes it (case, default port)", async () => {
    const targets: string[] = [];
    const f = frame((_, t) => targets.push(t), "http://Panel.TEST:80");
    expect(targets).toEqual(["http://Panel.TEST:80"]); // postMessage itself reads the target origin as a URL
    f.deliver({ kwa: 1, type: "theme", tokens: {} }); // the browser's form, http://panel.test
    expect(await settled(f.kiln.ready)).toBe(true);
  });

  test("holds at most 16 messages: a call or query past that fails at once, a subscription past it is not made, only the last resize is kept", async () => {
    const f = frame();
    f.kiln.resize(100);
    f.kiln.resize(200); // replaces the held resize
    const stop = f.kiln.subscribe("gone", () => {});
    stop(); // dropped again before the handshake: never sent
    stop(); // twice is still nothing
    const qs = Array.from({ length: 15 }, (_, i) => f.kiln.query("status", { i }));
    // 16 held (15 queries and the resize): the next query and call fail at once, nothing waits on them
    expect(await outcome(f.kiln.query("status", { i: 15 }))).toBe("too many messages before the panel answered (at most 16)");
    expect(await outcome(f.kiln.call("start"))).toBe("too many messages before the panel answered (at most 16)");
    const late: unknown[] = [];
    const noop = f.kiln.subscribe("late", (p) => late.push(p));
    noop();
    f.kiln.resize(300); // still fits: it takes the held resize's place
    expect(f.posted.map((m) => m.type)).toEqual(["ready"]);
    f.deliver({ kwa: 1, type: "theme", tokens: {} });
    const sent = f.posted.filter((m) => m.type !== "ready");
    expect(sent).toHaveLength(16);
    expect(sent.slice(0, 15).map((m) => [m.type, m.id])).toEqual(qs.map((_, i) => ["query", i + 1]));
    expect(sent[15]).toEqual({ kwa: 1, type: "resize", height: 300 });
    expect(sent.some((m) => m.topic !== undefined)).toBe(false);
    // the subscription that did not fit was not made: its events do not reach the page, and it can be made now
    f.deliver({ kwa: 1, type: "event", topic: "late", seq: 1, payload: "x" });
    expect(late).toEqual([]);
    f.kiln.subscribe("late", (p) => late.push(p));
    expect(f.posted.at(-1)).toEqual({ kwa: 1, type: "subscribe", topic: "late" });
    f.deliver({ kwa: 1, type: "event", topic: "late", seq: 2, payload: "y" });
    expect(late).toEqual(["y"]);
    // after the handshake nothing is held, so there is no cap
    for (let i = 0; i < 20; i++) void f.kiln.query("status");
    expect(f.posted.filter((m) => m.type === "query")).toHaveLength(35);
  });

  test("the first theme sends the held messages in order, applies the theme, resolves kiln.ready and stops the re-sends", async () => {
    const f = frame();
    const themes: Record<string, string>[] = [];
    f.kiln.onTheme((t) => themes.push(t));
    const q = f.kiln.query("status", { n: 2 });
    f.kiln.subscribe("raid", () => {});
    const c = f.kiln.call("start", { wave: 1 });
    f.advance(100);
    f.deliver({ kwa: 1, type: "theme", tokens: { "--kwa-text": "#eee", "not a var": "x", "--kwa-bg": 3 } });
    expect(f.posted.filter((m) => m.type !== "ready")).toEqual([
      { kwa: 1, id: 1, type: "query", query: "status", params: { n: 2 } },
      { kwa: 1, type: "subscribe", topic: "raid" },
      { kwa: 1, id: 2, type: "call", action: "start", args: { wave: 1 } },
    ]);
    expect([...f.style]).toEqual([["--kwa-text", "#eee"]]);
    expect(themes).toHaveLength(1);
    expect(await settled(f.kiln.ready)).toBe(true);
    expect(f.pending()).toBe(0);
    const before = f.posted.length;
    f.advance(10_000);
    expect(f.posted.length).toBe(before);

    // answers reach the promises that waited
    f.deliver({ kwa: 1, type: "result", id: 1, ok: true, result: { raids: 3 } });
    expect(await q).toEqual({ raids: 3 });
    f.deliver({ kwa: 1, type: "result", id: 2, ok: false, error: "not allowed" });
    await expect(c).rejects.toThrow("not allowed");

    // after the handshake messages go out at once, and a later theme (the host answering a late ready) sends nothing twice
    void f.kiln.query("later");
    expect(f.posted.at(-1)).toEqual({ kwa: 1, id: 3, type: "query", query: "later", params: {} });
    const n = f.posted.length;
    f.deliver({ kwa: 1, type: "theme", tokens: { "--kwa-text": "#ddd" } });
    expect(f.posted.length).toBe(n);
    expect(f.style.get("--kwa-text")).toBe("#ddd");
    expect(themes).toHaveLength(2);
  });
});

describe("greeter: the host greets once it listens and accepts the frame", () => {
  test("whichever comes last greets: the frame's load or the listener", () => {
    let greets = 0;
    const g = frameGuard();
    const h = greeter(g, () => greets++);
    h.listen(); // the description came first
    expect(greets).toBe(0);
    g.loaded();
    h.loaded();
    expect(greets).toBe(1);

    let greets2 = 0;
    const g2 = frameGuard();
    const h2 = greeter(g2, () => greets2++);
    g2.loaded();
    h2.loaded(); // the frame loaded first
    expect(greets2).toBe(0);
    h2.listen();
    expect(greets2).toBe(1);
  });

  test("a stopped listener does not greet, and a frame that navigated is never greeted", () => {
    let greets = 0;
    const g = frameGuard();
    const h = greeter(g, () => greets++);
    h.listen();
    h.stop();
    g.loaded();
    h.loaded();
    expect(greets).toBe(0);
    h.listen();
    expect(greets).toBe(1);
    g.loaded(); // a second document
    h.loaded();
    h.listen();
    expect(greets).toBe(1);
  });
});

/** The real bridge against a host built from the real host checks, wired the way ExtensionPage's CustomFrameOnce is:
 * frameGuard + greeter, and a listener (added once the module's description is in) that takes a message only from the
 * frame's window with origin "null", while the guard accepts it, within the rate limit and the allow-list. Messages go
 * both ways asynchronously, as postMessage does. */
function hosted(allow: FrameAllow, answers: Record<string, unknown>, greets = true) {
  const frameWindow = {};
  let listener: ((e: { source: unknown; origin: string; data: unknown }) => void) | null = null; // the host's: from the frame, "null"
  const dropped: unknown[] = [];
  const handled: string[] = [];
  const f = frame((m) => queueMicrotask(() => {
    if (listener) listener({ source: frameWindow, origin: "null", data: m });
    else dropped.push(m);
  }));
  const guard = frameGuard();
  const reply = (m: Msg) => { if (guard.accepts()) queueMicrotask(() => f.deliver({ kwa: 1, ...m })); };
  const hello = greeter(guard, () => { if (greets) reply({ type: "theme", tokens: { "--kwa-text": "#eee" } }); });
  return {
    f,
    dropped,
    handled,
    /** the module's description arrived: CustomFrameOnce's effect attaches its listener */
    listen() {
      const limit = rateLimiter();
      listener = (e) => {
        if (!fromOurFrame(e, frameWindow) || !guard.accepts() || !limit()) return void dropped.push(e.data);
        const req = parseFrameMessage(e.data);
        if ("refused" in req) return;
        handled.push(req.type);
        if (!allowed(req, allow)) {
          if ("id" in req) reply({ type: "result", id: req.id, ok: false, error: "not allowed" });
          return;
        }
        if (req.type === "query") reply({ type: "result", id: req.id, ok: true, result: answers[req.query] ?? null });
        if (req.type === "ready") reply({ type: "theme", tokens: { "--kwa-text": "#eee" } });
      };
      hello.listen();
    },
    /** the iframe's load event: CustomFrameOnce's onLoad */
    load() {
      guard.loaded();
      if (guard.navigated()) return;
      hello.loaded();
    },
  };
}

const allowStatus: FrameAllow = { actions: new Set(), queries: new Set(["status"]), topics: new Set() };

describe("a page's first query at start-up is answered (kilnwarden#2, the issue's own page)", () => {
  test("the frame loads, then the module's description comes in", async () => {
    const h = hosted(allowStatus, { status: { raids: 3 } });
    const first = h.f.kiln.query("status"); // the page's script runs before its document's load event
    await tick();
    h.load();
    h.f.advance(300); // two more readies: no listener yet
    await tick();
    expect(h.dropped.every((m) => (m as Msg).type === "ready")).toBe(true);
    h.listen(); // the description arrived: the host greets at once
    await tick();
    expect(await first).toEqual({ raids: 3 });
    expect(h.f.style.get("--kwa-text")).toBe("#eee");
    expect(await settled(h.f.kiln.ready)).toBe(true);
    expect(h.handled.filter((t) => t === "query")).toHaveLength(1);
  });

  test("the description comes in, then the frame loads", async () => {
    const h = hosted(allowStatus, { status: "ok" });
    h.listen();
    const first = h.f.kiln.query("status");
    await tick();
    expect(h.handled).toEqual([]); // the guard takes nothing before the frame's load
    h.load(); // the host greets at once
    await tick();
    expect(await first).toBe("ok");
  });

  test("without the host's greeting, the frame's next ready gets the theme", async () => {
    const h = hosted(allowStatus, { status: 1 }, false);
    const first = h.f.kiln.query("status");
    await tick();
    h.listen();
    h.load();
    await tick();
    expect(await settled(first)).toBe(false); // nobody has answered a ready yet
    h.f.advance(100); // the bridge asks again; the host answers it with the theme
    await tick();
    expect(await first).toBe(1);
  });

  test("the checks still hold: a query the module did not declare is refused, a frame that navigated gets nothing", async () => {
    const h = hosted(allowStatus, { secret: "no" });
    h.load();
    h.listen();
    await tick();
    await expect(h.f.kiln.query("secret")).rejects.toThrow("not allowed");

    const n = hosted(allowStatus, { status: 1 });
    const q = n.f.kiln.query("status");
    n.load();
    n.load(); // its first document navigated away: the panel stops answering (security review S6)
    n.listen();
    n.f.advance(5000);
    await tick();
    await tick();
    expect(await settled(q)).toBe(false);
    expect(await settled(n.f.kiln.ready)).toBe(false);
    expect(n.handled).toEqual([]);
  });

  test("a burst at start-up: 16 held and all answered, the rest refused at once; the host's rate limit still holds after", async () => {
    const h = hosted(allowStatus, { status: 1 });
    const qs = Array.from({ length: 30 }, () => track(h.f.kiln.query("status")));
    h.load();
    h.listen();
    await tick();
    await tick();
    const results = qs.map((q) => q.now);
    expect(results.filter((r) => r === "answered")).toHaveLength(16); // within the host's 20 a second: none lost
    expect(results.filter((r) => /too many messages/.test(r))).toHaveLength(14);
    expect(h.handled.filter((t) => t === "query")).toHaveLength(16);
    // after the handshake a page's own burst meets the host's limit, as before 0.3.4
    const burst = Array.from({ length: 30 }, () => h.f.kiln.query("status"));
    await tick();
    await tick();
    const done = (await Promise.all(burst.map((q) => settled(q)))).filter(Boolean).length;
    expect(done).toBeLessThan(30);
    expect(h.handled.filter((t) => t === "query").length).toBeLessThanOrEqual(36);
  });
});
