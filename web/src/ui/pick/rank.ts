// What a searchable picker lists, and how typing narrows it: an option matches when every word typed is somewhere in
// its label, keywords, value or second line; options whose label starts with what was typed come first, then those
// with a word that starts with it, then the rest, each group in the order it was given.
import type { ReactNode } from "react";

export interface ComboOption<T extends string = string> {
  value: T;
  label: string;
  /** a second, quieter line: an id, an offset, a version */
  sub?: string;
  icon?: ReactNode;
  /** options of one group are listed together under this heading */
  group?: string;
  /** more words to find it by (never shown) */
  keywords?: string;
  disabled?: boolean;
}

/** Lower case, without accents: "Zürich" is found by "zurich". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** 0: the label starts with it; 1: a word of the label does; 2: the value or a keyword starts with it; 3: it is inside
 *  the label; 4: it is somewhere else; -1: no match. */
function score(option: { label: string; value: string; keywords?: string; sub?: string }, query: string, parts: string[]): number {
  const label = fold(option.label);
  const value = fold(option.value);
  const keys = fold(option.keywords ?? "");
  const all = `${label} ${value} ${keys} ${fold(option.sub ?? "")}`;
  if (!parts.every((p) => all.includes(p))) return -1;
  if (label.startsWith(query)) return 0;
  if (words(label).some((w) => w.startsWith(parts[0]))) return 1;
  if (value.startsWith(query) || words(`${value} ${keys}`).some((w) => w.startsWith(parts[0]))) return 2;
  if (label.includes(parts[0])) return 3;
  return 4;
}

/** The options that match `query`, best first; all of them, in their own order, for an empty query. */
export function rankOptions<O extends { label: string; value: string; keywords?: string; sub?: string }>(options: readonly O[], query: string): O[] {
  const q = fold(query).trim().replace(/\s+/g, " ");
  if (!q) return [...options];
  const parts = q.split(" ");
  return options
    .map((o, i) => ({ o, i, s: score(o, q, parts) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.o);
}

/** For a list the server narrows as the user types (it may have matched an id or a name the option does not show):
 *  every option stays, the ones that match what was typed first (best first), then the others in their own order. */
export function rankAll<O extends { label: string; value: string; keywords?: string; sub?: string }>(options: readonly O[], query: string): O[] {
  const matched = rankOptions(options, query);
  if (matched.length === options.length) return matched;
  const seen = new Set(matched);
  return [...matched, ...options.filter((o) => !seen.has(o))];
}

/** The ranked options in groups, each group where its first option stands (options without a group first come as "").
 *  At most `limit` options are kept; `more` says how many were left out. */
export function groupOptions<O extends { value: string; group?: string }>(ranked: readonly O[], limit = 200): { groups: { name: string; options: O[] }[]; more: number } {
  const shown = ranked.slice(0, limit);
  const groups: { name: string; options: O[] }[] = [];
  for (const o of shown) {
    const name = o.group ?? "";
    let g = groups.find((x) => x.name === name);
    if (!g) groups.push((g = { name, options: [] }));
    g.options.push(o);
  }
  return { groups, more: ranked.length - shown.length };
}
