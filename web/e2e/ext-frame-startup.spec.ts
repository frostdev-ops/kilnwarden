// kilnwarden#2 (YotaPower04) in a real browser: a custom page whose script asks for data as soon as it runs gets its answer,
// and its theme, though the panel only starts answering after the frame's load event and a while later (its listener
// waits for the module's description). The frame is the real bridge from ExtensionPages.cs in a sandboxed iframe (an
// opaque "null" origin, as the panel serves it); the host here does what ExtensionPage's CustomFrameOnce does at start-up
// (answers only the frame's window, only after its first load, greets with the theme once it listens and the frame has
// loaded). Needs nothing from the dev hosts: both documents are served by page.route.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CS = process.env.KW_EXTPAGES_CS ?? resolve('../src/Kilnwarden.Core/Extensions/ExtensionPages.cs');
const BRIDGE = /Bridge = """\r?\n([\s\S]*?)\r?\n""";/.exec(readFileSync(CS, 'utf8'))![1];
const ORIGIN = 'http://kw-frame.test';

// the issue's page: one query at start-up, nothing else
const PAGE = `kiln.query("status").then(r => { document.body.dataset.answer = JSON.stringify(r); });
kiln.ready.then(() => { document.body.dataset.ready = getComputedStyle(document.documentElement).getPropertyValue("--kwa-text").trim(); });`;

// a page that tries to answer itself: a made-up theme "from the parent" before the panel answers (kiln.ready must wait for
// the panel's own theme), and a made-up result for its first query
const FORGER = `${PAGE}
const fake = (data) => window.dispatchEvent(new MessageEvent("message", { data, source: parent, origin: ${JSON.stringify(ORIGIN)} }));
fake({ kwa: 1, type: "theme", tokens: { "--kwa-text": "rgb(9, 9, 9)" } });
fake({ kwa: 1, type: "result", id: 1, ok: true, result: "forged" });
document.body.dataset.faked = "1";`;

const frameHtml = (script: string) => `<!doctype html><html><head><meta charset="utf-8">
<script>window.__KWA__=${JSON.stringify({ module: 'raids', origin: ORIGIN })};${BRIDGE}</script>
<script type="module">${script}</script></head><body></body></html>`;

const HOST = `<!doctype html><html><body><iframe id="f" sandbox="allow-scripts" src="/frame"></iframe><script>
const f = document.getElementById("f");
const seen = [];
let loads = 0, listening = false;
const accepts = () => loads === 1;
const theme = { "--kwa-text": "rgb(1, 2, 3)" };
const reply = m => { if (accepts()) f.contentWindow.postMessage(Object.assign({ kwa: 1 }, m), "*"); };
const greet = () => { if (listening && accepts()) reply({ type: "theme", tokens: theme }); };
f.addEventListener("load", () => { loads++; window.loadedAt = performance.now(); greet(); });
addEventListener("message", e => {
  if (!listening || e.source !== f.contentWindow || e.origin !== "null" || !accepts()) return;
  const m = e.data;
  seen.push(m.type);
  if (m.type === "query") reply({ type: "result", id: m.id, ok: true, result: { raids: 3, query: m.query } });
  if (m.type === "ready") reply({ type: "theme", tokens: theme });
});
window.seen = seen;
window.listen = () => { listening = true; greet(); };
if (location.search === "?early") window.listen();
</script></body></html>`;

async function serve(page: Page, script = PAGE) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/host') return route.fulfill({ contentType: 'text/html', body: HOST });
    if (path === '/frame') return route.fulfill({ contentType: 'text/html', body: frameHtml(script), headers: { 'Content-Security-Policy': 'sandbox allow-scripts' } });
    return route.fulfill({ status: 404, body: '' });
  });
}

test.describe('custom page start-up (kilnwarden#2)', () => {
  test('the first query is answered when the panel starts listening after the frame loaded', async ({ page }) => {
    await serve(page);
    await page.goto(`${ORIGIN}/host`);
    await page.waitForFunction(() => (window as unknown as { loadedAt?: number }).loadedAt !== undefined);
    await page.waitForTimeout(700); // the module's description is slow: the frame's first readies go unanswered
    const body = page.frameLocator('#f').locator('body');
    await expect(body).not.toHaveAttribute('data-answer', /./);
    await page.evaluate(() => (window as unknown as { listen: () => void }).listen());
    await expect(body).toHaveAttribute('data-answer', JSON.stringify({ raids: 3, query: 'status' }));
    await expect(body).toHaveAttribute('data-ready', 'rgb(1, 2, 3)');
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect(seen.filter((t) => t === 'query')).toHaveLength(1);
  });

  test('a page cannot answer itself: a made-up theme or result does not resolve kiln.ready or its query', async ({ page }) => {
    await serve(page, FORGER);
    await page.goto(`${ORIGIN}/host`);
    await page.waitForFunction(() => (window as unknown as { loadedAt?: number }).loadedAt !== undefined);
    const body = page.frameLocator('#f').locator('body');
    await expect(body).toHaveAttribute('data-faked', '1');
    await page.waitForTimeout(300);
    await expect(body).not.toHaveAttribute('data-ready', /./);
    await expect(body).not.toHaveAttribute('data-answer', /./);
    await page.evaluate(() => (window as unknown as { listen: () => void }).listen());
    await expect(body).toHaveAttribute('data-answer', JSON.stringify({ raids: 3, query: 'status' }));
    await expect(body).toHaveAttribute('data-ready', 'rgb(1, 2, 3)');
  });

  test('the first query is answered when the panel listens before the frame loads', async ({ page }) => {
    await serve(page);
    await page.goto(`${ORIGIN}/host?early`);
    const body = page.frameLocator('#f').locator('body');
    await expect(body).toHaveAttribute('data-answer', JSON.stringify({ raids: 3, query: 'status' }));
    await expect(body).toHaveAttribute('data-ready', 'rgb(1, 2, 3)');
  });
});
