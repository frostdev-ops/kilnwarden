// The vendored admin-ui stylesheet carries its fonts as data: URLs (vite's library mode inlines every asset). The
// panel's CSP allows fonts from 'self' only (font-src 'self', no data:), so this plugin turns each inlined font back into
// a hashed file next to the stylesheet (assets/font-<hash>.woff2) and points the url() at it. Pure function for the
// unit test; the plugin applies it to every CSS asset of the bundle.
import { createHash } from "node:crypto";
import type { Plugin } from "vite";

const FONT_DATA = /url\(\s*(["']?)data:(font\/(?:woff2|woff|ttf|otf)|application\/(?:font-woff2?|x-font-ttf|x-font-woff));base64,([A-Za-z0-9+/=]+)\1\s*\)/g;

const EXT: Record<string, string> = {
  "font/woff2": "woff2", "font/woff": "woff", "font/ttf": "ttf", "font/otf": "otf",
  "application/font-woff2": "woff2", "application/font-woff": "woff", "application/x-font-ttf": "ttf", "application/x-font-woff": "woff",
};

export interface ExtractedFont {
  fileName: string;
  bytes: Uint8Array;
}

/** Replaces every inlined font in `css` with url(<prefix><file>); returns the new CSS and the files to write. */
export function extractInlineFonts(css: string, prefix = ""): { css: string; fonts: ExtractedFont[] } {
  const fonts = new Map<string, ExtractedFont>();
  const out = css.replace(FONT_DATA, (_m, _q, mime: string, b64: string) => {
    const bytes = Uint8Array.from(Buffer.from(b64, "base64"));
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const fileName = `font-${hash}.${EXT[mime] ?? "bin"}`;
    fonts.set(fileName, { fileName, bytes });
    return `url(${prefix}${fileName})`;
  });
  return { css: out, fonts: [...fonts.values()] };
}

/** `css` without the @font-face rules of `families` (exact names, quoted or not), and how many rules went. The
 * panel's theme replaces the launcher's UI/label faces (src/theme/tokens.css). The display face is kept for the map's
 * Original place names; unused families add no files to the mod. The vendored stylesheet itself is not touched. */
export function dropFontFaces(css: string, families: readonly string[]): { css: string; dropped: number } {
  const want = new Set(families.map((f) => f.toLowerCase()));
  let dropped = 0;
  const out = css.replace(/@font-face\s*\{[^}]*\}/g, (rule) => {
    const m = /font-family\s*:\s*(["']?)([^;"'}]+)\1\s*[;}]/i.exec(rule);
    if (!m || !want.has(m[2].trim().toLowerCase())) return rule;
    dropped++;
    return "";
  });
  return { css: out, dropped };
}

export function inlineFonts(opts: { drop?: readonly string[] } = {}): Plugin {
  return {
    name: "kwa-inline-fonts",
    apply: "build",
    generateBundle(_opts, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !asset.fileName.endsWith(".css")) continue;
        let text = typeof asset.source === "string" ? asset.source : new TextDecoder().decode(asset.source);
        if (opts.drop?.length) {
          const kept = dropFontFaces(text, opts.drop);
          if (kept.dropped) {
            text = kept.css;
            asset.source = text;
          }
        }
        const { css, fonts } = extractInlineFonts(text);
        if (fonts.length === 0) continue;
        const dir = asset.fileName.includes("/") ? asset.fileName.slice(0, asset.fileName.lastIndexOf("/") + 1) : "";
        for (const f of fonts) {
          if (!bundle[dir + f.fileName]) this.emitFile({ type: "asset", fileName: dir + f.fileName, source: f.bytes });
        }
        asset.source = css;
      }
    },
  };
}
