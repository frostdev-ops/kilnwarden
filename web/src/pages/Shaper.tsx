// A focused form over the same KAP operations as Configs and Permissions; no direct server-file access.
import { AdminProvider, useAdminCaller, useAdminState, type Json } from "@kiln/admin-ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SERVER_ID } from "../api/kapSocket";
import { groupTier, groupTierLines, shaperApi, SHAPER_NODES, TIERS, type Tier } from "../api/shaper";
import { NODE_LABELS, PermissionChoices, ShaperControls } from "./ShaperControls";
import { useSession } from "../app/context";
import { can } from "../state/session";
import { Combo, Segmented } from "../ui/pick";
import { Banner, Card, ConfirmDialog, Empty, LoadError, Loading, Page, ReadOnlyNote, explain } from "../ui/kit";

const CONFIG = ["shaper-config"], PERMISSIONS = ["shaper-permissions"];
const title = (s: string) => s[0].toUpperCase() + s.slice(1);

export function ShaperPage() { return <AdminProvider serverId={SERVER_ID}><ShaperPageBody /></AdminProvider>; }
function ShaperPageBody() {
  const api = shaperApi(useAdminCaller());
  const state = useAdminState();
  const me = useSession(s => s.me)!;
  const qc = useQueryClient();
  const config = useQuery({ queryKey: CONFIG, queryFn: api.config, enabled: state.ready });
  const permissions = useQuery({ queryKey: PERMISSIONS, queryFn: api.permissions, enabled: state.ready && can(me, "permissions.permissions_get") });
  const players = useQuery({ queryKey: ["shaper-players"], queryFn: api.players, enabled: state.ready && can(me, "players.players") });
  const [tier, setTier] = useState<Tier | "server">("builder");
  const [group, setGroup] = useState("");
  const [person, setPerson] = useState("");
  const [pending, setPending] = useState<{ text: string; run: () => Promise<unknown> } | null>(null);
  const mutation = useMutation({ mutationFn: async () => { if (pending) await pending.run(); }, onSuccess: async () => {
    setPending(null); await qc.invalidateQueries({ queryKey: CONFIG }); await qc.invalidateQueries({ queryKey: PERMISSIONS });
  } });
  const busy = mutation.isPending || pending !== null;
  const editConfig = state.ready && can(me, "configs.config_set");
  const save = async (path: string, value: Json) => {
    if (!config.data) return;
    const file = config.data;
    mutation.reset(); setPending({ text: "Save this Shaper setting? This change has no undo.", run: () => api.set(file, path, value) });
  };
  const askNode = (who: "group" | "player", target: string, node: typeof SHAPER_NODES[number], allow: boolean | null) => {
    mutation.reset(); setPending({ text: `Change ${NODE_LABELS[node]} for ${who === "group" ? target : "this player"}? This change has no undo.`,
      run: () => who === "group" ? api.groupNode(target, node, allow) : api.playerNode(target, node, allow) });
  };
  const groups = Object.keys(permissions.data?.groups ?? {});
  const knownPlayers = new Map<string, string>();
  for (const [id, p] of Object.entries(permissions.data?.players ?? {})) knownPlayers.set(id, p.name || id);
  for (const p of players.data ?? []) if (p.steamId) knownPlayers.set(p.steamId, p.name);
  const mapping = config.data?.entries.find(e => e.path === "groups");
  const lines = Array.isArray(mapping?.value) ? mapping.value.filter((v): v is string => typeof v === "string") : [];
  const mapped = groupTier(lines, group);
  return <Page title="Kiln Shaper" wide sub="Choose who may shape the world, set group limits, and tune tools.">
    {!state.ready && <Banner tone="warn" title="Waiting for the server">Reconnect to Kiln.Admin to see Shaper settings.</Banner>}
    {config.isLoading && <Loading />}
    {config.isError && <LoadError what="Kiln Shaper settings" error={config.error} retry={() => void config.refetch()} />}
    {config.data === null && <Empty title="Kiln Shaper isn't installed on this server." />}
    {config.data && <>
      {config.data.error && <Banner tone="warn" title="The settings file needs attention">{config.data.error}</Banner>}
      {!editConfig && <ReadOnlyNote />}
      <p className="k-muted">Needs Kiln Shaper 1.2.0 or newer. Only settings and permission nodes available on this server are shown.</p>
      <Card title="Group limits and server settings" sub="Players with full Shaper admin access use Admin. Other players use the first matching permission group, or Builder when none match.">
        <Segmented label="Settings for" value={tier} onChange={setTier} options={[{ value: "server", label: "Server settings and tool defaults" }, ...TIERS.map(value => ({ value, label: title(value) }))]} />
        <ShaperControls key={tier} config={config.data} tier={tier} disabled={!editConfig || busy} save={save} />
        <p className="k-muted">Kiln's own server rules still hold tool sizes, mining and building in the shroud. Bigger hammer pieces are added by Shaper's data at server start.</p>
      </Card>
      <Card title="Permission groups" sub="Assign existing permission groups to a Shaper tier. This does not give anyone access by itself.">
        {permissions.isError && <LoadError what="Permission groups" error={permissions.error} retry={() => void permissions.refetch()} />}
        <Combo label="Group" value={group} onChange={setGroup} options={groups.map(value => ({ value, label: value }))} />
        {group && permissions.data && <>
          {mapping && <Segmented label="Shaper tier" value={TIERS.includes(mapped as Tier) ? mapped! : "default"} disabled={!editConfig || busy} onChange={v => void save("groups", groupTierLines(lines, group, v === "default" ? null : v as Tier))}
            options={[{ value: "default", label: "Use Builder by default" }, ...TIERS.map(value => ({ value, label: title(value) }))]} />}
          <PermissionChoices nodes={permissions.data.groups[group]?.nodes ?? []} available={permissions.data.nodes} disabled={!can(me, "permissions.permissions_group") || busy || !state.ready}
            choose={(node, allow) => askNode("group", group, node, allow)} />
        </>}
      </Card>
      <Card title="Player access" sub="Choose an online player or a player already saved in permissions. Default keeps the inherited group rules; an explicit denial still wins where Kiln says so.">
        {players.isError && <LoadError what="Players" error={players.error} retry={() => void players.refetch()} />}
        <Combo label="Player" value={person} onChange={setPerson} options={[...knownPlayers].map(([value, label]) => ({ value, label, sub: value }))} />
        {person && permissions.data && <PermissionChoices nodes={permissions.data.players?.[person]?.nodes ?? []} available={permissions.data.nodes} disabled={!can(me, "permissions.permissions_player_node") || busy || !state.ready}
          choose={(node, allow) => askNode("player", person, node, allow)} />}
        <p className="k-muted">Hosts and Kiln admins have access by default. Chests, zones and tuning also need the matching tab enabled in the group's limits.</p>
      </Card>
    </>}
    {pending && <ConfirmDialog title="Save Shaper change?" confirm="Save change" danger={false} busy={mutation.isPending} error={mutation.error ? explain(mutation.error) : undefined}
      onConfirm={() => mutation.mutate()} onClose={() => { if (!mutation.isPending) setPending(null); }}>{pending.text}</ConfirmDialog>}
  </Page>;
}
