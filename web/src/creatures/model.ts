// (0.2.6, AlphaNovaLight) The creature browser's logic, without React: the server's creature catalog (Kiln.Admin's
// creature_catalog) filtered and sorted for a grid of pictures, the pictures' addresses (Kiln's asset API, as the admin
// pages' own pickers use it), the game's own numbers for one creature (template_fields), and the server's creature
// tiers (named level, health and damage presets; /api/spawners/tiers). 0.2.7: a creature's health and a hit's damage in
// numbers (Kiln.Admin's creature_stats), and tiers without upper ends.

/** A row of creature_catalog (Kiln.Admin Ops.Creatures.cs). */
export interface CreatureRow {
  guid: string;
  /** the template's name, or a variant's id */
  name: string;
  display?: string | null;
  displayName?: string | null;
  kind?: string | null;
  faction?: string | null;
  level?: number | null;
  levelMax?: number | null;
  boss?: boolean | null;
  runtime?: boolean | null;
}

export const KINDS = ["enemy", "wildlife", "animal", "villager"] as const;
export type Kind = (typeof KINDS)[number];
/** What the browser's chips filter by. */
export type KindFilter = "all" | "boss" | Kind | "other";

export const KIND_LABEL: Record<Kind | "other", string> = { enemy: "Enemies", wildlife: "Wildlife", animal: "Animals", villager: "Villagers", other: "Other" };
export const KIND_ONE: Record<Kind | "other", string> = { enemy: "Enemy", wildlife: "Wildlife", animal: "Animal", villager: "Villager", other: "Creature" };

export const kindOf = (c: CreatureRow): Kind | "other" => (KINDS as readonly string[]).includes(c.kind ?? "") ? (c.kind as Kind) : "other";

/** A template name as words, where the catalog has no name players see: "Enemy_Wildlife_Wolf_T2" -> "Wolf T2". */
export function wordsOf(template: string): string {
  const parts = template.split(/[_\s]+/).filter(Boolean);
  const drop = new Set(["enemy", "enemies", "wildlife", "wildbeast", "animal", "npc", "villager", "creature"]);
  let i = 0;
  while (i < parts.length - 1 && drop.has(parts[i].toLowerCase())) i++;
  return parts.slice(i).join(" ") || template;
}

/** The name players see; a guess from the template name where the catalog has none. */
export function nameOf(c: CreatureRow): { name: string; guess: boolean } {
  const shown = (c.displayName && c.displayName !== c.name ? c.displayName : null) ?? (c.display || null);
  return shown ? { name: shown, guess: false } : { name: wordsOf(c.name), guess: true };
}

export function levelText(c: Pick<CreatureRow, "level" | "levelMax">): string | null {
  if (!c.level) return null;
  return c.levelMax && c.levelMax !== c.level ? `Level ${c.level}–${c.levelMax}` : `Level ${c.level}`;
}

/** The catalog once per template (a variant a mod registered keeps its own row), each with its name. */
export function uniqueRows(rows: readonly CreatureRow[]): CreatureRow[] {
  const seen = new Set<string>();
  const out: CreatureRow[] = [];
  for (const r of rows) {
    if (!r?.name || seen.has(r.name.toLowerCase())) continue;
    seen.add(r.name.toLowerCase());
    out.push(r);
  }
  return out;
}

export function kindCounts(rows: readonly CreatureRow[]): Record<KindFilter, number> {
  const n: Record<KindFilter, number> = { all: rows.length, boss: 0, enemy: 0, wildlife: 0, animal: 0, villager: 0, other: 0 };
  for (const r of rows) {
    n[kindOf(r)]++;
    if (r.boss) n.boss++;
  }
  return n;
}

const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The rows for a filter and a search (every word must match the name, the template name or the faction), in the
 *  order the grid shows them: what the name starts with first, then by kind (enemies, wildlife, animals, villagers),
 *  then by name. */
