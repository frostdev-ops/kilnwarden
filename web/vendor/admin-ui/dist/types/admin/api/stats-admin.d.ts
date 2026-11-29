import { type AdminCall } from "../../api/admin";
import type { ServerId } from "../../api/shared";
import type { MetricsPush, ServerStats, TallyRow, TallyTopic } from "../types";
/** The ops of this module (all new in 0.2.0-dev.31.33). */
export declare const STATS_ADMIN_OPS: readonly ["server_stats", "combat_tally"];
/** The KAP topics of this module. */
export declare const STATS_ADMIN_TOPICS: readonly ["tally"];
/** The topics useKapTopic follows: this module's, and "metrics" (the overview's live frame and tick times, since 0.2.0-dev.30.9). */
export type StatsAdminTopic = (typeof STATS_ADMIN_TOPICS)[number] | "metrics";
/** Typed calls on a server's session (check `useHostOp(op)` first). */
export declare function statsOps(call: AdminCall): {
    serverStats: () => Promise<ServerStats>;
    /** The rows, most damage dealt first. */
    combatTally: () => Promise<TallyRow[]>;
    /** Empties the tally and counts from now; answers the (empty) rows. */
    combatTallyReset: () => Promise<TallyRow[]>;
};
/** statsOps on the server's shared session. */
export declare function useStatsOps(serverId?: ServerId): {
    serverStats: () => Promise<ServerStats>;
    /** The rows, most damage dealt first. */
    combatTally: () => Promise<TallyRow[]>;
    /** Empties the tally and counts from now; answers the (empty) rows. */
    combatTallyReset: () => Promise<TallyRow[]>;
};
/** The latest push of a data topic while the component is mounted (null before the first, and where the server or the
 *  host does not offer the topic). Subscribes on the session once however many components listen, and drops the
 *  subscription with the last. */
export declare function useKapTopic<T>(topic: StatsAdminTopic, serverId?: ServerId): T | null;
/** The "tally" topic. */
export declare const useTallyTopic: (serverId?: ServerId) => TallyTopic | null;
/** The "metrics" topic: the newest 2-second window. */
export declare const useMetricsTopic: (serverId?: ServerId) => MetricsPush | null;
/** Damage dealt to creatures and to players. */
export declare const dealt: (r: TallyRow) => number;
/** Kills (creatures and players) per death; a player who never died: their kills. */
export declare const killsPerDeath: (r: TallyRow) => number;
/** The rows' sums. */
export declare function tallyTotals(rows: readonly TallyRow[]): {
    players: number;
    dealtCreatures: number;
    dealtPlayers: number;
    taken: number;
    kills: number;
    playerKills: number;
    deaths: number;
};
/** The tally's rows from the live topic when it has pushed (the newest), else from the op's answer. */
export declare function tallyRows(topic: TallyTopic | null, fetched: readonly TallyRow[] | undefined): TallyRow[];
