// The web app's build: dist/ = index.html + assets/<name>-<hash>.{js,css,woff2,...} (the mod's StaticFiles serves
// assets/ as immutable and revalidates the rest), then scripts/postbuild.ts checks it against the panel's CSP and writes
// the brotli files. @kiln/admin-ui is the vendored build in vendor/admin-ui (scripts/refresh-admin-ui.sh).
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { inlineFonts } from "./build/inlineFonts.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const edition = process.env.VITE_KW_EDITION ?? "github";
if (edition !== "github" && edition !== "nexus") throw new Error("VITE_KW_EDITION must be github or nexus");

export default defineConfig({
  root: here,
  base: "/",
  // Keep the launcher's display face for the map's Original place names. The panel uses its own UI/label face.
  // 0.3.4: "Kiln Fraunces" is the launcher's Hearth Dusk display face; @kiln/admin-ui declares it (theme/fonts.css) but
  // the look that names it (theme/newLook.css, data-look="new") is not in the package, so nothing uses it here.
  define: { "import.meta.env.VITE_KW_EDITION": JSON.stringify(edition) },
  plugins: [react(), inlineFonts({ drop: ["Alegreya Sans", "Alegreya Sans SC", "Kiln Fraunces"] }), {
    name: "kilnwarden-edition",
    generateBundle() { this.emitFile({ type: "asset", fileName: "edition.txt", source: edition }); },
  }],
  resolve: {
    alias: [
      { find: /^@kiln\/admin-ui\/style\.css$/, replacement: `${here}vendor/admin-ui/dist/admin-ui.css` },
      { find: /^@kiln\/admin-ui$/, replacement: `${here}vendor/admin-ui/dist/admin-ui.js` },
    ],
    // one React, one router, one query client for the app and the vendored pages
    dedupe: ["react", "react-dom", "react-router-dom", "@tanstack/react-query", "zustand"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsDir: "assets",
    target: "es2022",
    sourcemap: false,
    // never inline assets as data: URLs (fonts must be files under the CSP; images may be, but files cache better)
    assetsInlineLimit: 0,
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("vendor/admin-ui") || id.includes("node_modules/leaflet")) return "admin-ui";
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler") || id.includes("node_modules/@tanstack") || id.includes("node_modules/react-router")) return "react";
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5191,
    strictPort: true,
    // dev only: the API and the KAP socket from a running host (tools/devhost) on KWA_DEV_API
    proxy: process.env.KWA_DEV_API ? { "/api": { target: process.env.KWA_DEV_API, ws: true, changeOrigin: false } } : undefined,
  },
});
