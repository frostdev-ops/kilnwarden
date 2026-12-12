import type { SchemaSnapshot } from "../api/shared";
/** What `locked-settings.json` holds: the whole file. */
export interface LockRules {
    lockAll: boolean;
    lock: string[];
    unlock: string[];
}
export declare const NO_RULES: LockRules;
/** The config and file the rules live in (Kiln's own, so `config_set` writes it live and the launcher's file editor offline). */
export declare const LOCK_CONFIG_ID = "locked-settings";
export declare const LOCK_FILE = "locked-settings.json";
/** Why an entry is locked or not (`config_locks` entries[].by). */
export type LockBy = "entry" | "config" | "mod" | "lockAll" | "synced" | "none" | "never";
export interface LockDecision {
    locked: boolean;
    by: LockBy;
}
export type ConfigKindName = "common" | "server" | "client";
/** `running`: registered on the server; `file`: a schema snapshot with its values file; `defaults`: a snapshot alone. */
export type ConfigSource = "running" | "file" | "defaults";
export interface LockableSection {
    path: string;
    comment: string | null;
    synced: boolean;
    personal: string | null;
}
export interface LockableEntry {
    path: string;
    type: string;
    comment: string | null;
    synced: boolean;
    personal: string | null;
    locked: boolean;
    by: LockBy;
}
export interface LockableConfig {
    id: string;
    mod: string;
    modName: string | null;
    kind: ConfigKindName;
    source: ConfigSource;
    perWorld?: boolean;
    /** A snapshot or its values file that could not be read (the config is then listed but not sent). */
    error?: string | null;
    sections: LockableSection[];
    entries: LockableEntry[];
}
/** Kiln.Admin's `config_locks` answer (docs/kiln/launcher/admin-protocol.md). */
export interface ConfigLocksView {
    config: "locked-settings";
    /** Full path of the lock file; "" before it exists. */
    file: string;
    /** The lock file's LastError (bad JSON). */
    error: string | null;
    lockAll: boolean;
    lock: string[];
    unlock: string[];
    configs: LockableConfig[];
    /** What the server sends now; `skipped`: ids of configs over the message limit. */
    serving: {
        stateId: number;
        configs: number;
        skipped: string[];
    } | null;
}
export declare const isNeverLocked: (configId: string) => boolean;
/** Kiln's own configs (mod id "kiln") are reached by a config or entry rule only, never by `lockAll` or `mod:`. */
export declare const isKilnMod: (modId: string) => boolean;
type Rule = {
    kind: "mod";
    mod: string;
} | {
    kind: "config";
    config: string;
} | {
    kind: "entry";
    config: string;
    path: string;
    segments: number;
};
/** One item of `lock` or `unlock`; null for an empty one. (`mod:` is matched in any case, ids and paths are not case sensitive.) */
export declare function parseRule(raw: string): Rule | null;
export type Decider = (modId: string, configId: string, path: string, synced: boolean) => LockDecision;
/** `decide` for many entries: the rules are read once. */
export declare function makeDecider(rules: LockRules): Decider;
/** Whether a server with `rules` locks the entry `path` of config `configId` (of mod `modId`), and why. `synced`: the
 *  author's [Synced] on it (pass false for a client config: it is never synced by itself). */
export declare function decide(rules: LockRules, modId: string, configId: string, path: string, synced: boolean): LockDecision;
/** `configs` with every entry's `locked` and `by` as `rules` decide them (the live view's own answer has the same). */
export declare function decideAll(rules: LockRules, configs: LockableConfig[]): LockableConfig[];
/** The rules of a values document (`config_read`'s `values`, or the lock file's JSON); anything missing or of the wrong
 *  kind is as Kiln reads it: no rule. */
export declare function parseRules(values: unknown): LockRules;
export declare const sameRules: (a: LockRules, b: LockRules) => boolean;
/** What to write (`config_set` of `locked-settings`: one call per item) to get from `prev` to `next`. Order: the switch,
 *  then the exceptions, then the locks. */
