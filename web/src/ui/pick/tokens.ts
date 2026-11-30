// A list of short values (addresses, names, origins) typed or pasted as one text.

/** The values in `text`: one per line or between commas, trimmed, the empty ones left out. */
export function splitTokens(text: string): string[] {
  return text.split(/[\n\r,]+/).map((x) => x.trim()).filter(Boolean);
}

/** `list` with the values of `text` added: no value twice, none `validate` refuses, at most `max` in all. `refused`
 *  holds what stayed out with the sentence that says why (the first refusal is what the field shows). */
export function addTokens(list: readonly string[], text: string, opts: { validate?: (item: string) => string | null; max?: number } = {}): { next: string[]; refused: { item: string; why: string }[] } {
  const next = [...list];
  const refused: { item: string; why: string }[] = [];
  for (const item of splitTokens(text)) {
    if (next.includes(item)) continue;
    const why = opts.validate?.(item) ?? null;
    if (why) refused.push({ item, why });
    else if (opts.max !== undefined && next.length >= opts.max) refused.push({ item, why: `At most ${opts.max}.` });
    else next.push(item);
  }
  return { next, refused };
}
