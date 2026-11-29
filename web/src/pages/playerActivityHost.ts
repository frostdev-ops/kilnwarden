// What the admin pages' Players page (@kiln/admin-ui, host.usePlayerActivity) gets from this panel's activity log: for each
// player the log knows, their joins, their playtime of the last 30 days, their time on the server now, first and last seen.
// The same two queries (and cache) as the Player activity page. Needs the permission activity.view: without it the hook
// answers null and the Players page shows no log columns.
import { useQuery } from "@tanstack/react-query";
import type { AdminPlayerActivity } from "@kiln/admin-ui";
import { useMemo } from "react";
import { useSession } from "../app/context";
import { panel } from "../app/panel";
import { can } from "../state/session";
import { activityRows } from "./activityRows";

export function usePlayerActivity(): AdminPlayerActivity[] | null | undefined {
  const me = useSession((s) => s.me);
  const allowed = can(me, "activity.view");
  const players = useQuery({ queryKey: ["activity", "players"], queryFn: panel.activityPlayers, refetchInterval: 30_000, enabled: allowed });
  const online = useQuery({ queryKey: ["activity", "online"], queryFn: panel.activityOnline, refetchInterval: 10_000, enabled: allowed });
  return useMemo(() => (!allowed ? null : players.data ? activityRows(players.data.players, online.data) : players.isError ? null : undefined), [allowed, players.data, players.isError, online.data]);
}
