// The panel's activity log as the admin pages' Players page takes it (host.usePlayerActivity): pure, unit-tested.
import type { AdminPlayerActivity } from "@kiln/admin-ui";
import type { ActivityOnline, ActivityPlayer } from "../api/panel";

/** The log's players as the pages take them. `online` gives the seconds of each current session by player key. */
export function activityRows(players: readonly ActivityPlayer[], online: ActivityOnline | undefined, windowDays = 30): AdminPlayerActivity[] {
  const session = new Map((online?.players ?? []).map((p) => [p.key, p.seconds]));
  return players.map((p) => ({
    steamId: p.steamId,
    name: p.name,
    online: p.online,
    joins: p.sessions,
    playedSeconds: p.seconds30,
    playedDays: windowDays,
    sessionSeconds: p.online ? (session.get(p.key) ?? null) : null,
    firstSeen: p.firstSeen || null,
    lastSeen: p.lastSeen || null,
  }));
}
