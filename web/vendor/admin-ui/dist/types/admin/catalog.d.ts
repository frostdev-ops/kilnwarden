/** The one base URL of the admin pages' local assets (layout: map/..., data/...), read when used (the host is set
 *  after the modules load):
 *  - VITE_KILN_ASSETS when set;
 *  - the host's (configureAdmin): a release build of the launcher uses the `kiln-asset` protocol, prefix admin/
 *    (src-tauri/src/assets.rs: $KILN_ADMIN_ASSETS, then <data>/admin-assets): kiln-asset://localhost/admin/, on Windows
 *    http://kiln-asset.localhost/admin/ (../api/adminTauri.ts); a web host serves its own;
 *  - else /assets-local/ (dev: vite, `tauri dev`, a plain browser; vite serves launcher/assets-local; under tauri dev
 *    WebKitGTK refuses custom-scheme images and CSS from the http://localhost:1420 page). */
export declare function assetsRoot(): string;
export interface CreatureTemplate {
    guid: string;
    template: string;
    name: string;
}
/** Creature template GUID -> name (the Enshrouded Interactive Map's data, MIT, Nicolas Ferreira), if fetched. */
export declare function useCreatureCatalog(): import("@tanstack/react-query").UseQueryResult<CreatureTemplate[], Error>;
/** Turns Enemy_Wildlife_Wolf_T2 into "Wolf" */
export declare const prettyTemplate: (template?: string | null) => string;
/** Features only Kilnwarden has. `playerSessions` is no op of its own: it is what the players op's new fields and the
 *  host's activity log add to the Players page. */
export type KilnwardenFeature = "stats" | "tally" | "playerSessions" | "creatures" | "protect" | "powers" | "itemEdits" | "progression";
/** The powers, item edits and progression ops (their panels are mounted by the pages; Ops.Powers.cs, Ops.ItemEdits.cs, Ops.Progression.cs). */
export declare const POWERS_ADMIN_OPS: readonly ["powers_get", "powers_set"];
export declare const ITEM_EDITS_ADMIN_OPS: readonly ["item_edit_fields", "item_edits_list", "item_edits_set", "item_edits_remove"];
export declare const PROGRESSION_RULES_ADMIN_OPS: readonly ["progression_rules_get", "progression_rules_set"];
/** Ops only Kilnwarden offers, with the feature each belongs to. A page asks `useHostOp(op)`, never `useHasOp(op)`; the
 *  pages and panels of a feature are only mounted for a host that has it (hostHasFeature, pageListed). */
export declare const KILNWARDEN_ONLY_OPS: Readonly<Record<string, KilnwardenFeature>>;
/** Kiln.Admin's topics only Kilnwarden subscribes to. */
export declare const KILNWARDEN_ONLY_TOPICS: Readonly<Record<string, KilnwardenFeature>>;
/** Admin pages (route segments) only Kilnwarden lists and routes: the launcher's page list and routes leave them out. */
export declare const KILNWARDEN_ONLY_PAGES: readonly string[];
/** True when the pages run in Kilnwarden's panel (the host said so); false in the Kiln Launcher and anywhere else. */
export declare const hostIsKilnwarden: () => boolean;
/** Whether this host has the feature. */
export declare const hostHasFeature: (_feature: KilnwardenFeature) => boolean;
/** Whether this host may use the op at all: any op that is not Kilnwarden-only, or any op in Kilnwarden. */
export declare const hostAllowsOp: (op: string) => boolean;
/** Whether this host may subscribe to the topic. */
export declare const hostAllowsTopic: (topic: string) => boolean;
/** Whether the host lists and routes this admin page (route segment). */
export declare const pageListed: (segment: string) => boolean;
/** `useHasOp` for an op the host may use: false in the launcher for a Kilnwarden-only op, whatever the server serves. */
export declare function useHostOp(op: string): boolean;
