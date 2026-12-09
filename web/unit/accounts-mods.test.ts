// What the Mods page works out from its data (0.2.1: pages/modsModel.ts): the folders and the loaded mods as one
// list, and the shapes of the values that are pasted in.
import { describe, expect, test } from "bun:test";
import type { ModFolder, ModInfo, UpdateUnit } from "../src/api/ops";
import { canShowRemove, FOLDER_NAME, isModWaiting, MINISIGN_KEY, modFolderPath, modRows, originProblem, stagedReplaces, stateTone, urlProblem } from "../src/pages/modsModel";

describe("Mods", () => {
  const f = (folder: string, x: Partial<ModFolder> = {}): ModFolder => ({ folder, id: folder, name: null, version: null, disabled: false, locked: null, ...x });
  const m = (id: string, x: Partial<ModInfo> = {}): ModInfo => ({ id, ...x });

  test("each folder is a row with the loaded mod that is its own: by its folder, else by its id", () => {
    const rows = modRows(
      [f("AutoLoot", { id: "kiln-auto-loot", name: "Kiln Auto Loot", version: "0.2.11" }), f("claims", { disabled: true }), f("odd", { id: null }), f("kilnwarden", { locked: "needed by the panel" })],
      [m("claims", { name: "Claims", version: "0.1.0", state: "Unloaded", folder: "claims" }), m("kiln-auto-loot", { state: "Loaded" }), m("odd", { state: "Loaded" }), m("kiln-admin", { name: "Kiln Admin", version: "0.2.0", state: "Loaded" })],
    );
    expect(rows.map((r) => [r.key, r.name, r.id, r.version, r.folder?.folder ?? null, r.loaded?.id ?? null])).toEqual([
      ["folder:AutoLoot", "Kiln Auto Loot", "kiln-auto-loot", "0.2.11", "AutoLoot", "kiln-auto-loot"],
      ["folder:claims", "Claims", "claims", "0.1.0", "claims", "claims"],
      ["folder:odd", "odd", "odd", null, "odd", "odd"],
      ["folder:kilnwarden", "kilnwarden", "kilnwarden", null, "kilnwarden", null],
      ["loaded:kiln-admin", "Kiln Admin", "kiln-admin", "0.2.0", null, "kiln-admin"],
    ]);
  });

  test("a loaded mod is one row only, and a mod that names another folder is not taken by an id that looks like it", () => {
    const rows = modRows([f("a"), f("b", { id: "a" })], [m("a", { folder: "b" })]);
    expect(rows.map((r) => [r.folder?.folder, r.loaded?.id ?? null])).toEqual([["a", null], ["b", "a"]]);
    expect(modRows(undefined, [m("x")]).map((r) => r.key)).toEqual(["loaded:x"]);
    expect(modRows([], [])).toEqual([]);
  });

  test("0.3.0: a .kiln package is a row of its own, with the loaded mod that Kiln loaded from it", () => {
    // Kiln.Admin's mods op names a package by its file (folder "cool-mod-1.2.0.kiln"), as the panel's list does
    const rows = modRows(
      [f("cool-mod-1.2.0.kiln", { id: "cool-mod", version: "1.2.0", package: true }), f("sleepy.kiln", { id: "sleepy", disabled: true, package: true })],
      [m("cool-mod", { state: "Loaded", folder: "cool-mod-1.2.0.kiln" })],
    );
    expect(rows.map((r) => [r.key, r.folder?.package ?? null, r.loaded?.id ?? null])).toEqual([
      ["folder:cool-mod-1.2.0.kiln", true, "cool-mod"],
      ["folder:sleepy.kiln", true, null],
    ]);
    expect(FOLDER_NAME.test("cool-mod-1.2.0.kiln")).toBe(true);
  });

  test("a loaded mod's state word has a tone", () => {
    expect([stateTone("Loaded"), stateTone("Unloaded"), stateTone("Failed"), stateTone("load error"), stateTone(undefined)]).toEqual(["ok", "idle", "err", "ok", "idle"]);
  });

  test("an allowed origin is https, a host and maybe a port, nothing else", () => {
    for (const ok of ["https://github.com", "https://objects.githubusercontent.com", "https://example.org:8443", "https://example.org/"]) expect(originProblem(ok)).toBeNull();
    expect(originProblem("github.com")).toContain("https://host");
    expect(originProblem("http://example.org")).toBe("only https origins");
    expect(originProblem("https://example.org/mods")).toContain("nothing after it");
    expect(originProblem("https://example.org?x=1")).toContain("nothing after it");
    expect(originProblem("https://me:pw@example.org")).toContain("no user name");
  });

  test("a package's address is https and from an allowed origin (the server checks again)", () => {
    const origins = ["https://github.com", "https://example.org:8443"];
    expect(urlProblem("", origins)).toBeNull();
    expect(urlProblem("  https://github.com/x/y/releases/download/v1/mod.zip ", origins)).toBeNull();
    expect(urlProblem("https://example.org:8443/mod.zip", origins)).toBeNull();
    expect(urlProblem("https://example.org/mod.zip", origins)).toBe("Not from an allowed source (https://github.com, https://example.org:8443).");
    expect(urlProblem("http://github.com/mod.zip", origins)).toBe("An address that starts with https://.");
    expect(urlProblem("mod.zip", origins)).toBe("An address that starts with https://.");
    expect(urlProblem("https://github.com/mod.zip", [])).toBe("No source is allowed yet: add one under Sources.");
  });

  test("0.3.1: Remove is allowed on unlocked .kiln packages, blocked on locked ones, and disabled when waiting directly or via staged.replaces", () => {
    const unit = (u: string, x: Partial<UpdateUnit> = {}): UpdateUnit => ({
      unit: u, kind: "mod", folder: u.slice(4), id: "cool-mod", current: null, staged: null, previous: null, rollback: null, probation: null, open: false, ...x,
    });
    const pkgOn = f("cool-mod.kiln", { id: "cool-mod", package: true });
    const pkgOff = f("cool-mod-1.0.0.kiln", { id: "cool-mod", package: true, disabled: true });
    const folder = f("cool-mod", { id: "cool-mod" });
    const lockedPkg = f("kilnwarden-0.3.1.kiln", { id: "kilnwarden", package: true, locked: "needed by the panel" });

    expect(modFolderPath(pkgOn)).toBe("kiln/mods/cool-mod.kiln");
    expect(modFolderPath(pkgOff)).toBe("kiln/disabled/kiln/cool-mod-1.0.0.kiln");
    expect(modFolderPath(folder)).toBe("kiln/mods/cool-mod");

    expect(canShowRemove(pkgOn, true, true)).toBe(true);
    expect(canShowRemove(pkgOff, true, true)).toBe(true);
    expect(canShowRemove(folder, true, true)).toBe(true);
    expect(canShowRemove(lockedPkg, true, true)).toBe(false);
    expect(canShowRemove(pkgOn, false, true)).toBe(false);
    expect(canShowRemove(pkgOn, true, false)).toBe(false);
    expect(canShowRemove(null, true, true)).toBe(false);

    // idle installed package unit (listed by Kiln 32.25+ update_list) does not block Remove
    const idleUnit = unit("mod.cool-mod.kiln", { package: true, enabled: true, current: { version: "1.0.0" } });
    expect(isModWaiting(pkgOn, [idleUnit])).toBe(false);

    // direct staged change, rollback, or open transaction blocks Remove
    const directStaged = unit("mod.cool-mod.kiln", {
      package: true,
      staged: { version: "", from: "1.0.0", staged: "2026-12-09T00:00:00Z", by: "web:olivia", label: null, files: 0, bytes: 0, removal: true },
    });
    expect(isModWaiting(pkgOn, [directStaged])).toBe(true);
    expect(isModWaiting(folder, [directStaged])).toBe(false);

    // another unit's staged.replaces blocks Remove on the replaced folder and disabled .kiln (string or object form)
    const replacingUnit = unit("mod.cool-mod.kiln", {
      package: true,
      staged: {
        version: "1.2.0", from: "1.0.0", staged: "2026-12-09T00:00:00Z", by: "web:olivia", label: null, files: 1, bytes: 100, package: true,
        replaces: ["kiln/mods/cool-mod", { path: "kiln/disabled/kiln/cool-mod-1.0.0.kiln", id: "cool-mod" }],
      },
    });
    expect(stagedReplaces(replacingUnit)).toEqual(["kiln/mods/cool-mod", "kiln/disabled/kiln/cool-mod-1.0.0.kiln"]);
    expect(isModWaiting(folder, [replacingUnit])).toBe(true);
    expect(isModWaiting(pkgOff, [replacingUnit])).toBe(true);
    expect(isModWaiting(f("other-mod"), [replacingUnit])).toBe(false);

    // null/malformed entries in staged.replaces are ignored without throwing
    const withNulls = unit("mod.cool-mod.kiln", {
      package: true,
      staged: {
        version: "1.2.0", from: null, staged: "2026-12-09T00:00:00Z", by: "web:olivia", label: null, files: 1, bytes: 100, package: true,
        replaces: [null as unknown as string, "kiln/mods/cool-mod"],
      },
    });
    expect(stagedReplaces(withNulls)).toEqual(["kiln/mods/cool-mod"]);
    expect(isModWaiting(folder, [withNulls])).toBe(true);
  });

  test("a folder's name and a minisign public key have their shapes", () => {
    for (const ok of ["AutoLoot", "kiln-auto-loot", "a.b_c-1"]) expect(FOLDER_NAME.test(ok)).toBe(true);
    for (const no of ["", ".hidden", "a/b", "a b", "..", "x".repeat(65)]) expect(FOLDER_NAME.test(no)).toBe(false);
    expect(MINISIGN_KEY.test("RW" + "A".repeat(54))).toBe(true);
    expect(MINISIGN_KEY.test("RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3")).toBe(true);
    for (const no of ["", "RW", "XX" + "A".repeat(54), "RW" + "A".repeat(53), "RW" + "A".repeat(55), "untrusted comment: minisign public key"]) expect(MINISIGN_KEY.test(no)).toBe(false);
  });
});
