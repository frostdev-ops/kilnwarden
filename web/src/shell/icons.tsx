// The module and page icons the server names (lucide names, ModuleSpec.Icon) as lucide-react components; a fixed set,
// so the bundle carries only these. Unknown names get a dot.
import {
  Activity, BookOpen, Bookmark, Bug, CalendarClock, CalendarPlus, Castle, Circle, Database, Globe, Hammer, History, Key, KeyRound, LayoutDashboard, LifeBuoy, LogIn, LogOut,
  Map as MapIcon, Package, PackageCheck, PackagePlus, Power, Puzzle, Save, Scale, Scroll, ScrollText, Server, Settings, Shield, ShieldCheck, Sliders, Sparkles, Swords,
  Terminal, TrendingUp, User, UserPlus, Users, UsersRound, Webhook, Zap, type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  activity: Activity, "book-open": BookOpen, bookmark: Bookmark, bug: Bug, "calendar-clock": CalendarClock, castle: Castle, database: Database, globe: Globe, hammer: Hammer,
  history: History, key: Key, "key-round": KeyRound, "life-buoy": LifeBuoy, "log-in": LogIn, map: MapIcon, package: Package, "package-check": PackageCheck, puzzle: Puzzle, save: Save,
  scale: Scale, scroll: Scroll, "scroll-text": ScrollText, server: Server, settings: Settings, shield: Shield, "shield-check": ShieldCheck, sliders: Sliders,
  sparkles: Sparkles, swords: Swords, terminal: Terminal, "trending-up": TrendingUp, user: User, users: Users, "users-round": UsersRound, webhook: Webhook, zap: Zap,
  // the shell's own (the overview, the command palette's actions)
  overview: LayoutDashboard, power: Power, "user-plus": UserPlus, "package-plus": PackagePlus, "calendar-plus": CalendarPlus, "log-out": LogOut,
};

/** Page ids whose module icon is not the page's own (players' map). */
const BY_PATH: Record<string, LucideIcon> = { "/servers/this/admin/map": MapIcon, "/servers/this/admin/crashes": Bug, "/commands": Terminal, "/metrics": TrendingUp };

export function NavIcon({ name, path, size = 17 }: { name: string; path?: string; size?: number }) {
  const I = (path && BY_PATH[path]) || ICONS[name] || Circle;
  return <I aria-hidden className="wa-icon" size={size} strokeWidth={1.75} />;
}
