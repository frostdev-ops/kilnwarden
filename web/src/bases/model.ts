// (0.2.6) "Place a Flame Altar here": the logic without React or the admin pages (the unit tests load it alone): the spot,
// the owner as the panel's route takes it, the players to choose from. (0.2.7: the spot comes from the map's own seam,
// AdminHost.mapSpotItems, so reading it from the menu's text went.)

export interface Spot {
  x: number;
  z: number;
  /** the ground's height as the map knows it (rounded), or null */
  h: number | null;
}

export type Owner = { kind: "player"; id: string; name: string } | { kind: "team"; id: string; name: string } | { kind: "base"; id: string; name: string } | { kind: "none" };

/** What the request says about the owner. */
export function ownerBody(o: Owner): Record<string, string> | null {
  return o.kind === "none" ? null : o.kind === "player" ? { player: o.id } : o.kind === "team" ? { team: o.id } : { base: o.id };
}

/** The players to choose from: online first, then everyone the activity log knows, each once (by SteamID). */
export function playerChoices(online: readonly { name: string; steamId?: string | null }[] | undefined, known: readonly { steamId: string | null; name: string; online: boolean }[] | null | undefined) {
  const out: { id: string; name: string; online: boolean }[] = [];
  const seen = new Set<string>();
  // a SteamID64 as the route takes it (a player the game knows no Steam account of, such as a lab's bot, says "0")
  const ok = (id: string | null | undefined): id is string => !!id && STEAM_ID.test(id) && !seen.has(id);
  for (const p of online ?? []) if (ok(p.steamId)) { seen.add(p.steamId); out.push({ id: p.steamId, name: p.name, online: true }); }
  for (const p of known ?? []) if (ok(p.steamId)) { seen.add(p.steamId); out.push({ id: p.steamId, name: p.name, online: p.online }); }
  return out;
}

const STEAM_ID = /^\d{15,20}$/;

