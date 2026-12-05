import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { shaperApi, groupTier, groupTierLines, SHAPER_NODES, TIERS, type ShaperConfig, type ShaperEntry } from "../src/api/shaper";
import { PermissionChoices, ShaperControls } from "../src/pages/ShaperControls";
import { act } from "react";
import { install, type as typeInto } from "./minidom";

const config: ShaperConfig = {
  id: "kiln-shaper-server", mod: "kiln-shaper", kind: "server", file: "/config/kiln-shaper-server.json",
  entries: [
    { path: "groups", value: ["vip=trusted", "guests=limited"] },
    { path: "builder.maxSelectionCells", value: 262144, min: 1, max: 17179869184 },
    { path: "builder.tabs", value: ["Select", "Shape"] },
    { path: "tuning.server.digRadius", value: 1, min: 1, max: 4 },
    { path: "tuning.trusted.digRadius.override", value: false },
    { path: "tuning.trusted.digRadius.value", value: 2, min: 1, max: 4 },
  ],
};

const extraLimits: ShaperEntry[] = [
  { path: "maxPropsPerEdit", value: 0 },
  { path: "waterColumnsPerEdit", value: 0, min: 0, max: 2147483647 },
  { path: "waterMaxHeight", value: 0, min: 0, max: 2147483647 },
  { path: "waterColumnsPerStep", value: 16, min: 1, max: 256 },
  { path: "brushReachMetres", value: 0, min: 0, max: 100000 },
];
const serverSettings: ShaperEntry[] = [
  { path: "historyEntries", value: 64, min: 0, max: 1024 },
  { path: "historyCells", value: 25165824, min: 0, max: 1073741824 },
  { path: "temporaryByDefault", value: false },
  { path: "previewFaces", value: 50000, min: 1000, max: 500000 },
  { path: "editMsPerTick", value: 2, min: 0.25, max: 50 },
  { path: "editChunksPerTick", value: 0, min: 0, max: 4096 },
  { path: "editObjectsPerTick", value: 64, min: 1, max: 4096 },
  { path: "editPartCells", value: 4194304, min: 32768, max: 67108864 },
  { path: "schematicMemoryMiB", value: 256, min: 16, max: 4096 },
  { path: "unsafeProps", value: ["unsafe-prop"] },
];
const extraNodes = ["shaper.water.fill", "shaper.water.drain", "shaper.schematics.server"];
const controls = (entries: ShaperEntry[], tier: typeof TIERS[number] | "server" = "builder") =>
  renderToStaticMarkup(<ShaperControls config={{ ...config, entries }} tier={tier} disabled={false} save={async () => {}} />);

