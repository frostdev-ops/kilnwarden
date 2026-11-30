import { type LockedObject, type Team } from "../api/protect-admin";
/** Lock a chest or any prop. Kilnwarden's host may mount this on the world chests view and the map with an entity filled in. */
export declare function LockObjectCard({ lock, teams, entity, onDone }: {
    lock: LockedObject | null;
    teams: Team[];
    entity?: number;
    onDone?: () => void;
}): import("react").JSX.Element | null;
/** Rename a chest through the game's own rename (shown in the game's Rename screen; "" clears). */
export declare function ChestLabelCard({ entity }: {
    entity?: number;
}): import("react").JSX.Element | null;
export declare function BasesUnavailable({ reason }: {
    reason: string;
}): import("react").JSX.Element;
declare const _default: (props: object) => import("react").JSX.Element;
export default _default;
