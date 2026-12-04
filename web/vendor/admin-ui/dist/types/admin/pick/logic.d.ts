/** A short fact after an entry's name: its kind, its level, "boss", its category. */
export interface PickTag {
    label: string;
    /** a k-tone-* word (ok, warn, err, info, idle, ember, gold) */
    tone?: string;
    title?: string;
}
/** One entry of a picker's list. */
export interface PickOption<T = unknown> {
    /** what is stored and sent: a template name, a GUID, an item id as text, a SteamID64 */
    id: string;
    /** what players see */
    name: string;
    /** a small second text that is a fact, not an id (a permission node's description, a team's member count); none
     *  by default */
    sub?: string;
    /** what it is inside the game (a debug name and number, a template name, a SteamID64): never drawn as text (owner
     *  2026-11-29), only the row's and the box's hover title and their screen-reader description, and a search key.
     *  Default: the id where it is not the name; "" for none. */
    ref?: string;
    tags?: PickTag[];
    /** entries of one group are listed together under this heading */
    group?: string;
    /** more words to find it by (never shown): a GUID, a faction, a debug name */
    keywords?: string;
    /** a class for the name (a rarity's colour: ka-rarity-rare) */
    tone?: string;
    /** what its picture is looked up by (an item's debug name); none: the neutral tile */
    icon?: string | null;
    /** the name is only a guess made from a debug name (./names.tsx): drawn as one */
    guess?: boolean;
    /** what it also goes by, exactly (never shown as its name): its debug name, its registry id. Typed or pasted whole,
     *  one of these is this entry, not a raw id beside it. */
    aliases?: readonly string[];
    /** the row it was made from */
    data?: T;
}
/** Lower case, without accents: "Élan" is found by "elan". */
export declare function fold(text: string): string;
/** What an option is inside the game, for its hover title and screen-reader description: its `ref`, else its id
 *  where that is not its name; null for none. Never drawn as text. */
export declare function optionRef(o: Pick<PickOption, "id" | "name" | "ref">): string | null;
/** The options that match `query`, best first; all of them in their own order for an empty query. */
export declare function rankOptions<O extends PickOption>(options: readonly O[], query: string): O[];
/** The ranked options in groups, each group where its first option stands (ungrouped ones as ""). At most `limit`
 *  options are kept; `more` says how many were left out. */
export declare function groupOptions<O extends PickOption>(ranked: readonly O[], limit?: number): {
    groups: {
        name: string;
        options: O[];
    }[];
    more: number;
};
/** The option a stored id belongs to (ids compare without case: GUIDs and hex ids are written both ways); null: none. */
export declare function optionFor<O extends PickOption>(options: readonly O[], id: string | null | undefined): O | null;
/** Exact ids take precedence, then names, then what an entry also goes by (its debug name). A name or an alias that
 *  several entries share needs an explicit choice from the list. */
export declare function exactPick<O extends PickOption>(options: readonly O[], text: string): O | "ambiguous" | null;
/** True when the text is exactly an entry of the list (its id, its name, or what it also goes by): nothing to offer
 *  "as typed" beside it. */
export declare function isExact(options: readonly PickOption[], text: string): boolean;
export interface ListState {
    open: boolean;
    /** the highlighted row; -1: none */
    at: number;
}
/** What a key does besides moving the highlight: "pick" the highlighted row, take the text as "typed" (a raw id), or
 *  "revert" the text to the stored entry's name. */
export type KeyAction = "none" | "pick" | "typed" | "revert";
/** One key in the picker's text box. `count`: the rows listed. `handled`: the key is the picker's (the caller stops it
 *  there); Esc with the list closed and Tab are not, so a dialog still closes and the focus still moves on. */
export declare function keyStep(s: ListState, key: string, count: number): {
    state: ListState;
    action: KeyAction;
    handled: boolean;
};
export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}
/** Where the open list stands in the window (px, for `position: fixed`): under its box and at least `LIST_MIN_WIDTH`
 *  wide, so a picker in a narrow column (a 300 px aside) still shows whole rows; moved left where it would leave the
 *  window; above the box where there is little room below and more above; never taller than what fits. `top` is set
 *  for a list below its box, `bottom` (from the window's foot) for one above it. On a phone-width window it is a
 *  sheet: the window's whole width, from under the box to the window's foot. */