describe("Kiln Shaper uses Kiln's existing config and permission API", () => {
  test("discovers the registered server config instead of inventing an id or editing another file", async () => {
    const calls: unknown[] = [];
    const api = shaperApi(async (op, args) => {
      calls.push([op, args]);
      return (op === "config_list" ? [{ ...config, kind: "client", id: "client" }, config] : config) as never;
    });
    expect(await api.config()).toEqual(config);
    expect(calls).toEqual([["config_list", undefined], ["config_get", { id: "kiln-shaper-server" }]]);
  });
  test("saves one validated entry, preserving unrelated settings", async () => {
    const calls: unknown[] = [];
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return config as never; });
    await api.set(config, "tuning.trusted.digRadius.value", 3);
    expect(calls).toEqual([["config_set", { id: config.id, path: "tuning.trusted.digRadius.value", value: 3 }]]);
    await expect(api.set(config, "tuning.trusted.digRadius.value", 5)).rejects.toThrow();
    await expect(api.set(config, "tuning.trusted.digRadius.value", NaN)).rejects.toThrow();
    await expect(api.set(config, "port", 42)).rejects.toThrow();
    await expect(api.set({ ...config, mod: "other" }, "groups", [])).rejects.toThrow();
    expect(calls.length).toBe(1);
  });
  test.each([
    { path: "historyEntries", value: 64, min: 0, max: 1024, invalid: 64.5 },
    { path: "builder.waterColumnsPerStep", value: 16, min: 1, max: 256, invalid: 16.5 },
    { path: "builder.maxSelectionCells", value: 0, min: 0, max: 9223372036854776000, invalid: 0.5 },
    { path: "builder.maxPropsPerEdit", value: 0, invalid: -1 },
    { path: "builder.maxPropsPerEdit", value: 0, invalid: 2147483648 },
    { path: "builder.maxPropsPerEdit", value: 0, invalid: 1.5 },
    { path: "tuning.server.digRadius", value: 1, invalid: 0 },
  ])("rejects invalid numeric $path ($invalid) before config_set", async ({ invalid, ...entry }) => {
    const calls: unknown[] = [];
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return config as never; });
    await expect(api.set({ ...config, entries: [entry] }, entry.path, invalid)).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  test("a long.MaxValue range never sends a rounded out-of-range integer", async () => {
    const max = JSON.parse("9223372036854775807") as number;
    const entry = { path: "builder.maxSelectionCells", value: 0, min: 0, max };
    const sent: unknown[] = [];
    const api = shaperApi(async (...args) => { sent.push(args); return config as never; });
    await expect(api.set({ ...config, entries: [entry] }, entry.path, max)).rejects.toThrow();
    expect(sent).toHaveLength(0);
    expect(controls([entry])).toContain(`max="${Number.MAX_SAFE_INTEGER}"`);
  });
  test("fractional floating-point settings are valid and server ranges take precedence", async () => {
    const entries = [{ path: "builder.brushReachMetres", value: 128, min: 0, max: 100000 },
      { path: "editMsPerTick", value: 2, min: 0.25, max: 50 },
      { path: "tuning.server.digRadius", value: 1, min: 1, max: 5 }];
    const api = shaperApi(async () => config as never);
    for (const [i, value] of [0.5, 2.125, 4.5].entries()) await api.set({ ...config, entries }, entries[i].path, value);
  });
  test("permission choices preserve inherit, allow and deny and target only Shaper nodes", async () => {
    const calls: unknown[] = [];
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return {} as never; });
    await api.playerNode("76561190000000001", "shaper.use", true);
    await api.groupNode("builders", "shaper.tuning", null);
    expect(calls).toEqual([
      ["permissions_player_node", { steamId: "76561190000000001", node: "shaper.use", allow: true }],
      ["permissions_group", { group: "builders", node: "shaper.tuning", allow: null }],
    ]);
    await expect(api.groupNode("builders", "*", true)).rejects.toThrow();
    expect(SHAPER_NODES).toContain("shaper.tuning");
  });
  test("mapping one group keeps other mappings and the first-match rule", () => {
    expect(groupTierLines(["vip=trusted", "guests=limited", "vip=builder"], "vip", "admin"))
      .toEqual(["vip=admin", "guests=limited"]);
    expect(groupTierLines(["vip=trusted", "guests=limited"], "vip", null)).toEqual(["guests=limited"]);
  });
  test("editing a tier preserves malformed lines and unrelated mappings exactly", () => {
    const lines = ["vip", " guests = limited ", " VIP = trusted ", "future=value=kept", "vip=builder"];
    expect(groupTier(lines, "vip")).toBe("trusted");
    expect(groupTier(lines, "future")).toBe("value=kept");
    expect(groupTier(lines, "unknown")).toBeUndefined();
    expect(groupTierLines(lines, "vip", "admin")).toEqual(["vip", " guests = limited ", "vip=admin", "future=value=kept"]);
    expect(groupTierLines(lines, "vip", null)).toEqual(["vip", " guests = limited ", "future=value=kept"]);
  });
  test.each([
    { name: "empty registry", files: [] },
    { name: "other mod", files: [{ ...config, mod: "other-mod" }] },
    { name: "client only", files: [{ ...config, kind: "client" }] },
  ])("no installed Shaper server config means no config_get or writes ($name)", async ({ files }) => {
    const calls: unknown[] = [];
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return files as never; });
    expect(await api.config()).toBeNull();
    expect(calls).toEqual([["config_list", undefined]]);
  });
  test.each(TIERS)("new %s limits are editable when the server supplies them", async tier => {
    const calls: unknown[] = [];
    const file = { ...config, entries: extraLimits.map(e => ({ ...e, path: `${tier}.${e.path}` })) };
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return file as never; });
    for (const e of file.entries) await api.set(file, e.path, e.value);
    expect(calls).toEqual(file.entries.map(e => ["config_set", { id: file.id, path: e.path, value: e.value }]));
    await expect(api.set(file, `${tier}.waterColumnsPerStep`, 0)).rejects.toThrow();
    await expect(api.set(file, `${tier}.waterColumnsPerStep`, 257)).rejects.toThrow();
  });
  test.each(serverSettings)("server setting $path is editable", async entry => {
    const calls: unknown[] = [];
    const file = { ...config, entries: [entry] };
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return file as never; });
    await api.set(file, entry.path, entry.value);
    expect(calls).toEqual([["config_set", { id: file.id, path: entry.path, value: entry.value }]]);
    if (entry.path === "unsafeProps") {
      await expect(api.set(file, entry.path, [42])).rejects.toThrow();
      expect(calls).toHaveLength(1);
    }
  });
  test.each(extraNodes)("registered permission %s can be granted, denied and inherited", async node => {
    const calls: unknown[] = [];
    const api = shaperApi(async (op, args) => { calls.push([op, args]); return {} as never; });
    expect(SHAPER_NODES as readonly string[]).toContain(node);
    for (const allow of [true, false, null]) {
      await api.groupNode("builders", node, allow);
      await api.playerNode("76561190000000001", node, allow);
    }
    expect(calls).toEqual([true, false, null].flatMap(allow => [
      ["permissions_group", { group: "builders", node, allow }],
      ["permissions_player_node", { steamId: "76561190000000001", node, allow }],
    ]));
  });
  test("task names are not permission nodes", async () => {
    const api = shaperApi(async () => { throw new Error("Must not call the server"); });
    for (const task of ["count", "decode", "plan", "chunks", "patches", "blueprint.picture"]) {
      await expect(api.groupNode("builders", `shaper.${task}`, true)).rejects.toThrow("Choose a Shaper permission.");
    }
  });
  test("nonexistent tuning shapes are not writable, even when listed", async () => {
    const api = shaperApi(async () => config as never);
    for (const path of ["tuning.server.digRadius.value", "tuning.builder.digRadius", "tuning.server.buildInShroud.override"]) {
      await expect(api.set({ ...config, entries: [{ path, value: 1 }] }, path, 2)).rejects.toThrow("Choose a Kiln Shaper setting.");
    }
  });
});

