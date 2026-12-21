/** The window's capture listener (ui/webviewMenuGuard.ts, main.tsx's first import): cancels the webview's own menu
 *  (Reload, Back, Inspect) even where a target stops propagation, and leaves the event itself to the launcher's menus,
 *  Leaflet and the skill tree. `dev` (tauri dev, the Vite server; never a release build) keeps the webview's menu, with
 *  Inspect, on Ctrl+Shift+right-click, and no launcher menu opens over it. */
export declare function suppressWebviewMenu(event: Event, dev?: boolean): void;
export interface MenuPoint {
    x: number;
    y: number;
}
export declare function menuPosition(point: MenuPoint, width: number, height: number, screenW: number, screenH: number, aboveY?: number, alignRight?: boolean): {
    left: number;
    top: number;
    maxHeight: number;
    transformOrigin: string;
};
export declare function contextKey(e: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">): boolean;
export declare function menuIndex(key: string, at: number, count: number): number;
export declare const rowSelector = "[data-menu-row], li, tr, [role='row'], [role='listitem'], .k-list-item";
export declare const fieldSelector = "textarea, input:is(:not([type]), [type=text], [type=search], [type=url], [type=tel], [type=email], [type=password], [type=number])";
/** Return just this row's controls. A nested list can have a More button of its own. */
export declare function rowControls(row: Element, selector: string): HTMLElement[];
export declare function contextTarget(el: Element, selection: string): {
    readonly kind: "none";
    readonly field?: undefined;
    readonly text?: undefined;
    readonly link?: undefined;
    readonly url?: undefined;
    readonly trigger?: undefined;
    readonly actions?: undefined;
} | {
    readonly kind: "field";
    readonly field: HTMLInputElement | HTMLTextAreaElement;
    readonly text?: undefined;
    readonly link?: undefined;
    readonly url?: undefined;
    readonly trigger?: undefined;
    readonly actions?: undefined;
} | {
    readonly field?: undefined;
    readonly kind: "copy";
    readonly text: string;
    readonly link?: undefined;
    readonly url?: undefined;
    readonly trigger?: undefined;
    readonly actions?: undefined;
} | {
    readonly field?: undefined;
    readonly text?: undefined;
    readonly kind: "link";
    readonly link: HTMLElement;
    readonly url: string;
    readonly trigger?: undefined;
    readonly actions?: undefined;
} | {
    readonly field?: undefined;
    readonly text?: undefined;
    readonly link?: undefined;
    readonly url?: undefined;
    readonly kind: "more";
    readonly trigger: HTMLElement;
    readonly actions?: undefined;
} | {
    readonly field?: undefined;
    readonly text?: undefined;
    readonly link?: undefined;
    readonly url?: undefined;
    readonly trigger?: undefined;
    readonly kind: "actions";
    readonly actions: HTMLElement[];
};
