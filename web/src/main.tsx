// The web app's entry: the admin pages' transport (KAP/1 over the panel's signed-in WebSocket), the session, the app.
import { configureAdmin, createWebSocketTransport, setProtectFeaturesShown } from "@kiln/admin-ui";
import "@kiln/admin-ui/style.css";
import { Flame } from "lucide-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { session, useSession } from "./app/context";
import { reloadGameArt } from "./app/gameArt";
import { clearGameArt, gameNamesSeam, hostCreatureIconsRoot, hostItemIconsRoot, hostMapArtRoot, hostMapFinderIconsRoot, hostMapFinderRoot } from "./api/gameArt";
import { kapUrl, trackingWebSocket } from "./api/kapSocket";
import { App } from "./App";
import { useMapArtStatus, useMapNoArt } from "./pages/MapArt";
import { usePlayerActivity } from "./pages/playerActivityHost";
import { creatureBrowse, mapSpotItems } from "./seams/api";
import "./theme/index.css";

// the map art and catalogs: the owner's copy of the launcher's admin assets, served by the panel (MapAssetsComponent);
// its state as the Map page reads it (0.1.3: a panel never prepares art, so the page never says "Preparing…"), and the
// map's words without it (0.1.8: the panel's own notice above the map says how to add it). The user's own player: the
// account's linked Steam sign-in (0.1.8: the map's "Teleport me here").
const useSelfSteamId = () => useSession((s) => s.me?.steamId ?? null);
// kind: the admin deck-out (server stats, the combat tally, the players' session view, spawners, teams...) is Kilnwarden's
// alone: the pages show it only for a host that says so (owner 2026-11-29). usePlayerActivity: the Players page joins this
// panel's own activity log (0.2.0).
// 0.2.1: the game's item icons, creature pictures and names from Kiln's asset API where the panel's owner allows it
// (settings.json gameArt; api/gameArt.ts): itemIconsRoot and creatureIconsRoot for the pickers, and gameNames (set at
// every sign-in below) for the pages that name items (an @kiln/admin-ui without a seam ignores it).
// 0.2.7 (Kiln 0.2.0-dev.32.17's seams): creatureBrowse, the panel's creature browser behind every creature picker's
// "Browse" button, and mapSpotItems, "Place a Flame Altar here…" in the map's "This spot" menu (seams/api.ts; what they
// open is drawn by <SeamHosts /> in the admin frame).
// 0.3.5 (Kiln 0.2.0-dev.33.18's seams, behind the same gameArt setting): mapFinderRoot and mapFinderIconsRoot, the Map's
// Find & filter from the asset API where the panel has no copy of the finder's data, and mapArtRoot, the map art at the
// server's own data build (its .kfc) where the panel has none (api/gameArt.ts; MapArt.tsx hides the panel's "no map art"
// notice while the page draws it).
const altarIcon = <Flame size={18} aria-hidden />;
const HOST = {
  kind: "kilnwarden" as const, assetsRoot: () => "/api/core/map-assets/", useArtStatus: useMapArtStatus, useMapNoArt, useSelfSteamId, usePlayerActivity,
  itemIconsRoot: hostItemIconsRoot, creatureIconsRoot: hostCreatureIconsRoot,
  mapFinderRoot: hostMapFinderRoot, mapFinderIconsRoot: hostMapFinderIconsRoot, mapArtRoot: hostMapArtRoot,
  creatureBrowse, mapSpotItems: (spot: Parameters<typeof mapSpotItems>[0]) => mapSpotItems(spot, altarIcon),
};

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
  if (next) void reloadGameArt();
  else clearGameArt();
  // a new names seam per sign-in: the admin pages ask a seam once per language and keep its answer while it is the
  // same function, so an answer from before this sign-in (none while signed out) is asked again
  const host = { ...HOST, gameNames: gameNamesSeam() };
  configureAdmin({ transport: next ? transport : null, host });
});
configureAdmin({ transport: null, host: HOST });

void session.getState().boot();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
