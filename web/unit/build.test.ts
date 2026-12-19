import { describe, expect, test } from "bun:test";
import { dropFontFaces, extractInlineFonts } from "../build/inlineFonts";
import { checkDist } from "../scripts/distRules";

describe("inline fonts", () => {
  test("data: fonts become hashed files next to the stylesheet", () => {
    const b64 = Buffer.from("wOF2-fake-font").toString("base64");
    const css = `@font-face{font-family:A;src:url(data:font/woff2;base64,${b64}) format("woff2")}@font-face{font-family:B;src:url("data:font/woff2;base64,${b64}")}.x{background:url(data:image/png;base64,iVBOR)}`;
    const { css: out, fonts } = extractInlineFonts(css);
    expect(fonts.length).toBe(1);
    expect(fonts[0].fileName).toMatch(/^font-[0-9a-f]{12}\.woff2$/);
    expect(Buffer.from(fonts[0].bytes).toString()).toBe("wOF2-fake-font");
    expect(out).not.toContain("data:font");
    expect(out).toContain(`url(${fonts[0].fileName}) format("woff2")`);
    expect(out).toContain("data:image/png");
  });
});

describe("unused font faces", () => {
  test("the named families' @font-face rules go, the others and every other rule stay", () => {
    const css = `:root{--a:1}@font-face{font-family:Grenze Gotisch;src:url(data:font/woff2;base64,AAAA)format("woff2");font-weight:600 700}@font-face{font-family:"Alegreya Sans";src:url(a.woff2)}`
      + `@font-face{font-family:Alegreya Sans SC;src:url(b.woff2)}@font-face{font-family:Inconsolata;src:url(c.woff2)}@font-face{font-family:'Instrument Sans Variable';src:url(d.woff2)}.k-d{font-family:var(--k-font-display)}`;
    const { css: out, dropped } = dropFontFaces(css, ["Grenze Gotisch", "Alegreya Sans", "Alegreya Sans SC"]);
    expect(dropped).toBe(3);
    expect(out).toBe(`:root{--a:1}@font-face{font-family:Inconsolata;src:url(c.woff2)}@font-face{font-family:'Instrument Sans Variable';src:url(d.woff2)}.k-d{font-family:var(--k-font-display)}`);
  });

  test("a family is matched by its whole name, whatever its case", () => {
    const css = `@font-face{font-family:Alegreya Sans SC;src:url(b.woff2)}@font-face{font-family:alegreya sans;src:url(a.woff2)}`;
    expect(dropFontFaces(css, ["Alegreya Sans"])).toEqual({ css: `@font-face{font-family:Alegreya Sans SC;src:url(b.woff2)}`, dropped: 1 });
    expect(dropFontFaces(css, [])).toEqual({ css, dropped: 0 });
  });

  test("the vendored stylesheet keeps the map's display and mono faces while unused UI/label faces go", () => {
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    const { resolve } = require("node:path") as typeof import("node:path");
    const css = readFileSync(resolve(import.meta.dir, "../vendor/admin-ui/dist/admin-ui.css"), "utf8");
    const families = [...css.matchAll(/@font-face\s*\{\s*font-family\s*:\s*["']?([^;"'}]+)/g)].map((m) => m[1].trim());
    expect([...new Set(families)].sort()).toEqual(["Alegreya Sans", "Alegreya Sans SC", "Grenze Gotisch", "Inconsolata", "Kiln Fraunces"]);
    // 0.3.4 (Kiln 0.2.0-dev.33.17): Kiln Fraunces is declared, but only the launcher's Hearth Dusk look names it, and
    // that look is not in the package: nothing in the vendored stylesheet or script uses it (vite.config.ts drops it)
    expect(css.split("Kiln Fraunces").length - 1).toBe(1);
    const { css: out, dropped } = dropFontFaces(css, ["Alegreya Sans", "Alegreya Sans SC", "Kiln Fraunces"]);
    expect(dropped).toBe(7);
    expect(out.includes("Kiln Fraunces")).toBe(false);
    expect(out.includes("font-family:Inconsolata")).toBe(true);
    expect(out.includes("font-family:Grenze Gotisch")).toBe(true);
    expect(extractInlineFonts(out).fonts).toHaveLength(2);
    // The dropped UI/label families remain only in the upstream tokens that the panel's theme overrides.
    expect(/font-family\s*:\s*["']?Alegreya Sans/.test(out)).toBe(false);
  });
});

describe("dist rules", () => {
  const ok = [
    { path: "index.html", text: '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-AbCdEf12.js"></script><link rel="stylesheet" href="/assets/index-AbCdEf12.css"></head><body><div id="root"></div></body></html>' },
    { path: "assets/index-AbCdEf12.js", text: "console.log(1)" },
    { path: "assets/index-AbCdEf12.css", text: "@font-face{src:url(font-0123456789ab.woff2)} .a{background:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E\")}" },
    { path: "assets/font-0123456789ab.woff2", text: null },
    { path: "favicon.svg", text: "<svg/>" },
  ];

  test("a good build passes", () => expect(checkDist(ok)).toEqual([]));

  test("inline scripts, styles, handlers, CDNs, data fonts and unhashed assets fail", () => {
    const bad = [
      { path: "index.html", text: '<script>alert(1)</script><style>a{}</style><div style="x" onclick="y"></div><script src="https://cdn.example/x.js"></script>' },
      { path: "assets/app.js", text: "" },
      { path: "assets/x-AbCdEf12.css", text: "@import url(https://fonts.example/css);@font-face{src:url(data:font/woff2;base64,AAAA)} .b{background:url(//cdn.example/i.png)}" },
    ];
    const p = checkDist(bad).join("\n");
    for (const s of ["inline script", "a style element", "a style attribute", "event handler", "loads https://cdn.example/x.js", "content hash", "data: font", "imports https://fonts.example/css", "loads //cdn.example/i.png"])
      expect(p).toContain(s);
  });
});

test('vendored built admin-ui matches its recorded upstream SHA and file hashes', async () => {
  const { createHash } = await import('node:crypto');
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const dir = resolve(import.meta.dir, '../vendor/admin-ui');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'VENDOR.json'), 'utf8')) as { kilnCommit: string; built: string; files: Record<string, string> };
  expect(manifest.kilnCommit).toMatch(/^[a-f0-9]{40}$/);
  expect(manifest.built).toBe('bun run build:admin-ui (launcher/)');
  for (const [path, hash] of Object.entries(manifest.files)) {
    expect(path).not.toMatch(/\.map$/);
    expect(createHash('sha256').update(readFileSync(resolve(dir, path))).digest('hex')).toBe(hash);
  }
});

test('the patches applied to the admin pages before their build are in the repo, as VENDOR.json hashed them, and name their Kiln commit', async () => {
  // web/scripts/refresh-admin-ui.sh --export <kiln> <commit> --patch <file>: the bundle is rebuilt from the commit and these
  const { createHash } = await import('node:crypto');
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const web = resolve(import.meta.dir, '..');
  const manifest = JSON.parse(readFileSync(resolve(web, 'vendor/admin-ui/VENDOR.json'), 'utf8')) as { kilnCommit: string; patches?: { file: string; sha256: string }[] };
  // (0.2.4: none; Kiln 0.2.0-dev.32.2 has 0.2.3's heal default itself, so admin-ui-heal-default.patch went.) 0.2.7: none;
  // dev32/rel3217 has the host seams and the uncapped creature forms merged (the interim lane patches went)
  expect(manifest.patches?.map((p) => p.file) ?? []).toEqual([]);
  for (const p of manifest.patches ?? []) {
    expect(p.file).toMatch(/^scripts\/admin-ui-[a-z0-9-]+\.patch$/);
    const text = readFileSync(resolve(web, p.file));
    expect(createHash('sha256').update(text).digest('hex')).toBe(p.sha256);
    expect(text.toString('utf8')).toContain(manifest.kilnCommit);
  }
});
