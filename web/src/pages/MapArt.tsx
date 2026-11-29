// The map art (0.1.3): the terrain behind the Map page is the game's own art, which the panel never ships. When the
// server has none, the Map page says so plainly with the one action that fixes it: where the Kiln Launcher runs on this
// same computer and has made its copy, one button copies it here (the server reads only the launcher's fixed folder);
// otherwise the steps, behind Details. 0.1.8 (AlphaNovaLight): the notice read as if a button made the art; it says that
// Kiln's launcher makes it by itself, in its data folder's admin-assets (crates/kiln-manage/src/gameart/map.rs writes
// <data>/admin-assets/map/; the data root is %LOCALAPPDATA%\Kiln, ~/.local/share/kiln, or where Settings moved it), and
// where to copy it. The admin pages' own banner never says "Preparing…" here: the panel prepares
// nothing, so the art's state it reports says it cannot make art (useMapArtStatus).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { useSession } from "../app/context";
import { panel } from "../app/panel";
import { SERVER_ID } from "../api/kapSocket";
import type { MapAssetsStatus } from "../api/panel";
import { Banner, Button, explain } from "../ui/kit";

export const MAP_ART_KEY = ["map-assets"];
export const MAP_PATH = `/servers/${SERVER_ID}/admin/map`;

/** The map art's status, polled while a copy runs. */
export function useMapArt(enabled = true) {
  return useQuery({
    queryKey: MAP_ART_KEY, queryFn: panel.mapAssets, enabled, staleTime: 30_000,
    refetchInterval: (q) => (q.state.data?.copy?.state === "copying" ? 1000 : false),
  });
}

/** The admin pages' host hook (main.tsx): the art's state as the Map page reads it. `canExtract: false` always (a
 * panel makes no art), so its banner never says "Preparing map art…"; `extracted` changes when a copy lands, so the
 * map looks for its tiles again. */
export function useMapArtStatus() {
  const q = useMapArt();
  const d = q.data;
  return d ? { map: d.present, extracted: d.present ? `panel:${d.copy?.files ?? 0}` : null, canExtract: false } : { canExtract: false };
}

/** What the admin pages' Markers tab says while there is no map art (AdminHost.useMapNoArt): the notice above the map
 *  says the rest. */
export const NO_ART_MARKERS = "No markers without the map art: see the notice above the map.";

/** The admin pages' words while there is no map art: no banner of theirs over the map (MapArtNotice is above it), and
 *  the Markers tab's line. */
export const useMapNoArt = () => ({ title: null, markers: NO_ART_MARKERS });

/** The notice's words under its title: nothing makes the art here, Kiln's launcher does by itself. */
export const NO_ART_BODY = "The map shows players, zones and Flame Altars on a plain background until it has. Kiln's launcher makes the map art automatically.";

/** How to add the art by hand: where Kiln's launcher keeps it, and where it goes on the server. */
export function MapArtSteps({ folder }: { folder: string }) {
  return (
    <ol className="wa-list">
      <li>Copy its <span className="k-mono">map</span> and <span className="k-mono">data</span> folders from <span className="k-mono">%LOCALAPPDATA%\Kiln\admin-assets</span> (Windows)
        or <span className="k-mono">~/.local/share/kiln/admin-assets</span> (Linux), or from that folder inside your Kiln data folder if you moved it in Settings,
        into <span className="k-mono">{folder}</span> on the server.</li>
      <li>Reload the Map page. No restart is needed.</li>
    </ol>
  );
}

/** The fix itself: the copy button where it can work, the copy's progress, else the steps. */
export function MapArtFix({ status }: { status: MapAssetsStatus }) {
  const owner = useSession((s) => s.me?.owner === true);
  const qc = useQueryClient();
  const copy = useMutation({ mutationFn: panel.copyMapAssets, onSettled: () => qc.invalidateQueries({ queryKey: MAP_ART_KEY }) });
  const state = status.copy?.state ?? "idle";
  const canCopy = owner && !!status.launcher;
  return (
    <div className="wa-stack wa-gap">
      {state === "copying" ? <p className="wa-p" role="status"><span className="k-spin wa-spin" aria-hidden /> Copying the map art… {status.copy?.files ?? 0} files so far.</p>
        : canCopy ? <div className="wa-row"><Button kind="primary" busy={copy.isPending} onClick={() => copy.mutate()}>Copy it from the Kiln Launcher</Button></div>
        : !owner ? <p className="wa-p">The server's owner can add it.</p> : null}
      {state === "failed" && status.copy?.error && <Banner tone="err" title={status.copy.error} />}
      {copy.isError && <Banner tone="err" title={explain(copy.error)} />}
      <details className="wa-details">
        <summary>{canCopy ? "Or add it by hand" : "How to add it"}</summary>
        <MapArtSteps folder={status.folder} />
      </details>
    </div>
  );
}

/** Above the Map page when the server has no map art (only there). */
export function MapArtNotice() {
  const loc = useLocation();
  const onMap = loc.pathname === MAP_PATH;
  const q = useMapArt(onMap);
  const d = q.data;
  if (!onMap || !d || d.present) return null;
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
  return onMap && !!q.data && !q.data.present;
}
