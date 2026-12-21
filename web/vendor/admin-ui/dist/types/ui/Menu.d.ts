import { type ReactNode } from "react";
import { type ButtonSize, type ButtonVariant } from "./Button";
import { contextTarget, type MenuPoint } from "./menuLogic";
export interface MenuItem {
    label: ReactNode;
    icon?: ReactNode;
    onSelect: () => void;
    danger?: boolean;
    disabled?: boolean;
    /** A rule above this item (a group of its own: the danger at the end). */
    sep?: boolean;
    /** What it does, or why it is disabled (the item's tooltip). */
    title?: string;
}
export interface MenuAnchor extends MenuPoint {
    source: Element;
    restore?: Element | null;
    button?: HTMLElement;
    right?: boolean;
}
/** Deck's controller uses the very same navigation as the keyboard while a popup is open. */
export declare function menuPress(key: string): boolean;
/** Keep the field focused while choosing an edit. Blurring would commit number inputs and
 *  collapse empty searches. aria-activedescendant tracks the keyboard highlight in this case. */
export declare function MenuList({ anchor, label, items, close }: {
    anchor: MenuAnchor | null;
    label: string;
    items: MenuItem[] | (() => MenuItem[]);
    close: () => void;
}): import("react").ReactPortal | null;
/** A thunk lets long lists avoid building item arrays until a menu actually opens. */
export declare function Menu({ label, icon, items, align, variant, size, buttonClass }: {
    label: string;
    icon: ReactNode;
    items: MenuItem[] | (() => MenuItem[]);
    align?: "left" | "right";
    variant?: ButtonVariant;
    size?: ButtonSize;
    buttonClass?: string;
}): import("react").JSX.Element;
type Context = ReturnType<typeof contextTarget>;
/** The standalone admin UI can still install just row menus. The launcher supplies its own
 *  field, selection and link actions, keeping Tauri out of the shared admin package. */
export declare function useRowContextMenu(show?: (target: Context, anchor: MenuAnchor) => void): void;
export {};
