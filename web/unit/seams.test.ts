// (0.2.6; 0.2.7 handed to the admin pages) The creature browser and "Place a Flame Altar here…" as Kiln
// 0.2.0-dev.32.17's host seams (src/seams/api.ts): AdminHost.creatureBrowse and AdminHost.mapSpotItems.
import { afterEach, describe, expect, test } from "bun:test";
import { PLACE_ALTAR_ITEM, answerBrowse, answerOf, closeSeam, creatureBrowse, mapSpotItems, seams } from "../src/seams/api";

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