// Camel-case leaf paths from ShaperSettings.cs and TuningSettings.cs, including every tuning override pair.
const allLimits: ShaperEntry[] = [
  { path: "maxSelectionCells", value: 0 }, { path: "operationsPerMinute", value: 60 },
  { path: "brushStrokesPerSecond", value: 10 }, { path: "brushReachMetres", value: 128 },
  { path: "ownBasesOnly", value: false }, { path: "noProps", value: false },
  { path: "maxPropsPerEdit", value: 0 }, { path: "waterColumnsPerEdit", value: 0 },
  { path: "waterMaxHeight", value: 0 }, { path: "waterColumnsPerStep", value: 16 },
  { path: "noSchematicImport", value: false }, { path: "tabs", value: ["Select"] },
];
const toolDefaults: ShaperEntry[] = [
  { path: "digRadius", value: 1 }, { path: "rakeRadius", value: 1 },
  { path: "overgrowthRadius", value: 1 }, { path: "decayRadius", value: 1 },
  { path: "mineAnyMaterial", value: false }, { path: "buildInShroud", value: false },
];

test.each(["server", ...TIERS] as const)("every canonical %s leaf is editable and has a labelled control", async tier => {
  const entries = tier === "server"
    ? [...serverSettings, ...toolDefaults.map(e => ({ ...e, path: `tuning.server.${e.path}` }))]
    : [...allLimits.map(e => ({ ...e, path: `${tier}.${e.path}` })), ...toolDefaults.flatMap(e => [
      { path: `tuning.${tier}.${e.path}.override`, value: false }, { ...e, path: `tuning.${tier}.${e.path}.value` },
    ])];
  const calls: unknown[] = [];
  const api = shaperApi(async (op, args) => { calls.push([op, args]); return config as never; });
  const file = { ...config, entries };
  for (const e of entries) {
    await api.set(file, e.path, e.value);
    const html = controls([e], tier);
    expect(html).toMatch(/<label|<legend/);
    expect(html).not.toContain("undefined");
    const wrongKind = typeof e.value === "boolean" ? 1 : typeof e.value === "number" ? "1" : [1];
    await expect(api.set(file, e.path, wrongKind)).rejects.toThrow();
  }
  expect(calls).toEqual(entries.map(e => ["config_set", { id: config.id, path: e.path, value: e.value }]));
});

test("the node allow-list is exactly Shaper's public permission nodes", () => {
  const nodes: string[] = [...SHAPER_NODES];
  expect(nodes.sort()).toEqual(["use", "bases", "props", "props.refund", "schematics.import", "schematics.server",
    "share", "chests", "zones", "tuning", "admin", "water.fill", "water.drain"].map(n => `shaper.${n}`).sort());
});

test.each(TIERS)("new %s limits appear with the server's ranges", tier => {
  const html = controls(extraLimits.map(e => ({ ...e, path: `${tier}.${e.path}` })), tier);
  expect(html.match(/type="range"/g)).toHaveLength(5);
  expect(html).toContain('min="1" max="256"');
  expect(html).toContain("Brush reach");
});

