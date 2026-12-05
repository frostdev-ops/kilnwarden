import { type AdminCall, type AdminPos } from "../../api/admin";
import type { ServerId } from "../../api/shared";
/** The protection admin pages, by route segment: Kilnwarden only, never in the launcher's own page list. */
export declare const PROTECT_ADMIN_PAGES: readonly ["teams", "bases"];
/** The protection ops, all new in 0.2.0-dev.31.33 (zones_add and zones_list gained fields; they stay where they are). */
export declare const PROTECT_ADMIN_OPS: readonly ["teams_list", "teams_set", "teams_remove", "teams_member", "pvp_get", "pvp_set", "bases_list", "bases_set", "objects_list", "objects_protect", "objects_remove", "chest_label"];
export type ProtectAdminOp = (typeof PROTECT_ADMIN_OPS)[number];
/** For Kilnwarden's KapPolicy: views (the *_list ops, pvp_get) Moderator, writes Admin, and these writes
 *  SENSITIVE: they turn PvP on or off, or raise or lower a base's or an object's protection (spec section 5;
 *  objects_remove too, as removing a protected object lowers its protection). teams_member's field is `action`, not `op`. */
export declare const PROTECT_SENSITIVE_OPS: readonly ProtectAdminOp[];
/** Kilnwarden's web entry turns this on: the Zones page then shows the kinds, safe/arena and base fields. */
export declare function setProtectFeaturesShown(on: boolean): void;
/** The new zone fields are shown: the host asked for them and the server has the protection ops. */
export declare function useProtectFeatures(serverId?: ServerId): boolean;
export declare const LIMITS: {
    readonly nameMax: 48;
    readonly teams: number;
    readonly members: 64;
    readonly objects: number;
    readonly labelMax: 64;
    /** chest_label: the game's Rename field (Items.ContainerNameMaxChars) */
    readonly chestLabelMax: 64;
    readonly inviteMinutes: 5;
    readonly zoneOwners: 64;
};
export declare const PVP_MODES: readonly ["off", "everywhere", "arenas"];
export type PvpMode = (typeof PVP_MODES)[number];
/** Host kinds a zone or a base can make private (InteractionKinds). */
export declare const KINDS: readonly ["container", "door", "station", "altar", "bed", "switch", "portal", "npc", "creature", "other"];
export type Kind = (typeof KINDS)[number];
/** What a protected base makes private when protection is first turned on. */
export declare const BASE_DEFAULT_KINDS: Kind[];
/** The kinds the Bases page offers (each a checkbox). */
export declare const BASE_KINDS: Kind[];
/** Zone actions since 0.2.0-dev.31.33 (the Zones page's older list plus transfer and altar). */
export declare const ZONE_ACTIONS: readonly ["build", "break", "terraform", "interact", "loot", "craft", "spawn", "transfer", "altar"];
/** What a lock can refuse. */
export declare const OBJECT_DENY: readonly ["interact", "loot", "transfer", "break", "altar", "craft"];
export type ObjectDeny = (typeof OBJECT_DENY)[number];
export declare const OBJECT_DEFAULT_DENY: ObjectDeny[];
export interface Team {
    id: string;
    name: string;
    /** "#rrggbb" */
    color: string;
    friendlyFire: boolean;
    /** SteamID64s, in the order they joined */
    members: string[];
    leaders: string[];
    /** SteamID64 -> the last name seen */
    names: Record<string, string>;
    /** members online now */
    online: string[] | null;
    /** the player who made it with /team create; null: made on this page */
    createdBy: string | null;
}
export interface TeamInput {
    id?: string;
    name: string;
    color?: string;
    friendlyFire?: boolean;
    members?: string[];
    leaders?: string[];
}
export type TeamMemberAction = "add" | "remove" | "lead" | "unlead";
export interface PvpPlayer {
    entity: number;
    steamId: string;
    name: string;
    team: string | null;
    /** the hostility group (0: none: PvP does not reach them now) */
    group: number;
    where: "open" | "safe" | "arena";
}
export interface PvpState {
    mode: PvpMode;
    playersMayCreateTeams: boolean;
    /** Kiln.PlayerHostility works on this server */
    available: boolean;
    reason: string | null;
    hostilePairs: number;
    players: PvpPlayer[];
    status?: {
        natives: boolean;
        masks: boolean;
        areaQueries: boolean;
        hostilePairs: number;
        hitsMade: number;
        reason: string | null;
    };
}
export interface BaseProtect {
    on: boolean;
    /** strangers may not build, dismantle or terraform */
    build: boolean;
    kinds: Kind[];
    /** strangers may not move items into or out of private containers */
    transfer: boolean;
    /** strangers may not use the Flame Altar's actions */
    altar: boolean;
    allowAdmins: boolean;
}
export interface Base {
    /** the base's id now (null when the base is not there: present false) */
    id: string | null;
    present: boolean;
    /** the altar id its record is kept by (bases_set's altar) */
    key: string;
    /** its Flame Altars; since 0.2.0-dev.32.1 each also has altars_list's pos, level (null: not known) and
     *  name (when a player named it), where Kiln.Admin reads them (kiln.build) */
    altars: {
        entity: number | null;
        id: string;
        pos?: AdminPos | null;
        level?: number | null;
        name?: string | null;
    }[];
    min?: AdminPos;
    max?: AdminPos;
    /** the name a player gave its (first) Flame Altar */
    name?: string | null;
    team: string | null;
    players: string[];
    founder: string | null;
    protect: BaseProtect;
    zone: {
        id: number;
        active: boolean;
    } | null;
    storage?: number;
    stations?: number;
}
export interface BaseSetArgs {
    altar: string;
    /** null clears; absent keeps */
    team?: string | null;
    players?: string[];
    /** a SteamID64, or "" to clear */
    founder?: string;
    protect?: Partial<BaseProtect>;
}
export interface LockedObject {
    id: string;
    template: string;
    templateName: string | null;
    pos: AdminPos;
    /** the entity now; null while it is not found (missing) */
    entity: number | null;
    protection: number | null;
    deny: ObjectDeny[];
    team: string | null;
    players: string[];
    slots: number[] | null;
    label: string;
    allowAdmins: boolean;
    /** Unix ms since it was not found */
    missingSince: number | null;
}
export type ObjectProtectArgs = ({
    entity: number;
} | {
    template: string;
    x: number;
    y: number;
    z: number;
}) & {
    id?: string;
    deny?: ObjectDeny[];
    team?: string;
    players?: string[];
    slots?: number[];
    label?: string;
    allowAdmins?: boolean;
};
/** zones_add's fields since 0.2.0-dev.31.33 (on top of name, x, y, z, radius, deny, owners, allowAdmins), and the zone
 *  effects of 0.2.0-dev.32.1 (heal, calm). On a zone that is there already, a key the request leaves out keeps
 *  what the zone had; null clears it. */
