import { type ReactNode } from "react";
import { type PlacementCleanup } from "../api/shared";
export type ToastKind = "ok" | "err" | "info";
export interface ToastAction {
    label: string;
    onClick: () => void;
}
export interface ToastItem {
    id: number;
    kind: ToastKind;
    title: ReactNode;
    detail?: ReactNode;
    actions?: ToastAction[];
    /** Persistent recovery instructions and errors are never evicted by later notifications. */
    persistent?: boolean;
    /** A persistent notice pushed again with the same text shows once, as the newest: how many times it came. */
    count?: number;
    /** The oldest persistent notices beyond MAX_PERSISTENT, folded into this one item, oldest first: its detail holds
     *  every one's title and detail, so nothing a notice said is lost. */
    folded?: ToastItem[];
    /** Runs when the player closes the notice (`close`): shell/notices.ts remembers its sentences as seen then. A notice
     *  that took in others (the same text again, a fold) runs theirs too. */
    onClosed?: () => void;
    /** What the notice says, as keys (shell/notices.ts: game and sentence): `openLines` tells what is open now. */
    lines?: string[];
    /** (33.12) Sentences of a text `detail` that say the same whichever card says them (a package's "not needed" loader
     *  note): a newer card saying one too takes it from the older cards, so a batch of adds says it once, in the newest.
     *  Never a warning: those stay with the card they are about. */
    shared?: string[];
}
export interface ToastOptions {
    actions?: ToastAction[];
    /** How long it stays (ms; 0: until closed). */
    ms?: number;
    /** Runs when the player closes it (see ToastItem.onClosed). */
    onClosed?: () => void;
    /** Its keys (see ToastItem.lines). */
    lines?: string[];
    /** Sentences of its detail that newer cards may take over (see ToastItem.shared). */
    shared?: string[];
}
interface ToastStore {
    items: ToastItem[];
    /** The last Close all: how many notices it closed (the Toaster says so to a screen reader), counted up per Close all. */
    closedAll: {
        count: number;
        seq: number;
    } | null;
    push: (t: Omit<ToastItem, "id" | "persistent" | "count" | "folded">, ms?: number) => number;
    dismiss: (id: number) => void;
    close: (id: number) => void;
    /** (33.12, HTR O1) Closes these cards (ids taken when the player asked: `closableIds`) the way `close` does, in one
     *  update: every one's `onClosed` runs, a fold's notices' too, top to bottom. Never a card's buttons (Undo, Details).
     *  A card pushed later is not among them and stays. -> how many notices it closed. */
    closeAll: (ids: number[]) => number;
}
/** (33.12, HTR O1) The Close all tray shows from this many cards in the stack on (each card counts one, the "N earlier
 *  notices" fold too). HTR said "a certain amount"; the front desk confirms 2 or 3 with him. */
export declare const CLOSE_ALL_FROM = 3;
/** How long a card takes to leave (ui.css .k-toast-gone). */
export declare const TOAST_EXIT_MS = 160;
/** The gap between two cards leaving in one Close all of `n` cards (ms). */
export declare const closeAllStagger: (n: number) => number;
/** What a Close all of `items` (the store's top-level cards) closes: every card shown now, errors and short-lived ones
 *  too, in stack order (top first). */
export declare function closableIds(items: readonly Pick<ToastItem, "id">[]): number[];
/** How many notices `items` hold: a fold counts each notice in it. */
export declare function noticeCount(items: readonly Pick<ToastItem, "folded">[]): number;
export declare const useToasts: import("zustand").UseBoundStore<import("zustand").StoreApi<ToastStore>>;
/** Closes every card shown now (the Close all tray, the Deck's Y, the command palette). -> how many notices it closed. */
export declare function closeAllToasts(): number;
/** The keys (ToastItem.lines) of every notice open now, folded ones too. */
export declare function openLines(): Set<string>;
/** Imperative toasts. `error` takes anything a command rejects with (KilnError) and shows its message. */
export declare const toast: {
    ok: (title: ReactNode, detail?: ReactNode, o?: ToastOptions) => number;
    info: (title: ReactNode, detail?: ReactNode, o?: ToastOptions) => number;
    error: (e: unknown, title?: ReactNode) => number;
    dismiss: (id: number) => void;
};
/** Retained mod folders are a safety decision, not a clean removal. Keep the paths and recovery steps visible
 * until dismissed (also available in the uninstall task's structured result). */
export declare function notifyPlacementCleanup(report: PlacementCleanup | null | undefined): void;
export declare function Toaster(): import("react").JSX.Element;
export {};
