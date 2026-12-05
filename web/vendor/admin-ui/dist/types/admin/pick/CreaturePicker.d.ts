import { type AdminCreatureBrowseResult } from "../../api/admin";
import type { PickOption } from "./logic";
import { type Label } from "./names";
/** A row of creature_catalog (Ops.Creatures.cs); a page's own list needs the GUID and the template name only. */
export interface CreatureRow {
    guid: string;
    /** the template's name, or a variant's id */
    name: string;
    display?: string;
    kind?: string;
    faction?: string;
    level?: number;
    levelMax?: number;
    boss?: boolean;
    /** a variant a mod registered at run time */
    runtime?: boolean;
}
/** The catalog as the picker lists it: enemies, wildlife, animals, villagers, each by name; a template once. */
export declare function creatureOptions(rows: readonly CreatureRow[], by?: "name" | "guid"): PickOption<CreatureRow>[];
/** A creature's level and its health and damage factors as a form keeps them: null is the game's own value; a key
 *  left out stays as it is. */
export interface CreatureStrength {
    level?: number | null;
    health?: number | null;
    damage?: number | null;
}
/** What a host browser's answer (AdminHost.creatureBrowse) puts into a picker: the id it stores (`by`: the template
 *  name or variant id, or the GUID; where the answer has the other one only, looked up in `rows`; null: neither, and the
 *  creature stays), its row where the list has it, and the strength the answer sets where the form has one
 *  (`hasStrength`; else null). A GUID picker takes a GUID answer as it is; else it looks the answer's template (or,
 *  where no row has that, the name in its GUID field) up in the rows' template names: written exactly so first,
 *  then in any case, and only where that name is one creature's (two GUIDs: no guess). It never stores a name as a
 *  GUID. Strength that is not a finite number or null is left out; the form checks the rest when it saves, as it
 *  checks a typed value. */
export declare function browseAnswer(a: AdminCreatureBrowseResult, by: "name" | "guid", rows: readonly CreatureRow[], hasStrength: boolean): {
    id: string | null;
    row?: CreatureRow;
    strength: CreatureStrength | null;
};
export interface CreaturePickerProps {
    /** a template name or variant id (`by="name"`), or a template GUID (`by="guid"`); "": none */
    value: string;
    onChange: (id: string, row?: CreatureRow) => void;
    /** the form's level, health and damage, where it has them: a host browser's answer sets them through this (and its
     *  browser is told the form has them). Absent: the answer's are ignored */
    onStrength?: (v: CreatureStrength) => void;
    by?: "name" | "guid";
    /** creatures the page knows besides the server's catalog (a local catalog, the types the server has seen) */
    extra?: readonly CreatureRow[];
    placeholder?: string;
    disabled?: boolean;
    id?: string;
    "aria-label"?: string;
}
/** The picker over rows somebody else fetched. `has`: the server serves creature_catalog to this session. */
export declare function CreaturePickerView({ rows, has, loading, by, value, onChange, onStrength, placeholder, ...rest }: Omit<CreaturePickerProps, "extra"> & {
    rows: readonly CreatureRow[];
    has: boolean;
    loading?: boolean;
}): import("react").JSX.Element;
/** The server's catalog: `has` is false where the session does not list creature_catalog, and where the op answers
 *  with an error (no catalog either). One query, shared by every picker of the page. */
export declare function useCreatureRows(): {
    rows: readonly CreatureRow[];
    has: boolean;
    loading: boolean;
};
/** The picker over the server's catalog (and the page's own rows, when it has some). */
export declare function CreaturePicker({ extra, ...rest }: CreaturePickerProps): import("react").JSX.Element;
/** A stored creature id as what players call it, for lists that only show it: the catalog's display name; where the
 *  catalog has none (or does not know the id), a guess from the template name, marked as one (draw it with <Name>).
 *  One catalog query for the page (the pickers on it share it). */
export declare function useCreatureLabel(by?: "name" | "guid"): (id: string) => Label;
/** As useCreatureLabel, the name alone (a title, a tooltip, a toast). */
export declare function useCreatureName(by?: "name" | "guid"): (id: string) => string;
