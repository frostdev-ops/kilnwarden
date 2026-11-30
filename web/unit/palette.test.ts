import { describe, expect, test } from "bun:test";
import { grouped, jobEntries, rank, score, type PaletteEntry } from "../src/shell/paletteRank";

const e = (title: string, group = "Pages", extra: Partial<PaletteEntry> = {}): PaletteEntry => ({ id: title, title, group, ...extra });
const LIST = [e("Players"), e("Player activity"), e("Map"), e("Saved commands"), e("Panel settings"), e("Restart the server…", "Actions", { keywords: "reboot stop" }), e("/give", "Commands", { sub: "Gives a player an item" })];

describe("the command palette's ranking", () => {
  test("no text: everything, in its own order", () => {
    expect(rank(LIST, "").map((x) => x.title)).toEqual(LIST.map((x) => x.title));
    expect(rank(LIST, "   ", 3).length).toBe(3);
  });

  test("the title's start before a word's start before anywhere", () => {
    // the two titles that start with it, then the command whose second line says "player"
    expect(rank(LIST, "pla").map((x) => x.title)).toEqual(["Players", "Player activity", "/give"]);
    expect(rank(LIST, "set").map((x) => x.title)).toEqual(["Panel settings"]);
    expect(score(e("Saved commands"), "com")).toBeGreaterThan(score(e("Welcome"), "com"));
    expect(score(e("Map"), "ma")).toBeGreaterThan(score(e("Saved commands"), "ma"));
  });

  test("keywords and the second line find it too, below a title match", () => {
    expect(rank(LIST, "reboot").map((x) => x.title)).toEqual(["Restart the server…"]);
    expect(rank(LIST, "item").map((x) => x.title)).toEqual(["/give"]);
    expect(rank(LIST, "give")[0].title).toBe("/give");
  });

  test("every word must be found; accents and case do not matter", () => {
    expect(rank(LIST, "player act").map((x) => x.title)).toEqual(["Player activity"]);
    expect(rank(LIST, "player zzz")).toEqual([]);
    expect(rank([e("Été")], "ete").length).toBe(1);
  });

  test("groups keep the ranked order", () => {
    const g = grouped(rank(LIST, "s"));
    expect(g.map((x) => x.group)).toContain("Pages");
    expect(g.flatMap((x) => x.entries).length).toBe(rank(LIST, "s").length);
  });
});

describe("the command palette's actions", () => {
  const me = (permissions: string[], owner = false) => ({ owner, permissions });
  const pages = (...paths: string[]) => (p: string) => paths.includes(p);
  test("only what the account may do: a role that may only look at the mods is not offered Add a mod", () => {
    const looker = jobEntries(me(["updates.view", "schedules.view"]), pages("/mods", "/schedules"), false).map((x) => x.id);
    expect(looker).toEqual([]);
    const helper = jobEntries(me(["updates.install", "users.manage", "schedules.manage"]), pages("/mods", "/schedules"), true).map((x) => x.id);
    expect(helper).toEqual(["do:restart", "do:account", "do:mod", "do:schedule"]);
    // the owner may do all of it, where the page is there
    expect(jobEntries(me([], true), pages("/schedules"), false).map((x) => x.id)).toEqual(["do:account", "do:schedule"]);
  });
});