export declare function ruleWrites(prev: LockRules, next: LockRules): {
    path: "lockAll" | "lock" | "unlock";
    value: boolean | string[];
}[];
/** The page's first switch. */
export declare function toggleAll(rules: LockRules, on: boolean): LockRules;
/** A mod's switch: `on` locks every entry of its configs, off unlocks them. */
export declare function toggleMod(rules: LockRules, configs: LockableConfig[], modId: string, on: boolean): LockRules;
/** A config's switch. */
export declare function toggleConfig(rules: LockRules, configs: LockableConfig[], configId: string, on: boolean): LockRules;
/** An entry's switch: its own rule only (a section's rule stays, and the entry's rule goes beyond it). */
export declare function toggleEntry(rules: LockRules, configs: LockableConfig[], configId: string, path: string, on: boolean): LockRules;
export type SwitchState = "on" | "off" | "mixed";
/** How many entries of `configs` the rules lock, of how many. */
export declare function lockCounts(rules: LockRules, configs: LockableConfig[]): {
    locked: number;
    total: number;
};
export declare function configState(rules: LockRules, config: LockableConfig): SwitchState;
export declare function modState(rules: LockRules, configs: LockableConfig[], modId: string): SwitchState;
/** What a click on a switch does: a mixed one locks. */
export declare const clickTarget: (state: SwitchState) => boolean;
/** What the page says about an entry besides its switch. `personal`: the author's `[Personal("why")]` (the reason can be
 *  empty); `client`: a client config is itself a hint that its settings are the player's own; `synced`: the author's
 *  [Synced] (a lock stays on unless the server unlocks it). A hint never stops a lock. */
export type LockHint = {
    kind: "personal";
    reason: string;
} | {
    kind: "client";
} | {
    kind: "synced";
};
export declare function entryHints(config: LockableConfig, entry: LockableEntry): LockHint[];
/** A setting's name from its key: `pvp.damageFactor` is "Damage Factor" (the settings forms do the same). */
export declare function entryName(path: string): string;
export interface ModGroup {
    mod: string;
    /** The mod's own name, else its id. */
    name: string;
    configs: LockableConfig[];
}
/** The configs grouped by mod, mods by name (Kiln's own last). Kiln's sync switches and the lock file are not listed. */
export declare function groupByMod(configs: LockableConfig[], names?: ReadonlyMap<string, string>): ModGroup[];
/** One schema snapshot of the server's config folder, as the offline page read it. `hasFile`: its values file exists. */
export interface OfflineSnapshot {
    schema: SchemaSnapshot;
    hasFile: boolean;
    modName?: string | null;
}
/** What a stopped server can lock, from the snapshots in its `kiln/config/.schema` (Kiln's own reading of them, when it
 *  runs: `ConfigLocks.ReadOffline`): Kiln's configs only (not EMF's) of a kind it knows, with every entry's decision. */
export declare function assembleOffline(rules: LockRules, snapshots: OfflineSnapshot[]): LockableConfig[];
/** A client config of the player's own profile the server can take ("Use my settings"). */
export interface OwnConfig {
    /** The values file in the profile's config folder (and the server's). */
    file: string;
    id: string;
    mod: string;
    /** The mod's name, when the profile knows it. */
    modName?: string | null;
    /** How many settings it has. */
    entries: number;
}
/** The player's client configs the page offers: those of a mod the server has (one with a config there, or one of
 *  `serverMods`: the server's mod ids, for a mod whose only config is a client one), and that the server lacks
 *  (`missing`) or has only as defaults (a snapshot without its values file: `fill`). */
export declare function ownOffers(own: OwnConfig[], server: LockableConfig[], serverMods?: Iterable<string>): {
    missing: OwnConfig[];
    fill: OwnConfig[];
};
export {};
