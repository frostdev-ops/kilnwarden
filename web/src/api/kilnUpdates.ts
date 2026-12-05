import type { Api } from "./http";
import type { PackagePlan, UpdateUnit, UpdatesStatus } from "./ops";

export type KilnChannel = "stable" | "beta" | "dev";
export interface KilnRelease {
  running: string | null;
  channel: KilnChannel;
  state: "available" | "current" | "no_release" | "error";
  version?: string | null;
  notes?: string | null;
  reason?: string;
}
export function kilnUpdateEndpoints(api: Api) {
  return {
    release: () => api.get<KilnRelease>("/api/updates/kiln"),
    channel: (channel: KilnChannel) => api.put<unknown>("/api/updates/kiln/channel", { channel }),
    download: (version: string) => api.post<PackagePlan>("/api/updates/kiln/download", { version }),
  };
}

export function runningChannel(version: string): KilnChannel {
  const [base, build] = version.split("+");
  return base.includes("-beta.") || /^beta\.[0-9]+$/.test(build ?? "") ? "beta" : base.includes("-dev.") ? "dev" : "stable";
}

/** KAP's update_list results are newest first. Keep staging, probation and the last result distinct. */
export function kilnStaging(status?: UpdatesStatus): { text: string; waiting: boolean } | null {
  const list = status?.updates;
  if (!list || "error" in list) return null;
  const unit: UpdateUnit | undefined = list.units.find((u) => u.kind === "kiln");
  if (unit?.staged) return { text: `Staged: Kiln ${unit.staged.version}. It will be installed at the next start.`, waiting: true };
  if (unit?.rollback) return { text: "Rollback staged. It will be applied at the next start.", waiting: true };
  if (unit?.open || unit?.probation) return { text: `Kiln update is being checked at startup${unit.probation?.error ? `: ${unit.probation.error}` : "."}`, waiting: true };
  const result = list.results.find((r): r is Record<string, unknown> => !!r && typeof r === "object" && "unit" in r && r.unit === "kiln");
  if (!result) return null;
  if (result.ok === false) return { text: `Kiln update failed: ${String(result.error ?? "unknown reason")}`, waiting: false };
  if (result.op === "rollback" || result.op === "auto-rollback") return { text: `Rolled back to Kiln ${String(result.version ?? "unknown")}${result.note ? `: ${String(result.note)}` : "."}`, waiting: false };
  if (result.op === "update" && result.ok === true) return { text: `Applied: Kiln ${String(result.version ?? "unknown")}.`, waiting: false };
  return null;
}

export const HOST_RESTART = "Restart the server from your host panel to finish.";
export const updateConfirmation = (version: string) => `Kilnwarden will download Kiln ${version}, check it, and restart the server to install it. Players on the server will be disconnected.`;

/** One confirmed action, using the existing plan/stage and Overview restart operations. Never retry staging after a
 * restart failure: the bundle is already staged, so tell the owner how to finish instead. */
export async function updateKiln(version: string, actions: {
  download: (version: string) => Promise<PackagePlan>;
  stage: (id: string, sha256: string) => Promise<unknown>;
  support: () => Promise<{ restart?: { supported?: string } | null }>;
  restart: () => Promise<unknown>;
  progress: (text: string) => void;
}): Promise<string> {
  actions.progress("Downloading and checking Kiln…");
  const plan = await actions.download(version);
  actions.progress("Staging Kiln for the next start…");
  await actions.stage(plan.id, plan.sha256);
  actions.progress(`Kiln ${version} is staged.`);
  try {
    if ((await actions.support()).restart?.supported !== "supported") return HOST_RESTART;
    await actions.restart();
    return `Kiln ${version} is staged. Restarting the server to install it…`;
  } catch (e) {
    return `Kiln ${version} is staged. ${HOST_RESTART} ${e instanceof Error ? e.message : String(e)}`;
  }
}
