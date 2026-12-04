// (0.2.6) Draws what the seams in seams/api.ts open: the creature browser for creatureBrowse, the Flame Altar dialog for
// mapSpotItems' entry. Mounted once in the admin frame (App.tsx); the admin pages call the seams (AdminHost, Kiln
// 0.2.0-dev.32.17).
import { useEffect } from "react";
import { useStore } from "zustand";
import { useSession } from "../app/context";
import { AltarDialog } from "../bases/AltarDialog";
import { CreatureBrowser } from "../creatures/CreatureBrowser";
import { can } from "../state/session";
import { PLACE_ALTAR, answerBrowse, answerOf, closeSeam, seams } from "./api";

export function SeamHosts() {
  const me = useSession((s) => s.me);
  const allowed = can(me, PLACE_ALTAR);
  useEffect(() => {
    seams.setState({ mayPlaceAltar: allowed });
    // a user who lost the permission (or signed out) has no altar dialog open
    if (!allowed && seams.getState().open?.kind === "altar") seams.setState({ open: null });
  }, [allowed]);
  // leaving the admin pages: an open browser answers null, nothing stays open
  useEffect(() => () => closeSeam(), []);
  const open = useStore(seams, (s) => s.open);
  if (open?.kind === "browse")
    return <CreatureBrowser current={open.ctx.current} presets={open.ctx.hasStrength} onClose={() => answerBrowse(null)} onChoose={(c) => answerBrowse(answerOf(c))} />;
  if (open?.kind === "altar") return <AltarDialog spot={open.spot} onClose={closeSeam} />;
  return null;
}
