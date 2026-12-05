import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createApi } from "../src/api/http";
import { HOST_RESTART, kilnStaging, kilnUpdateEndpoints, runningChannel, updateConfirmation, updateKiln, type KilnRelease } from "../src/api/kilnUpdates";
import type { PackagePlan, UpdateUnit, UpdatesStatus } from "../src/api/ops";
// The vendor alias belongs to Vite, not Bun; pure card readouts do not call these hooks.
mock.module("@kiln/admin-ui", () => ({ kapOps: () => { throw new Error("unexpected KAP call"); }, useAdminCaller: () => null, useHasOp: () => false }));
const { KilnRuntimeDetails } = await import("../src/pages/KilnRuntimeCard");

const version = "0.2.0-dev.32.20";
const release: KilnRelease = { running: "0.2.0-dev.32.19", channel: "dev", state: "available", version, notes: "Runtime fixes\n<not HTML>" };
const unit: UpdateUnit = { unit: "kiln", kind: "kiln", folder: null, id: null, current: { version }, staged: null, previous: null, rollback: null, probation: null, open: false };
const status = (patch: Partial<UpdateUnit> = {}, results: unknown[] = []): UpdatesStatus => ({
  updates: { units: [{ ...unit, ...patch }], results, incoming: "incoming" }, plans: [], mods: [], restart: null,
  limits: { maxUploadBytes: 1, maxDownloadBytes: 1, chunkBytes: 1 }, allowedOrigins: [], owner: true,
});
const html = (r: KilnRelease = release, staging?: UpdatesStatus, nexus = false) => renderToStaticMarkup(
  <KilnRuntimeDetails running={r.running} release={nexus ? undefined : r} staging={staging} nexus={nexus} />,
);

describe("Kiln runtime card states", () => {
  test("update available, running version, selected channel, latest and escaped notes", () => {
    const h = html();
    for (const text of [release.running!, "dev", version, "is available", "Runtime fixes", "&lt;not HTML&gt;"]) expect(h).toContain(text);
    expect(h).not.toContain("<not HTML>");
  });
  test("up to date", () => expect(html({ ...release, state: "current" })).toContain("Kiln is up to date on dev"));
  test("no release on the channel", () => expect(html({ ...release, state: "no_release", channel: "beta", version: null, notes: null })).toContain("No beta release yet"));
  test("can't check right now with the reason", () => {
    const h = html({ ...release, state: "error", reason: "answered 503" });
    expect(h).toContain("Can&#x27;t check right now: answered 503");
  });
  test("staged is not called installed", () => {
    const staged = status({ staged: { version, from: release.running, staged: "today", by: "owner", label: null, files: 2, bytes: 300 } });
    expect(html(release, staged)).toContain(`Staged: Kiln ${version}`);
    expect(html(release, staged)).toContain("next start");
    expect(kilnStaging(staged)?.waiting).toBe(true);
  });
  test("applied from the existing result record", () => {
    const applied = status({}, [{ unit: "kiln", op: "update", ok: true, version }]);
    expect(html(release, applied)).toContain(`Applied: Kiln ${version}`);
    expect(kilnStaging(applied)?.waiting).toBe(false);
  });
  test.each(["rollback", "auto-rollback"])("rolled back (%s)", (op) => {
    expect(html(release, status({}, [{ unit: "kiln", op, ok: true, version: release.running, note: "failed boot" }]))).toContain(`Rolled back to Kiln ${release.running}: failed boot`);
  });
  test("probation is still being checked, not confirmed applied", () => {
    const s = status({ probation: { state: "booting", version, error: null } }, [{ unit: "kiln", op: "update", ok: true, version }]);
    expect(html(release, s)).toContain("being checked at startup");
    expect(html(release, s)).not.toContain("Applied:");
  });
  test("nexus edition shows manual Nexus link and no feed version or notes", () => {
    const h = html(release, undefined, true);
    expect(h).toContain(release.running!);
    expect(h).toContain("Update manually from Nexus Mods");
    expect(h).toContain("https://www.nexusmods.com/enshrouded/mods/301");
    expect(h).not.toContain(version);
    expect(h).not.toContain("Runtime fixes");
  });
  test("running version derives stable, beta or dev", () => {
    expect(runningChannel(version + "+beta.2")).toBe("beta");
    expect(runningChannel(version + "+build")).toBe("dev");
    expect(runningChannel("0.2.0-beta.2")).toBe("beta");
    expect(runningChannel("0.2.0")).toBe("stable");
  });
});

test("typed update endpoints use only same-origin routes", async () => {
  const asked: [string, string, unknown][] = [];
  const api = createApi(async (path, init) => {
    asked.push([path, init.method!, init.body ? JSON.parse(init.body as string) : undefined]);
    return new Response(JSON.stringify(release), { status: 200 });
  });
  const endpoints = kilnUpdateEndpoints(api);
  await endpoints.release();
  await endpoints.channel("beta");
  await endpoints.download(version);
  expect(asked).toEqual([
    ["/api/updates/kiln", "GET", undefined],
    ["/api/updates/kiln/channel", "PUT", { channel: "beta" }],
    ["/api/updates/kiln/download", "POST", { version }],
  ]);
});

describe("one confirmed download, existing stage and existing restart", () => {
  const plan = { id: "p-1", sha256: "verified" } as PackagePlan;
  function actions(supported = true, stageFails = false, restartFails = false) {
    const calls: string[] = [];
    return { calls, actions: {
      download: async (v: string) => { calls.push(`download ${v}`); return plan; },
      stage: async (id: string, sha: string) => { calls.push(`stage ${id} ${sha}`); if (stageFails) throw new Error("stage refused"); },
      support: async () => { calls.push("support"); return { restart: { supported: supported ? "supported" : "unknown", via: null, code: null } }; },
      restart: async () => { calls.push("restart"); if (restartFails) throw new Error("restart failed"); },
      progress: (_: string) => {},
    } };
  }
  test("the one confirmation has the exact approved text", () => {
    expect(updateConfirmation(version)).toBe(`Kilnwarden will download Kiln ${version}, check it, and restart the server to install it. Players on the server will be disconnected.`);
  });
  test("restart follows successful staging and a fresh support check", async () => {
    const a = actions();
    expect(await updateKiln(version, a.actions)).toContain("Restarting the server");
    expect(a.calls).toEqual([`download ${version}`, "stage p-1 verified", "support", "restart"]);
  });
  test("unsupported servers are staged anyway, with the host-panel message", async () => {
    const a = actions(false);
    expect(await updateKiln(version, a.actions)).toBe(HOST_RESTART);
    expect(a.calls).toEqual([`download ${version}`, "stage p-1 verified", "support"]);
  });
  test("failed staging never restarts", async () => {
    const a = actions(true, true);
    await expect(updateKiln(version, a.actions)).rejects.toThrow("stage refused");
    expect(a.calls).toEqual([`download ${version}`, "stage p-1 verified"]);
  });
  test("a failed restart still reports staged, not an update failure", async () => {
    const a = actions(true, false, true);
    const result = await updateKiln(version, a.actions);
    expect(result).toContain("is staged");
    expect(result).toContain(HOST_RESTART);
    expect(result).toContain("restart failed");
  });
});