export interface ZoneExtra {
    kinds?: Kind[] | null;
    /** a safe zone (no PvP inside, whatever the mode) or a PvP zone ("arena": players can fight inside when PvP is set to PvP zones only) */
    pvp?: "safe" | "arena" | null;
    /** an altar id: the zone follows that base's box (x, y, z and radius are then not needed) */
    base?: string | null;
    /** percent of their maximum health the players inside regain every 2 s (1 to 25); null: none. Only where
     *  gameplay_status.zoneEffects lists "heal" */
    heal?: number | null;
    /** enemies leave the players inside alone. Only where gameplay_status.zoneEffects lists "calm" */
    calm?: boolean;
}
/** What zones_list adds to a zone's own fields. */
export interface ZoneShown {
    /** a base zone's base is there now */
    baseFound?: boolean | null;
    shape?: "sphere" | "box";
    min?: AdminPos | null;
    max?: AdminPos | null;
    /** a box's sides (full lengths: x east-west, y the height, z north-south; a base zone's: its box's); null for a
     *  sphere (0.2.0-dev.32.3; absent on an older Kiln.Admin) */
    size?: AdminPos | null;
    /** the zone is calm and calm works here now (false on a zone that is not calm) */
    calmActive?: boolean;
    /** why a calm zone's calmActive is false; null otherwise */
    calmReason?: string | null;
}
/** Typed calls of the protection ops on a server's session (useProtectAdmin for the provider's). */
export declare function protectAdmin(call: AdminCall): {
    teamsList: () => Promise<Team[]>;
    teamsSet: (t: TeamInput) => Promise<Team[]>;
    teamsRemove: (id: string) => Promise<Team[]>;
    /** the field is "action": "op" is the request's own op name in KAP */
    teamsMember: (team: string, steamId: string, action: TeamMemberAction) => Promise<Team[]>;
    pvpGet: () => Promise<PvpState>;
    pvpSet: (s: {
        mode?: PvpMode;
        playersMayCreateTeams?: boolean;
    }) => Promise<PvpState>;
    basesList: () => Promise<Base[]>;
    basesSet: (b: BaseSetArgs) => Promise<Base[]>;
    objectsList: () => Promise<LockedObject[]>;
    objectsProtect: (o: ObjectProtectArgs) => Promise<LockedObject[]>;
    objectsRemove: (id: string) => Promise<LockedObject[]>;
    /** the game's own rename ("" clears) */
    chestLabel: (entity: number, label: string) => Promise<{
        entity: number;
        label: string;
    }>;
};
export type ProtectAdmin = ReturnType<typeof protectAdmin>;
export declare function useProtectAdmin(serverId?: ServerId): ProtectAdmin;
export type Problem = {
    field: string;
    max?: number;
} | null;
export declare const isSteamId: (s: string) => boolean;
/** Team colors on the wire use six hexadecimal digits. */
export declare const teamColor: (c: unknown) => string | null;
export declare function teamProblem(t: TeamInput): Problem;
export declare function objectProblem(o: ObjectProtectArgs): Problem;
/** "0, 2-4, 7" -> [0, 2, 3, 4, 7]; null for an empty text; undefined when it does not read. */
export declare function parseSlots(text: string): number[] | null | undefined;
/** [0, 2, 3, 4, 7] -> "0, 2-4, 7" */
export declare function slotsText(slots: number[] | null | undefined): string;
/** A player's name for a SteamID64: a team's names, then the given lookup, else the id. */
export declare function nameOf(steamId: string, teams: Team[] | undefined, more?: Map<string, string>): string;
