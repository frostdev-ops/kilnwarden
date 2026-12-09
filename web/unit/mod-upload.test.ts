import { expect, test } from "bun:test";
import { ApiError, createApi } from "../src/api/http";
import { opsEndpoints, sha256Hex, sha256OfFile, HASH_SLICE } from "../src/api/ops";
import { busy, dropped, outcome, precheck, statusText, type DropItem } from "../src/state/modQueue";

test("a dropped file goes in chunks read from the file, with its SHA-256 read in slices", async () => {
  const json: { url: string; method: string; body: unknown }[] = [];
  const chunks: { path: string; bytes: number[] }[] = [];
  const api = createApi(async (url, init) => {
    json.push({ url, method: init.method!, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url === "/api/updates/uploads") return Response.json({ id: "p-1", chunkBytes: 4 }, { status: 201 });
    return Response.json({ id: "p-1", kind: "mod" }, { status: 201 });
  });
  const ops = opsEndpoints(api, async (path, bytes) => { chunks.push({ path, bytes: [...bytes] }); return { received: 0 }; });
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const hashed: number[] = [];
  const sent: number[] = [];
  await ops.upload({ name: "m.zip", blob: new Blob([bytes]) }, { onHash: (f) => hashed.push(f), onProgress: (f) => sent.push(f) });
  expect(json[0]).toEqual({ url: "/api/updates/uploads", method: "POST", body: { name: "m.zip", size: 10, sha256: await sha256Hex(bytes) } });
  expect(chunks.map((c) => c.path)).toEqual(["/api/updates/uploads/p-1?offset=0", "/api/updates/uploads/p-1?offset=4", "/api/updates/uploads/p-1?offset=8"]);
  expect(chunks.flatMap((c) => c.bytes)).toEqual([...bytes]);
  expect(hashed.at(-1)).toBe(1);
  expect(sent).toEqual([0.4, 0.8, 1]);
  expect(json.at(-1)?.url).toBe("/api/updates/uploads/p-1/finish");
});

test("the file's hash over several slices is the whole file's", async () => {
  const big = new Uint8Array(HASH_SLICE * 2 + 1234).map((_, i) => (i * 31) & 0xff);
  const steps: number[] = [];
  expect(await sha256OfFile({ name: "big.zip", blob: new Blob([big]) }, (f) => steps.push(f))).toBe(await sha256Hex(big));
  expect(steps.length).toBe(3);
});

test("a cancelled upload stops between chunks and removes the server's upload", async () => {
  const calls: { url: string; method: string }[] = [];
  const api = createApi(async (url, init) => {
    calls.push({ url, method: init.method! });
    if (url === "/api/updates/uploads") return Response.json({ id: "p-9", chunkBytes: 4 }, { status: 201 });
    return new Response(null, { status: 204 });
  });
  const ctl = new AbortController();
  let n = 0;
  const ops = opsEndpoints(api, async () => { if (++n === 1) ctl.abort(); return { received: 0 }; });
  const r = ops.upload({ name: "m.zip", bytes: new Uint8Array(12) }, { signal: ctl.signal, sha256: "a".repeat(64) });
  await expect(r).rejects.toMatchObject({ name: "AbortError" });
  expect(n).toBe(1);
  expect(calls.at(-1)).toEqual({ url: "/api/updates/plans/p-9", method: "DELETE" });
});

test("removal posts the folder or .kiln package name and its id", async () => {
  const calls: { url: string; body: unknown }[] = [];
  const ops = opsEndpoints(createApi(async (url, init) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ unit: "mod.x" }); }));
  await ops.removeMod("cool-mod", "cool-mod");
  await ops.removeMod("cool-mod.kiln", "cool-mod");
  await ops.removeMod("bare", null);
  expect(calls).toEqual([
    { url: "/api/updates/mods/remove", body: { folder: "cool-mod", id: "cool-mod" } },
    { url: "/api/updates/mods/remove", body: { folder: "cool-mod.kiln", id: "cool-mod" } },
    { url: "/api/updates/mods/remove", body: { folder: "bare" } },
  ]);
});

test("a refusal keeps what the server found (error.detected)", async () => {
  const api = createApi(async () => Response.json({ error: { code: "client_only", message: "Better HUD is a client-only mod", detected: { kind: "kiln-mod", what: "a Kiln mod", target: null } } }, { status: 422 }));
  const e = await api.post("/api/updates/uploads/p-1/finish").catch((x) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect((e as ApiError).detail?.detected).toEqual({ kind: "kiln-mod", what: "a Kiln mod", target: null });
  const o = outcome(e);
  expect(o.state).toBe("refused");
  expect(o.detected?.kind).toBe("kiln-mod");
  expect(o.message).toContain("client-only");
});

test("outcomes: proof, archive refusals, cancels and failures", () => {
  expect(outcome(new ApiError(403, "reauth_required", "re-authenticate")).state).toBe("proof");
  expect(outcome(new ApiError(422, "archive", "'../x': an empty, '.' or '..' part")).state).toBe("refused");
  expect(outcome(new ApiError(403, "owner_only", "only an owner")).message).toContain("updates.install");
  expect(outcome(new DOMException("x", "AbortError")).state).toBe("cancelled");
  expect(outcome(new ApiError(0, "network", "The panel did not answer")).state).toBe("failed");
  expect(outcome(new Error("boom")).message).toBe("boom");
});

test("prechecks refuse what the server would, before a byte is sent", () => {
  expect(precheck("m.zip", 10, 100)).toBeNull();
  expect(precheck("plugin.dll", 10, 100)).toBeNull();
  expect(precheck("m.zip", 0, 100)).toContain("empty");
  expect(precheck("m.zip", 101, 100)).toContain("larger than");
  expect(precheck("m.7z", 10, 100)).toContain("zip archives only");
  expect(precheck("m.RAR", 10, 100)).toContain("zip archives only");
  expect(precheck("Cool Mod", 0, 100, true)).toContain("zip the mod's folder");
});

test("status lines and what still runs", () => {
  const item = (state: DropItem["state"], progress = 0): DropItem => ({ key: "k", name: "m.zip", size: 1, state, progress });
  expect(statusText(item("uploading", 0.426))).toBe("Uploading 42%");
  expect(statusText(item("hashing", 1))).toBe("Reading 100%");
  expect(statusText(item("checked"))).toContain("review it below");
  expect(["waiting", "hashing", "uploading", "checking"].every((s) => busy(s as DropItem["state"]))).toBe(true);
  expect(["checked", "refused", "failed", "proof", "cancelled"].some((s) => busy(s as DropItem["state"]))).toBe(false);
});

test("dropped folders are marked, files kept", () => {
  const file = new File([new Uint8Array(3)], "m.zip");
  const dt = {
    items: [
      { kind: "file", getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false, name: "m.zip" }) },
      { kind: "file", getAsFile: () => null, webkitGetAsEntry: () => ({ isDirectory: true, name: "Cool Mod" }) },
      { kind: "string", getAsFile: () => null },
    ],
    files: [file],
  } as unknown as DataTransfer;
  expect(dropped(dt).map((d) => [d.name, d.size, d.folder])).toEqual([["m.zip", 3, false], ["Cool Mod", 0, true]]);
  expect(dropped({ files: [file] } as unknown as DataTransfer).map((d) => d.name)).toEqual(["m.zip"]);
});
