import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { kapOps, useAdminCaller, useHasOp } from "@kiln/admin-ui";
import { useEffect, useState } from "react";
import { api, ep } from "../app/context";
import { ops } from "../app/ops";
import { SERVER_ID } from "../api/kapSocket";
import { HOST_RESTART, kilnStaging, kilnUpdateEndpoints, runningChannel, updateConfirmation, updateKiln, type KilnChannel, type KilnRelease } from "../api/kilnUpdates";
import type { UpdatesStatus } from "../api/ops";
import { Banner, Button, Card, ConfirmDialog, explain, LoadError, Loading, SelectField } from "../ui/kit";

const RELEASE = ["kiln-release"];

function useServerStatus() {
  return useQuery({ queryKey: ["server-status"], queryFn: ep.serverStatus, refetchInterval: 15_000 });
}

export function NexusKilnRuntimeCard() {
  const status = useServerStatus();
  return <Card title="Kiln runtime">
    {status.isError && <LoadError what="The running Kiln version" error={status.error} retry={() => void status.refetch()} />}
    <KilnRuntimeDetails running={status.data?.kiln ?? null} nexus />
  </Card>;
}

export function GithubKilnRuntimeCard() {
  const status = useServerStatus();
  const staged = useQuery({ queryKey: ["updates"], queryFn: ops.updates, refetchInterval: 15_000 });
  return <Card title="Kiln runtime">
    {status.isError && <LoadError what="The running Kiln version" error={status.error} retry={() => void status.refetch()} />}
    <RuntimeUpdater running={status.data?.kiln ?? null} staging={staged.data} />
    {staged.isError && <LoadError what="Kiln staging status" error={staged.error} retry={() => void staged.refetch()} />}
  </Card>;
}

// A build constant, not a default prop: the Nexus bundle must not contain the updater.
export const KilnRuntimeCard = import.meta.env.VITE_KW_EDITION === "nexus" ? NexusKilnRuntimeCard : GithubKilnRuntimeCard;

/** Pure readout, also used in the offline card-state tests. Notes are plain text, never feed-provided HTML. */
export function KilnRuntimeDetails({ running, staging, nexus, release }: {
  running: string | null; staging?: UpdatesStatus; nexus?: boolean; release?: KilnRelease;
}) {
  if (nexus) return <>
    <p className="wa-p">Running: <span className="k-mono">{running ?? "unknown"}</span></p>
    <p className="wa-p"><a href="https://www.nexusmods.com/enshrouded/mods/301" target="_blank" rel="noreferrer">Update manually from Nexus Mods</a></p>
  </>;
  const state = kilnStaging(staging);
  return <div className="wa-stack wa-gap">
    <dl className="wa-kv">
      <dt>Running</dt><dd className="k-mono wa-break">{running ?? "unknown"}</dd>
      <dt>Channel</dt><dd>{release?.channel ?? runningChannel(running ?? "")}</dd>
      {release?.version && <><dt>Newest</dt><dd className="k-mono wa-break">{release.version}</dd></>}
    </dl>
    {release && <KilnReleaseDetails release={release} />}
    {state && <p className="wa-note" role="status">{state.text}</p>}
  </div>;
}

function RuntimeUpdater({ running, staging }: { running: string | null; staging?: UpdatesStatus }) {
  const updates = kilnUpdateEndpoints(api);
  const release = useQuery({ queryKey: [...RELEASE, running], queryFn: updates.release, enabled: running !== null, staleTime: 60_000 });
  const qc = useQueryClient();
  const hasRestart = useHasOp(SERVER_ID, "server_restart");
  const hasStage = useHasOp(SERVER_ID, "update_stage");
  const call = useAdminCaller(SERVER_ID);
  const [ask, setAsk] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const [notice, setNotice] = useState("");
  const [stagedHere, setStagedHere] = useState(false);
  // The local guard bridges staging -> refreshed KAP status, including a disconnect during an immediate restart.
  useEffect(() => { setStagedHere(false); }, [staging, running]);
  const channel = useMutation({
    mutationFn: updates.channel,
    onSuccess: () => void qc.invalidateQueries({ queryKey: RELEASE }),
  });
  const install = useMutation({
    mutationFn: (version: string) => updateKiln(version, {
      download: updates.download,
      stage: async (id, sha) => {
        await ops.stage(id, sha);
        setStagedHere(true);
        void qc.invalidateQueries({ queryKey: ["updates"] });
      },
      support: async () => hasRestart ? kapOps(call).adminInfo() : { restart: null },
      restart: () => kapOps(call).serverRestart({ seconds: 0 }),
      progress: setProgress,
    }),
    onSuccess: (message) => { setNotice(message); setAsk(null); },
  });
  const r = release.data;
  const waiting = stagedHere || kilnStaging(staging)?.waiting;
  return <div className="wa-stack wa-gap">
    {release.isLoading && <Loading />}
    {release.isError && <p className="wa-p" role="status">Can't check right now: {explain(release.error)}</p>}
    <KilnRuntimeDetails running={running} staging={staging} release={r} />
    <SelectField<KilnChannel> label="Update channel" value={r?.channel ?? runningChannel(running ?? "")} disabled={channel.isPending || install.isPending || release.isFetching}
      options={[{ value: "stable", label: "Stable" }, { value: "beta", label: "Beta" }, { value: "dev", label: "Dev" }]}
      onChange={(value) => channel.mutate(value)} />
    {channel.isError && <Banner tone="err" title={explain(channel.error)} />}
    <div className="wa-row">
      <Button kind="ghost" disabled={release.isFetching || install.isPending || channel.isPending} onClick={() => void release.refetch()}>Check for updates</Button>
      {r?.state === "available" && r.version && <Button disabled={!hasStage || !!waiting || install.isPending || channel.isPending || release.isFetching}
        onClick={() => { install.reset(); setAsk(r.version!); }}>Update Kiln</Button>}
    </div>
    {!hasStage && <p className="k-hint wa-p">This server does not advertise Kiln staging support. Update Kiln manually first.</p>}
    {notice && waiting && <p className="wa-note" role="status">{notice}</p>}
    {ask && <ConfirmDialog title={`Update Kiln ${ask}`} confirm="Update and restart" busy={install.isPending}
      error={install.isError ? explain(install.error) : undefined}
      onClose={() => { if (!install.isPending) setAsk(null); }} onConfirm={() => install.mutate(ask)}>
      <p className="wa-p">{updateConfirmation(ask)}</p>
      {!hasRestart && <p className="wa-note">{HOST_RESTART}</p>}
      {install.isPending && <p role="status">{progress}</p>}
    </ConfirmDialog>}
  </div>;
}

function KilnReleaseDetails({ release }: { release: KilnRelease }) {
  return <>
    {release.version && <p className="wa-p">Newest on {release.channel}: <span className="k-mono">{release.version}</span></p>}
    {release.state === "current" && <p className="wa-p">Kiln is up to date on {release.channel}.</p>}
    {release.state === "available" && <p className="wa-p">Kiln {release.version} is available.</p>}
    {release.state === "no_release" && <p className="wa-p">No {release.channel} release yet</p>}
    {release.state === "error" && <p className="wa-p" role="status">Can't check right now: {release.reason}</p>}
    {release.notes && <div className="wa-pre wa-break">{release.notes}</div>}
  </>;
}
