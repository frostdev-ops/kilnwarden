// (0.2.6; 0.2.7 on Kiln 0.2.0-dev.32.17's host seams) The panel's creature browser and "Place a Flame Altar here…" as the
// admin pages' host seams (launcher/src/api/admin.ts, "since 0.2.0-dev.32.17"), handed to configureAdmin in main.tsx:
//   AdminHost.creatureBrowse?(ctx: {current?, byGuid, hasStrength}) => Promise<{template, guid, level?, health?, damage?} | null>
//     every creature picker gets a "Browse" button that calls it
//   AdminHost.mapSpotItems?(spot: {x, z, ground?}) => {id, label, icon?, onSelect(spot)}[]
//     entries in the map's "This spot" menu
// 0.2.6's DOM bridges for Kiln 0.2.0-dev.32.16's pages are gone. What the seams open is drawn by <SeamHosts />
// (seams/SeamHosts.tsx), mounted once in the admin frame. No React here (types only), so the unit tests can load it.
import type { AdminCreatureBrowseContext, AdminCreatureBrowseResult, AdminMapSpot, AdminMapSpotItem } from "@kiln/admin-ui";
import { createStore } from "zustand";
import type { Choice } from "../creatures/CreatureBrowser";
import type { Spot } from "../bases/model";

/** What a creature picker tells the browser: its creature now, whether it picks by GUID (the Spawn page), and whether
 *  its form has level, health and damage (then the browser offers the tiers). */
export type CreatureBrowseContext = AdminCreatureBrowseContext;

/** The creature chosen: its template name and GUID, and, where the form has them, the level, health and damage. A key
 *  that is absent leaves the form's value as it is; null puts it back to the game's own. */
export type CreatureBrowseAnswer = AdminCreatureBrowseResult;

/** A spot on the admin map, as its menu knows it (the ground's height where the map has it). */
export type MapSpot = AdminMapSpot;

/** An entry the host adds to a spot's menu. */
export type MapSpotItem = AdminMapSpotItem;

export const PLACE_ALTAR = "bases.place_altar";
export const PLACE_ALTAR_ITEM = "kilnwarden.place-altar";
export const CREATURE_SPAWN = "creatures.creature_spawn";

/** Whether the creature browser offers strength presets (level, health and damage) for this picker: on the Spawn page
 *  (byGuid: true) setting strength also requires creatures.creature_spawn, while Raids, Spawners and Summon
 *  (byGuid: false) keep presets on whenever the form has strength fields. */
export function browsePresets(ctx: CreatureBrowseContext, mayCreatureSpawn: boolean): boolean {
  return ctx.hasStrength && (!ctx.byGuid || mayCreatureSpawn);
}

type Open =
  | { kind: "browse"; ctx: CreatureBrowseContext; resolve: (a: CreatureBrowseAnswer | null) => void }
  | { kind: "altar"; spot: Spot }
  | null;

/** What a seam has open, and whether this user may place altars (set by <SeamHosts /> from the session). */
export const seams = createStore<{ open: Open; mayPlaceAltar: boolean }>(() => ({ open: null, mayPlaceAltar: false }));

/** The browser's answer as the seam gives it. */
export function answerOf(choice: Choice): CreatureBrowseAnswer {
  const a: CreatureBrowseAnswer = { template: choice.creature.name, guid: choice.creature.guid };
  if (choice.values) Object.assign(a, { level: choice.values.level, health: choice.values.health, damage: choice.values.damage });
  return a;
}

/** Opens the creature browser; the answer, or null when it was closed without a choice. One at a time: a second call
 *  answers the first with null. */
export function creatureBrowse(ctx: CreatureBrowseContext): Promise<CreatureBrowseAnswer | null> {
  const before = seams.getState().open;
  if (before?.kind === "browse") before.resolve(null);
  return new Promise((resolve) => seams.setState({ open: { kind: "browse", ctx, resolve } }));
}

/** The browser was closed (null) or a creature chosen: the caller's promise gets it, the browser goes. */
export function answerBrowse(answer: CreatureBrowseAnswer | null): void {
  const open = seams.getState().open;
  if (open?.kind !== "browse") return;
  seams.setState({ open: null });
  open.resolve(answer);
}

/** Opens the Flame Altar dialog at a spot (the map's, with its ground where the map knows it). */
export function openAltar(spot: MapSpot): void {
  seams.setState({ open: { kind: "altar", spot: { x: spot.x, z: spot.z, h: spot.ground ?? null } } });
}

/** The entries for a spot's menu: "Place a Flame Altar here…" for a user with bases.place_altar, else none. The dialog
 *  opens at the spot as the menu knows it when the entry is chosen (its ground included, where it came in late). */
export function mapSpotItems(spot: MapSpot, icon?: MapSpotItem["icon"]): MapSpotItem[] {
  if (!seams.getState().mayPlaceAltar) return [];
  return [{ id: PLACE_ALTAR_ITEM, label: "Place a Flame Altar here…", icon, onSelect: (at) => openAltar(at ?? spot) }];
}

export function closeSeam(): void {
  const open = seams.getState().open;
  if (open?.kind === "browse") answerBrowse(null);
  else seams.setState({ open: null });
}