export interface ListPlace {
    sheet: boolean;
    above: boolean;
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
}
export declare const LIST_MIN_WIDTH = 360;
export declare const LIST_MAX_HEIGHT = 360;
/** A window this wide or narrower shows the list as a sheet. */
export declare const SHEET_BELOW = 640;
export declare function placeList(box: Box, view: {
    width: number;
    height: number;
}): ListPlace;
/** True while a box can be seen: it overlaps every one of `clips` (the window and each box around it that scrolls or
 *  cuts off what overflows it). A list whose box was scrolled away is not drawn: drawn on the body, it would float over
 *  the page's head or foot with no box to belong to. */
export declare function inView(box: Box, clips: readonly Box[]): boolean;
/** A node as far as listHost walks it (a DOM node; a plain object in the tests). */
export interface HostNode {
    parentNode: HostNode | null;
    getAttribute?: (name: string) => string | null;
}
/** Where a picker's open list is drawn: in the modal dialog the picker is in (its element with aria-modal="true"),
 *  else (null) on the page's body. While an aria-modal dialog is open, screen readers leave out everything outside it,
 *  so a list on the body would be out of their reach (the options aria-activedescendant names); inside the dialog it
 *  is still `position: fixed` (a dialog has no transform once it has opened), above the dialog's own content. */
export declare function listHost<N extends HostNode>(from: N | null): N | null;
/** True when a text reads as an id somebody pasted (a GUID, a number, a hex id, a debug name with `_`, a Kiln id with
 *  `:`, a dotted node), not as a name somebody is half way through typing. */
export declare function looksLikeId(text: string): boolean;
/** What leaving the text box does with its text: "pick" the entry whose name or id it is exactly, keep a pasted "raw"
 *  id as typed, "clear" the choice when the box was emptied, or "revert" (nothing changes: the text is the stored
 *  entry's own, a half-typed name, or a name several entries share). */
export declare function pickOnBlur<O extends PickOption>(options: readonly O[], text: string, value: string): {
    kind: "pick";
    option: O;
} | {
    kind: "raw";
    id: string;
} | {
    kind: "clear";
} | {
    kind: "revert";
};
export interface StepRule {
    min?: number;
    max?: number;
    /** the value must be more than this (a factor above 0): a step never lands on it or below, the box refuses it */
    above?: number;
    /** default 1 */
    step?: number;
    integer?: boolean;
    /** where a step from an empty box lands; default the lower end, else 0 */
    start?: number;
}
/** A stepper's value after one press of its minus (-1) or plus (1) button: one step on the grid of the step's
 *  multiples (300 s by 30 goes to 330 even where the range starts at 10), inside the range (a step past an end stops
 *  at it), without float dust. A value between two steps goes to the next one that way. A step that would land on
 *  `above` or below it leaves the value as it is. */
export declare function stepValue(value: number | null | undefined, dir: -1 | 1, r: StepRule): number;
/** How long a value applied to the server as it is changed (a Content or Game data field) waits for the next change. */
export declare const SETTLE_MS = 450;
/** A value that goes to the server as an admin changes it (Content, Game data: no Set button), but not one call per
 *  click: a change is sent once the changes stop for `ms` (ten presses of a stepper's plus are one call, with the last
 *  value; there and back again is none), or at once with `flush` (the focus left the control, the page goes). One call
 *  at a time: a change made while one is on its way goes after it, and only the newest. `idle` runs when nothing waits
 *  or is on its way any more (the control then shows the server's value again). */
export declare class Settle<V> {
    private readonly o;
    private want;
    private busy;
    private timer;
    constructor(o: {
        ms: number;
        send: (v: V) => Promise<unknown>;
        current: () => V;
        same: (a: V, b: V) => boolean;
        idle?: () => void;
    });
    change(v: V): void;
    flush(): void;
    private go;
}
