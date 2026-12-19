// The notice above the Map page when the server has no map art (0.1.3; its words and the fix are MapArt.tsx's), and the
// wrapper's hook that hides the admin pages' own banner while it shows. 0.3.5: with the asset API on, the notice stays
// away while the Map page draws its hosted map art (AdminHost.mapArtRoot, at this server's data build), as
// @kiln/admin-ui's useMapArtShown says. Only App.tsx imports this file: MapArt.tsx, which the unit tests load through
// Settings.tsx, keeps no runtime import of @kiln/admin-ui (Bun knows its alias only as types).
import { useMapArtShown } from "@kiln/admin-ui";
import { useLocation } from "react-router-dom";
import { useStore } from "zustand";
import { gameArt, usableBase } from "../api/gameArt";
import { Banner } from "../ui/kit";
import { MAP_PATH, MapArtFix, NO_ART_BODY, hostedArtHidesNotice, useMapArt } from "./MapArt";

/** With the asset API on, the Map page draws its hosted map art (or is still asking): no "no map art" notice then. It
 *  comes back when the page has none (nothing hosted, or the API did not answer: the page offers Retry). */
function useHostedArt(): boolean {
  const on = useStore(gameArt, (s) => !!usableBase(s.cfg));
  const shown = useMapArtShown();
  return hostedArtHidesNotice(on, shown);
}

/** Above the Map page when the server has no map art (only there), unless the page draws the hosted art. */
export function MapArtNotice() {
  const loc = useLocation();
  const onMap = loc.pathname === MAP_PATH;
  const q = useMapArt(onMap);
  const d = q.data;
  const hosted = useHostedArt();
  if (!onMap || !d || d.present || hosted) return null;
  return (
    <div className="wa-map-note" data-testid="map-art-note">
      <Banner tone="info" title="This server has no map art yet">
        {NO_ART_BODY}
        <MapArtFix status={d} />
      </Banner>
    </div>
  );
}

/** Whether the Map page shows the notice (the wrapper hides the admin pages' own banner then). */
export function useNoMapArt(): boolean {
  const loc = useLocation();
  const onMap = loc.pathname === MAP_PATH;
  const q = useMapArt(onMap);
  const hosted = useHostedArt();
  return onMap && !!q.data && !q.data.present && !hosted;
}
