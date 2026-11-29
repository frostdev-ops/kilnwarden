// The web app's entry: the admin pages' transport (KAP/1 over the panel's signed-in WebSocket), the session, the app.
import { configureAdmin, createWebSocketTransport, setProtectFeaturesShown } from "@kiln/admin-ui";
import "@kiln/admin-ui/style.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { session, useSession } from "./app/context";
import { kapUrl, trackingWebSocket } from "./api/kapSocket";
import { App } from "./App";
import { useMapArtStatus, useMapNoArt } from "./pages/MapArt";
import { usePlayerActivity } from "./pages/playerActivityHost";
import "./app.css";
import "./hearth.css";

// the map art and catalogs: the owner's copy of the launcher's admin assets, served by the panel (MapAssetsComponent);
// its state as the Map page reads it (0.1.3: a panel never prepares art, so the page never says "Preparing…"), and the
// map's words without it (0.1.8: the panel's own notice above the map says how to add it). The user's own player: the
// account's linked Steam sign-in (0.1.8: the map's "Teleport me here").
const useSelfSteamId = () => useSession((s) => s.me?.steamId ?? null);
// kind: the admin deck-out (server stats, the combat tally, the players' session view, spawners, teams...) is Kilnwarden's
// alone: the pages show it only for a host that says so (owner 2026-11-29). usePlayerActivity: the Players page joins this
// panel's own activity log (0.2.0).
const HOST = { kind: "kilnwarden" as const, assetsRoot: () => "/api/core/map-assets/", useArtStatus: useMapArtStatus, useMapNoArt, useSelfSteamId, usePlayerActivity };

// the Zones page's kinds, safe and arena zones and base zones (lane B4's fields) are shown only where the host asks: ours does
setProtectFeaturesShown(true);

const transport = createWebSocketTransport({
    url: () => kapUrl(),
    WebSocket: trackingWebSocket((code, reason) => void session.getState().socketClosed(code, reason), undefined, () => void session.getState().authSignal("reauth")),
});
// A new identity/session must never inherit the previous user's socket, state or command permissions.
let identity = "";
session.subscribe(s => {
  const next = s.phase === "signedIn" && !s.me?.restriction ? `${s.me!.session.handle}:${s.signIns}:${s.me!.roles.join(",")}` : "";
  if (next === identity) return;
  identity = next;
  configureAdmin({ transport: next ? transport : null, host: HOST });
});
configureAdmin({ transport: null, host: HOST });

void session.getState().boot();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