export function filterCreatures(rows: readonly CreatureRow[], f: { query?: string; kind?: KindFilter }): CreatureRow[] {
  const words = fold(f.query ?? "").split(/\s+/).filter(Boolean);
  const kind = f.kind ?? "all";
  const rank = (r: CreatureRow) => { const i = (KINDS as readonly string[]).indexOf(r.kind ?? ""); return i < 0 ? KINDS.length : i; };
  const hits = rows.filter((r) => {
    if (kind === "boss" ? !r.boss : kind !== "all" && kindOf(r) !== kind) return false;
    if (!words.length) return true;
    const hay = fold(`${nameOf(r).name} ${r.name} ${r.faction ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
  const first = words[0];
  const starts = (r: CreatureRow) => (first && fold(nameOf(r).name).startsWith(first) ? 0 : 1);
  return hits.sort((a, b) => starts(a) - starts(b) || rank(a) - rank(b) || nameOf(a).name.localeCompare(nameOf(b).name) || a.name.localeCompare(b.name));
}

/** A creature's picture on the asset API (`<template>.webp` is 256 px, `@128` and `@64` smaller); null without a root. */
export function portraitUrl(root: string | null | undefined, template: string, size: 64 | 128 | 256 = 128): string | null {
  if (!root || !template) return null;
  return `${root}${encodeURIComponent(template)}${size === 256 ? "" : `@${size}`}.webp`;
}

// ------------------------------------------------------------------------------------------------ the game's numbers

/** One field of template_fields. */
export interface TemplateField {
  path: string;
  type?: string;
  value: unknown;
  writable?: boolean;
  original?: unknown;
}

/** What the game says of a creature's strength, from its template (Kiln.Admin's template_fields). The game works its
 *  health out from the level as the creature spawns: the template has no health number of its own to show. */
export interface CreatureStats {
  /** the template's damage multiplier (1: as the game's other creatures of its level) */
  damage?: number;
  /** how much more health per level, as a factor (0.35: +35% a level) */
  healthPerLevel?: number;
  /** each player past the first: more health, more damage (factors) */
  playerHealth?: number;
  playerDamage?: number;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export const STAT_PATHS = {
  damage: "DamageMod.dataStorage[2]",
  healthPerLevel: "EnemyScaling.enemyLevelScaling.healthScaleFactor",
  playerHealth: "EnemyScaling.playerCountScaling.healthScaling",
  playerDamage: "EnemyScaling.playerCountScaling.damageScaling",
} as const;

export function statsFrom(fields: readonly TemplateField[] | null | undefined): CreatureStats {
  const by = new Map((fields ?? []).map((f) => [f.path, f.value]));
  const out: CreatureStats = {};
  for (const [k, path] of Object.entries(STAT_PATHS) as [keyof CreatureStats, string][]) {
    const v = num(by.get(path));
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Kiln.Admin's creature_stats (Kiln 0.2.0-dev.32.17): a template's health and a hit's damage at a level, for a number of
 *  players, as the game works them out (the world's health and damage settings included). */
export interface StatsAnswer {
  template: string;
  templateName?: string;
  /** the level the numbers are for: the one asked, kept at the creature's highest (levelMax) as the game keeps it */
  level: number;
  levelMax?: number | null;
  players: number;
  /** false: the game does not scale this creature by level (no health or damage numbers) */
  scaled: boolean;
  health: number | null;
  damage: number | null;
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** A creature's strength in numbers with a tier's factors on top (Kiln.Admin multiplies a spawn's health and damage by
 *  them): "10,310 health · 212 damage a hit", or null where the game has no numbers for it. */
export function strengthText(s: StatsAnswer | null | undefined, t?: { health: number; damage: number } | null): string | null {
  if (!s || s.health === null) return null;
  const h = s.health * (t?.health ?? 1);
  const parts = [`${whole(h)} health`];
  if (s.damage !== null) parts.push(`${whole(s.damage * (t?.damage ?? 1))} damage a hit`);
  return parts.join(" · ");
}

/** The level the numbers are asked for: the one chosen, else the tier's, else the creature's lowest (1 if unknown). */
export function statsLevel(chosen: number | null, tier: { level: number | null } | null, c: Pick<CreatureRow, "level">): number {
  return chosen ?? tier?.level ?? (c.level && c.level >= 1 ? c.level : 1);
}

export const pct = (f: number) => `${f >= 0 ? "+" : ""}${Math.round(f * 100)}%`;
export const times = (f: number) => `×${Number(f.toFixed(2))}`;

// ------------------------------------------------------------------------------------------------ tiers

export interface Tier {
  id: string;
  name: string;
  health: number;
  damage: number;
  level: number | null;
}

/** What the server takes for a tier (0.2.7: no upper ends; Kiln 0.2.0-dev.32.17's creature ops take any whole level from
 *  1 and any factor above 0). */
export interface TierLimits {
  tiers: number;
  nameMax: number;
  health: { above: number };
  damage: { above: number };
  level: { min: number };
}

export interface TiersAnswer {
  tiers: Tier[];
  custom: boolean;
  canEdit: boolean;
  limits: TierLimits;
}

export const DEFAULT_LIMITS: TierLimits = { tiers: 12, nameMax: 24, health: { above: 0 }, damage: { above: 0 }, level: { min: 1 } };

/** The first thing wrong with a list of tiers (the server checks the same), or null. Only what means nothing is wrong: a
 *  factor of 0 or below, a level that is not a whole number from 1. */
export function tierProblem(tiers: readonly Tier[], l: TierLimits = DEFAULT_LIMITS): string | null {
  if (tiers.length < 1) return "Keep at least one tier.";
  if (tiers.length > l.tiers) return `At most ${l.tiers} tiers.`;
  const names = new Set<string>();
  for (const [i, t] of tiers.entries()) {
    const name = t.name.trim();
    if (!name) return `Tier ${i + 1} needs a name.`;
    if (name.length > l.nameMax || /[\u0000-\u001f\u007f]/.test(name)) return `${name.slice(0, l.nameMax)}: a name of up to ${l.nameMax} characters.`;
    if (names.has(name.toLowerCase())) return `Two tiers are called ${name}.`;
    names.add(name.toLowerCase());
    if (!(Number.isFinite(t.health) && t.health > l.health.above)) return `${name}: health, a number above ${l.health.above} (×1 is the game's own).`;
    if (!(Number.isFinite(t.damage) && t.damage > l.damage.above)) return `${name}: damage, a number above ${l.damage.above} (×1 is the game's own).`;
    if (t.level !== null && !(Number.isInteger(t.level) && t.level >= l.level.min)) return `${name}: level, a whole number from ${l.level.min}, or the creature's own.`;
  }
  return null;
}

/** What a tier sets on a form: its level (null: the creature's own), health and damage factors (null: the game's). */
export function tierValues(t: Tier | null, level: number | null): { level: number | null; health: number | null; damage: number | null } {
  if (!t) return { level, health: null, damage: null };
  return { level: level ?? t.level, health: t.health === 1 ? null : t.health, damage: t.damage === 1 ? null : t.damage };
}
