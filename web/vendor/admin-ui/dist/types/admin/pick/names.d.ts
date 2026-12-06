import { type ReactNode } from "react";
import { type AdminGameNames } from "../../api/admin";
/** A name to show, and whether it is only a guess made from a debug name. */
export interface Label {
    name: string;
    guess: boolean;
}
export type GameNames = AdminGameNames;
/** True for a text that reads as a debug name (words joined by underscores), not as a name players see. */
export declare function looksLikeDebugName(text: string | null | undefined): boolean;
/** A readable name made from a debug name, for an entry nobody has a display name for: the kind words go
 *  ("Material_", "Weapon_", "Enemy_Wildlife_"), the tier and level move into brackets at the end, the words are
 *  spaced and capitalized: "Material_T2_Ore_Copper" -> "Copper Ore (T2)". A guess, never the game's name: show it
 *  through <Name> (or with `Label.guess`), which marks it. */
export declare function prettyDebugName(debug: string | null | undefined): string;
export interface NameSources {
    /** the host's game names (useGameNames) */
    game?: GameNames | null;
    /** display names of the items mods add, by debug name (common.tsx useModItemNames) */
    mod?: ReadonlyMap<string, string>;
}
/** An item number from what an op gives for it: a number, its decimal text, or a registry's hex id ("0x138dce9f"). */
export declare function itemNumber(id: number | string | null | undefined): number | null;
/** What an item is called. `name`: what the server said (an older Kiln.Admin, or an item its catalog does not know,
 *  sends the debug name there); `debug`: its debug name. */
export declare function itemLabel(i: {
    id?: number | string | null;
    debug?: string | null;
    name?: string | null;
}, src?: NameSources): Label;
/** What a creature is called: the catalog's display name; without one, a guess from its template name. */
export declare function creatureLabel(c: {
    name: string;
    display?: string | null;
}): Label;
/** A registry or game data entry as the server lists it (pick/EntryPicker.tsx EntryHit, content_entry). */
export interface NamedEntry {
    kind: string;
    /** the entry's id ("0x138dce9f": for an item or its loot data, the item's number) */
    id?: string | null;
    /** its debug name */
    name: string;
    /** the name players see, where the server knows one (an item's; a recipe's: what it makes; a creature template's) */
    display?: string | null;
    /** the number of the item it stands for (an item or its loot: itself; a recipe: its first result) */
    item?: number | null;
    /** that item's debug name (its icon's key) */
    icon?: string | null;
}
/** What a registry or game data entry is called: an item's name, a recipe's result's name, the server's display name
 *  for anything else it has one for; else a guess from the entry's debug name. */
export declare function entryLabel(h: NamedEntry, src?: NameSources): Label;
/** A label as text in a row, a cell or a title: a real name as it is; a guess in its subtle style, with a tooltip that
 *  says what it is. `rawId`: what it is inside the game (its debug name, its number), never drawn as text: only the
 *  name's hover title, which is also its accessible description. No hidden copy of it: a visually hidden one was read
 *  twice by screen readers (the text, then the title), was found by Ctrl+F and getByText as an invisible match, went
 *  into the names of the headings and rows around it, and was copied with the name. */
export declare function Name({ label, rawId }: {
    label: Label;
    rawId?: string | null;
}): ReactNode;
/** A UI language ("de", "pt-BR", "zh-cn") as the game art's names file keys it ("de-de", "pt-br", "zh-cn"); English
 *  for a language the game has no texts in. */
export declare function gameNamesKey(language: string, available?: readonly string[]): string;
/** The item names of one UI language from the launcher's game art names file (`names/names.json`:
 *  `{format: 1, languages: {"en-us": {items: {"<item number>": name}}}}`, docs/kiln/launcher/gameart.md), with the
 *  game's English where that language has no name. Null for anything that is not that file, or has no names. */
export declare function pickGameNames(file: unknown, language: string): GameNames | null;
/** The host's game names for a UI language (null: this host has none, or it failed). Read once per language; none is
 *  asked again on the next call. */
export declare function loadGameNames(language: string, revision?: string): Promise<GameNames | null>;
/** The current language's names; refresh an open picker when the host replaces the game's extracted names. */
export declare function useGameNames(): GameNames | null;
