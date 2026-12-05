import { type AdminCall, type AdminPos } from "../../api/admin";
import type { ServerId } from "../../api/shared";
/** The creature admin pages, by route segment: Kilnwarden only, never in the launcher's own page list. */
export declare const CREATURES_ADMIN_PAGES: readonly ["spawners", "raids"];
/** The creature admin ops (all new in 0.2.0-dev.31.33 apart from creature_spawn, which gained fields). */
export declare const CREATURES_ADMIN_OPS: readonly ["places_list", "places_set", "places_remove", "spawners_list", "spawners_set", "spawners_remove", "spawners_reset", "groups_list", "groups_set", "groups_remove", "raids_list", "raids_set", "raids_remove", "raid_launch", "raid_stop"];
export type CreaturesAdminOp = (typeof CREATURES_ADMIN_OPS)[number];
/** The creature admin's KAP data topics. */
export declare const CREATURES_ADMIN_TOPICS: readonly ["spawners", "raids"];
export declare const LIMITS: {
    readonly nameMax: 48;
    readonly noteMax: 256;
    readonly places: 128;
    readonly spawners: number;
    readonly groups: number;
    readonly groupLines: number;
    readonly raids: number;
    readonly count: {
        readonly min: 1;
        readonly max: number;
    };
    readonly summonCount: {
        readonly min: 1;
        readonly max: number;
    };
    /** A creature's level: a whole number from 1, with no upper end of Kiln's (since 0.2.0-dev.32.17; the game keeps a
     *  creature at most at its template's Level_Max, Kiln.Admin CreatureOrders.Level). Health and damage are factors
     *  above 0 (1 = the game's), with no ends of Kiln's either: only 0, below and not-a-number mean nothing. */
    readonly level: {
        readonly min: 1;
    };
    readonly respawnSeconds: {
        readonly min: 0;
        readonly max: number;
        readonly default: 300;
    };
    readonly radius: {
        readonly min: 0;
        readonly max: number;
        readonly default: 128;
    };
    readonly spread: {
        readonly min: 0;
        readonly max: number;
        readonly default: 4;
    };
    readonly everyMinutes: {
        readonly min: 0;
        readonly max: number;
    };
    readonly warnSeconds: {
        readonly min: 0;
        readonly max: number;
        readonly default: 30;
    };
    readonly raidMinutes: 15;
};
export interface Place {
    name: string;
    pos: AdminPos;
    note: string;
}
/** "game": the template's own loot; "none": no loot; else a loot label collection's GUID. */
export type Loot = "game" | "none" | (string & {});
export interface SpawnerInput {
    id?: string;
    name: string;
    what: string;
    place?: string | null;
    x?: number;
    y?: number;
    z?: number;
    count: number;
    level?: number | null;
    health?: number | null;
    damage?: number | null;
    respawnSeconds: number;
    radius: number;
    spread?: number;
    enabled: boolean;
}
export interface SpawnerStatus {
    id: string;
    alive: number;
    /** a player is within the radius now */
    active: boolean;
    /** Unix milliseconds of the next respawn, or null */
    nextRespawnAt: number | null;
    error: string | null;
}
export interface Spawner extends Required<Omit<SpawnerInput, "x" | "y" | "z" | "place">> {
    place: string | null;
    x?: number;
    y?: number;
    z?: number;
    /** where it stands now (its place's position), or null when the place is gone */
    pos: AdminPos | null;
    status: SpawnerStatus;
}
export interface SpawnersTopic {
    at: number;
    alive: number;
    spawners: SpawnerStatus[];
}
export interface GroupLine {
    what: string;
    count: number;
    level?: number | null;
    health?: number | null;
    damage?: number | null;
    loot: Loot;
}
export interface Group {
    name: string;
    lines: GroupLine[];
    /** creatures in all lines (answers only) */
    size?: number;
}
export interface RaidInput {
    id?: string;
    name: string;
    group: string;
    zone?: string | null;
    place?: string | null;
    /** null: no schedule (launched by hand only) */
    everyMinutes?: number | null;
    onlyWhenOccupied: boolean;
    warnSeconds: number;
    enabled: boolean;
}
export interface Raid extends Required<Omit<RaidInput, "zone" | "place" | "everyMinutes">> {
    zone: string | null;
    place: string | null;
    everyMinutes: number | null;
    /** Unix ms of the next scheduled run, or null */
    nextAt: number | null;
    /** due, but nobody is inside its target */
    waiting: boolean;
    /** the run id while it runs */
    running: string | null;
}
export type RaidPhase = "warning" | "spawning" | "fighting" | "over";
export interface RaidRun {
    run: string;
    /** the saved raid's id, null for a launch of a group */
    raid: string | null;
    name: string;
    group: string;
    target: string;
    pos: AdminPos;
    phase: RaidPhase;
    /** Unix ms: when the creatures come (after the warning) */
    startsAt: number;
    /** Unix ms: when it ends at the latest */
    endsAt: number;
    alive: number;
    pending: number;
    total: number;
    killed: number;
    failed: number;
    error: string | null;
    endReason: string | null;
    endedAt: number | null;
}
export interface RaidsList {
    raids: Raid[];
    active: RaidRun[];
    recent: RaidRun[];
    /** raids_set only (0.2.0-dev.32.1): the raid was kept, with this to say (its zone is a calm zone) */
    warning?: string;
}
export interface RaidsTopic {
    at: number;
    alive: number;
    active: RaidRun[];
}
export type RaidLaunchArgs = {
    id: string;
    warnSeconds?: number;
} | {
    group: string;
    zone?: string;
    place?: string;
    name?: string;
    warnSeconds?: number;
};
export interface CreatureSpawnArgs {
    what: string;
    x?: number;
    y?: number;
    z?: number;
    place?: string;
    count?: number;
    level?: number;
    health?: number;
    damage?: number;
}
export interface CreatureSpawnResult {
    what: string;
    entities: number[];
    level: number | null;
    health: number | null;
    damage: number | null;
}
/** Typed calls of the creature admin ops on a server's session (useCreaturesAdmin for the provider's). */
export declare function creaturesAdmin(call: AdminCall): {
    placesList: () => Promise<Place[]>;
    placesSet: (p: {
        name: string;
        x: number;
        y: number;
        z: number;
        note?: string;
    }) => Promise<Place[]>;
    placesRemove: (name: string) => Promise<Place[]>;
    spawnersList: () => Promise<Spawner[]>;
    spawnersSet: (s: SpawnerInput) => Promise<Spawner[]>;
    spawnersRemove: (id: string) => Promise<Spawner[]>;
    /** one spawner, or (no id) every spawner, starts over */
    spawnersReset: (id?: string) => Promise<Spawner[]>;
    groupsList: () => Promise<Group[]>;
    groupsSet: (g: Group) => Promise<Group[]>;
    groupsRemove: (name: string) => Promise<Group[]>;
    raidsList: () => Promise<RaidsList>;
    raidsSet: (r: RaidInput) => Promise<RaidsList>;
    raidsRemove: (id: string) => Promise<RaidsList>;
    raidLaunch: (a: RaidLaunchArgs) => Promise<RaidRun>;
    /** a run id or a raid id; none: every running raid */
    raidStop: (id?: string) => Promise<RaidsList>;
    creatureSpawn: (a: CreatureSpawnArgs) => Promise<CreatureSpawnResult>;
};
export type CreaturesAdmin = ReturnType<typeof creaturesAdmin>;
export declare function useCreaturesAdmin(serverId?: ServerId): CreaturesAdmin;
/** `min`/`max`: the range (either end may be missing); `above`: the value must be more than this. */
export type Problem = {
    field: string;
    min?: number;
    max?: number;
    above?: number;
} | null;
/** The first field of a name that is out of the rules (1-48 characters, no control characters). */
export declare function nameProblem(name: string, field?: string): Problem;
/** Level, health and damage: only what means nothing (a level that is not a whole number from 1, a factor of 0 or
 *  below, not a number); Kiln.Admin refuses the same and takes any other value (since 0.2.0-dev.32.17). */
export declare function factorsProblem(o: {
    level?: number | null;
    health?: number | null;
    damage?: number | null;
}): Problem;
export declare function spawnerProblem(s: SpawnerInput): Problem;
export declare function groupProblem(g: Group): Problem;
export declare function raidProblem(r: RaidInput): Problem;
/** The latest push of a data topic ("spawners", "raids") while the component is mounted; null until the first push,
 *  and always null when the server does not offer the topic (then poll the list op instead). */
export declare function useAdminTopic<T>(topic: (typeof CREATURES_ADMIN_TOPICS)[number], serverId?: ServerId): T | null;
/** A list's status rows with the newer ones of a topic push laid over them (by id). */
export declare function withLive<S extends {
    id: string;
    status: SpawnerStatus;
}>(list: S[] | undefined, live: SpawnersTopic | null): S[];