test.each(["maxSelectionCells", "operationsPerMinute", "brushStrokesPerSecond", "brushReachMetres", "maxPropsPerEdit", "waterColumnsPerEdit", "waterMaxHeight"])("%s displays zero as No limit", field => {
  const html = controls([{ path: `builder.${field}`, value: 0, min: 0, max: 1000 }]);
  expect(html).toMatch(/<output[^>]*>No limit<\/output>/);
  expect(html).toContain('aria-valuetext="No limit"');
});

test.each(serverSettings)("server setting $path has a control only when present", entry => {
  const html = controls([entry], "server");
  expect(html).toContain(entry.path === "temporaryByDefault" ? 'role="switch"' : entry.path === "unsafeProps" ? "unsafe-prop" : 'type="range"');
  expect(controls([], "server")).not.toMatch(/<input|<button|<textarea/);
});

test("automatic chunk pacing is labelled Auto, not No limit", () => {
  const html = controls(serverSettings.filter(e => e.path === "editChunksPerTick"), "server");
  expect(html).toMatch(/<output[^>]*>Auto<\/output>/);
  expect(html).not.toContain("No limit");
});

test("unknown and missing paths are hidden without errors", () => {
  const html = controls([{ path: "builder.unknownSetting", value: 1 }, { path: "tuning.builder.digRadius", value: 1 }]);
  expect(html).not.toMatch(/<input|<button|unknownSetting|role="alert"/);
});

test("permission controls show only known nodes registered on this server", () => {
  const html = renderToStaticMarkup(<PermissionChoices nodes={["shaper.water.fill", "-shaper.water.drain"]}
    available={[...extraNodes, "shaper.plan", "other.use"].map(node => ({ node }))} disabled={false} choose={() => {}} />);
  for (const node of extraNodes) expect(html).toContain(node);
  for (const name of ["Add water", "Drain water", "Manage server schematics"]) expect(html).toContain(name);
  for (const node of ["shaper.use", "shaper.plan", "other.use"]) expect(html).not.toContain(node);
  const absent = renderToStaticMarkup(<PermissionChoices nodes={[]} available={undefined} disabled={false} choose={() => {}} />);
  expect(absent).not.toContain("button");
});

test("a limit without Range metadata is not capped at four", () => {
  const html = controls([{ path: "builder.maxPropsPerEdit", value: 5000 }]);
  expect(html).toContain('min="0" max="2147483647"');
  expect(html).toContain('value="5000"');
});

test("number and prop-list edits wait for Save and keep their exact paths and values", async () => {
  const doc = install();
  const { createRoot } = await import("react-dom/client");
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  const sent: unknown[] = [];
  const save = async (path: string, value: unknown) => { sent.push([path, value]); };
  try {
    act(() => root.render(<ShaperControls config={{ ...config, entries: [{ path: "builder.waterColumnsPerStep", value: 16, min: 1, max: 256 }] }} tier="builder" disabled={false} save={save} />));
    act(() => container.querySelectorAll("button").find(b => b.getAttribute("title")?.startsWith("More "))!.click());
    expect(sent).toEqual([]);
    act(() => container.querySelectorAll("button").find(b => b.textContent === "Save")!.click());
    expect(sent).toEqual([["builder.waterColumnsPerStep", 17]]);
    act(() => root.render(<ShaperControls config={{ ...config, entries: [{ path: "unsafeProps", value: ["old-prop"] }] }} tier="server" disabled={false} save={save} />));
    const input = container.querySelector("input")!;
    act(() => input.focus());
    act(() => typeInto(input, "new-prop,"));
    expect(sent).toHaveLength(1);
    act(() => container.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "Remove old-prop")!.click());
    act(() => container.querySelectorAll("button").find(b => b.textContent === "Save")!.click());
    expect(sent).toEqual([["builder.waterColumnsPerStep", 17], ["unsafeProps", ["new-prop"]]]);
  } finally {
    act(() => root.unmount());
    doc.body.removeChild(container);
  }
});

test("settings use labelled sliders, toggles and button choices rather than text fields", () => {
  const html = renderToStaticMarkup(<ShaperControls config={config} tier="builder" disabled={false} save={async () => {}} />);
  expect(html).toContain('type="range"');
  expect(html).toContain("Largest selection");
  expect(html).not.toContain('type="text"');
  const trusted = renderToStaticMarkup(<ShaperControls config={config} tier="trusted" disabled save={async () => {}} />);
  expect(trusted).toContain("Use this group&#x27;s own value");
  expect(trusted).toContain("disabled");
});
