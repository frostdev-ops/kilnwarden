import { expect, mock, test } from "bun:test";
import { install } from "./minidom";

const gameCalls: string[] = [];
mock.module("@kiln/admin-ui", () => ({ kapOps: () => ({
  adminInfo: async () => { gameCalls.push("admin_info"); return { restart: { supported: "unknown" } }; },
  serverRestart: async () => { gameCalls.push("server_restart"); },
}), useAdminCaller: () => null, useHasOp: () => true }));

test("mounting the Nexus runtime card makes no update-check or download request", async () => {
  const doc = install();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { NexusKilnRuntimeCard } = await import("../src/pages/KilnRuntimeCard");
  const original = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (path: string) => {
    asked.push(path);
    const data = path === "/api/server/status" ? { connected: true, kiln: "0.2.0-dev.32.19", restart: null }
      : { updates: { units: [], results: [] } };
    return new Response(JSON.stringify(data));
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><NexusKilnRuntimeCard /></QueryClientProvider>); });
    expect(asked.sort()).toEqual(["/api/server/status"]);
    expect(container.textContent).toContain("Update manually from Nexus Mods");
  } finally {
    act(() => root.unmount());
    client.clear();
    doc.body.removeChild(container);
    globalThis.fetch = original;
  }
});

// The supervisor may have gone away since KAP connected. /api/server/status is the handshake snapshot.
test("a stale restart capability cannot stop an unsupervised server", async () => {
  const doc = install();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { GithubKilnRuntimeCard } = await import("../src/pages/KilnRuntimeCard");
  const original = globalThis.fetch;
  globalThis.fetch = (async (path: string) => Response.json(path === "/api/server/status"
    ? { kiln: "1.0.0", restart: { supported: "supported" } }
    : path === "/api/updates/kiln" ? { channel: "stable", version: "1.1.0", state: "available" }
    : path.endsWith("/download") ? { id: "p", sha256: "test" } : { updates: { units: [], results: [] } })) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  const tick = () => new Promise(r => setTimeout(r, 10));
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><GithubKilnRuntimeCard /></QueryClientProvider>); });
    for (let i = 0; i < 25 && !container.textContent.includes("Update Kiln"); i++) await act(tick);
    act(() => doc.body.querySelectorAll("button").find(b => b.textContent === "Update Kiln")!.click());
    await act(async () => { doc.body.querySelectorAll("button").find(b => b.textContent === "Update and restart")!.click(); await tick(); });
    expect(gameCalls).toEqual(["admin_info"]);
    expect(container.textContent).toContain("Restart the server from your host panel to finish.");
    await act(async () => {
      client.setQueryData(["updates"], { updates: { units: [], results: [{ unit: "kiln", op: "auto-rollback", ok: true, version: "1.0.0" }] } });
      await tick();
    });
    expect(container.textContent).toContain("Rolled back to Kiln 1.0.0");
    expect(container.textContent).not.toContain("Restart the server from your host panel to finish.");
  } finally {
    act(() => root.unmount()); client.clear(); doc.body.removeChild(container); globalThis.fetch = original;
  }
});
