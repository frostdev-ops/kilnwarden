import { type AdminPlayer } from "../../api/admin";
import { type CreatureStrength } from "../pick/CreaturePicker";
import { type Place, type Problem } from "../api/creatures-admin";
/** A check's message in the current language. */
export declare function problemText(p: Problem): string | null;
/** The creature of a spawner, a summon or a group line: the shared picker over the server's catalog, stored by template
 *  name or variant id (pick/CreaturePicker.tsx; the plain text box where the server has no catalog). `onStrength`: the
 *  form's level, health and damage, which a host's creature browser (AdminHost.creatureBrowse) may set with the creature. */
export declare function WhatInput({ value, onChange, onStrength, id }: {
    value: string;
    onChange: (v: string) => void;
    onStrength?: (v: CreatureStrength) => void;
    id?: string;
}): import("react").JSX.Element;
/** Where: a place, a player's position now, or typed coordinates. */
export declare function useWhereChoice(players: AdminPlayer[], places: Place[], opts?: {
    players?: boolean;
}): {
    ui: import("react").JSX.Element;
    resolve: () => {
        place: string;
    } | {
        x: number;
        y: number;
        z: number;
    } | null;
    set: (s: {
        place?: string | null;
        x?: number;
        y?: number;
        z?: number;
    }) => void;
};
/** Level, health and damage of what is spawned: steppers, each empty for the game's own value (a factor starts at 1).
 *  No ends of Kiln's (since 0.2.0-dev.32.17): a whole level from 1 (the game keeps a creature at its template's
 *  maximum), any factor above 0. */
export declare function FactorInputs({ level, health, damage, onChange }: {
    level: number | null;
    health: number | null;
    damage: number | null;
    onChange: (v: {
        level?: number | null;
        health?: number | null;
        damage?: number | null;
    }) => void;
}): import("react").JSX.Element;
export declare function usePlaces(): import("@tanstack/react-query").UseQueryResult<Place[], import("../web").KilnError>;
export declare function PlacesCard({ players, places, at }: {
    players: AdminPlayer[];
    places: Place[]; /** a map click to save */
    at?: {
        x: number;
        y: number;
        z: number;
    } | null;
}): import("react").JSX.Element;
export declare function SummonCard({ players, places }: {
    players: AdminPlayer[];
    places: Place[];
}): import("react").JSX.Element | null;
declare const _default: (props: object) => import("react").JSX.Element;
export default _default;
