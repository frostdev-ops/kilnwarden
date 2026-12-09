// (0.2.6; 0.2.7 handed to the admin pages) The creature browser and "Place a Flame Altar here…" as Kiln
// 0.2.0-dev.32.17's host seams (src/seams/api.ts): AdminHost.creatureBrowse and AdminHost.mapSpotItems.
import { afterEach, describe, expect, test } from "bun:test";
import { CREATURE_SPAWN, PLACE_ALTAR_ITEM, answerBrowse, answerOf, browsePresets, closeSeam, creatureBrowse, mapSpotItems, seams } from "../src/seams/api";
import { can } from "../src/state/session";
import type { Me } from "../src/api/types";

const wolf = { guid: "0a8f6b1e-0000-4000-8000-000000000001", name: "Enemy_Wildlife_Wolf_T2", display: "Wolf", kind: "wildlife" };
afterEach(() => seams.setState({ open: null, mayPlaceAltar: false }));

describe("creatureBrowse", () => {
  test("opens the browser with the picker's context and answers with the choice", async () => {
    const p = creatureBrowse({ current: "Wolf", byGuid: false, hasStrength: true });
    const open = seams.getState().open;
    expect(open?.kind).toBe("browse");
    expect(open?.kind === "browse" && open.ctx).toEqual({ current: "Wolf", byGuid: false, hasStrength: true });
    answerBrowse(answerOf({ creature: wolf, tier: null, values: { level: null, health: 4, damage: 1.75 } }));
    expect(await p).toEqual({ template: "Enemy_Wildlife_Wolf_T2", guid: wolf.guid, level: null, health: 4, damage: 1.75 });
    expect(seams.getState().open).toBeNull();
  });
  test("without level, health and damage in the form, the answer has none of them (the form's stay as they are)", () => {
    expect(answerOf({ creature: wolf, tier: null, values: null })).toEqual({ template: "Enemy_Wildlife_Wolf_T2", guid: wolf.guid });
  });
  test("closed without a choice: null; a second browse answers the first with null", async () => {
    const first = creatureBrowse({ byGuid: true, hasStrength: false });
    const second = creatureBrowse({ byGuid: false, hasStrength: false });
    expect(await first).toBeNull();
    closeSeam();
    expect(await second).toBeNull();
  });
});

describe("browsePresets", () => {
  const userWith = (permissions: string[], owner = false): Me => ({
    id: "u1", name: "u", roles: [], owner, permissions, commandLevel: "none", twoFactor: false, recoveryCodesLeft: 0,
    restriction: null, steamId: null,
    session: { handle: "h1", via: "password", expires: "", reauthenticatedUntil: null },
  });

  test("Spawn page (byGuid: true, hasStrength: true) hides presets when the user has only spawn.spawn", () => {
    const spawnOnly = userWith(["spawn.spawn"]);
    expect(browsePresets({ byGuid: true, hasStrength: true }, can(spawnOnly, CREATURE_SPAWN))).toBe(false);
  });

  test("Spawn page (byGuid: true, hasStrength: true) shows presets with creatures.creature_spawn (or owner), and hides them when creature_spawn op is unavailable", () => {
    const both = userWith(["spawn.spawn", CREATURE_SPAWN]);
    const owner = userWith([], true);
    expect(browsePresets({ byGuid: true, hasStrength: true }, can(both, CREATURE_SPAWN) && true)).toBe(true);
    expect(browsePresets({ byGuid: true, hasStrength: true }, can(owner, CREATURE_SPAWN) && true)).toBe(true);
    expect(browsePresets({ byGuid: true, hasStrength: true }, can(owner, CREATURE_SPAWN) && false)).toBe(false);
  });

  test("Raids, Spawners and Summon (byGuid: false, hasStrength: true) keep presets on with or without creatures.creature_spawn", () => {
    const spawnOnly = userWith(["spawn.spawn"]);
    const both = userWith(["spawn.spawn", CREATURE_SPAWN]);
    expect(browsePresets({ byGuid: false, hasStrength: true }, can(spawnOnly, CREATURE_SPAWN))).toBe(true);
    expect(browsePresets({ byGuid: false, hasStrength: true }, can(both, CREATURE_SPAWN))).toBe(true);
  });

  test("hasStrength: false keeps presets off regardless of page or permission", () => {
    const both = userWith(["spawn.spawn", CREATURE_SPAWN]);
    expect(browsePresets({ byGuid: true, hasStrength: false }, can(both, CREATURE_SPAWN))).toBe(false);
    expect(browsePresets({ byGuid: false, hasStrength: false }, can(both, CREATURE_SPAWN))).toBe(false);
    expect(browsePresets({ byGuid: false, hasStrength: false }, false)).toBe(false);
  });
});

describe("mapSpotItems", () => {
  test("nothing for a user without bases.place_altar", () => {
    expect(mapSpotItems({ x: 3100, z: 2000 })).toEqual([]);
  });
  test("Place a Flame Altar here…, which opens the dialog for that spot (the ground where the map knows it)", () => {
    seams.setState({ mayPlaceAltar: true });
    const items = mapSpotItems({ x: 3100, z: 2000, ground: 836 });
    expect(items.map((i) => [i.id, i.label])).toEqual([[PLACE_ALTAR_ITEM, "Place a Flame Altar here…"]]);
    items[0].onSelect({ x: 3100, z: 2000, ground: 836 });
    expect(seams.getState().open).toEqual({ kind: "altar", spot: { x: 3100, z: 2000, h: 836 } });
    seams.setState({ open: null });
    mapSpotItems({ x: 1, z: 2 })[0].onSelect({ x: 1, z: 2 });
    expect(seams.getState().open).toEqual({ kind: "altar", spot: { x: 1, z: 2, h: null } });
  });
  test("the spot as the menu knows it when the entry is chosen: a height that came in after the menu opened", () => {
    seams.setState({ mayPlaceAltar: true });
    const [item] = mapSpotItems({ x: 3100, z: 2000 }, "flame");
    expect(item.icon).toBe("flame");
    item.onSelect({ x: 3100, z: 2000, ground: 790 });
    expect(seams.getState().open).toEqual({ kind: "altar", spot: { x: 3100, z: 2000, h: 790 } });
  });
});
