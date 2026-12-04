// (0.2.6, AlphaNovaLight) The creature browser's logic (src/creatures/model.ts): the catalog filtered and sorted for the
// grid, names players see, picture addresses, the game's numbers from template_fields, the tiers and what one puts in a
// form, a creature's numbers with a tier on top (0.2.7, creature_stats); and "Place a Flame Altar here"
// (src/bases/model.ts): the owner as the route takes it, the players to choose from.
import { describe, expect, test } from "bun:test";
import { ownerBody, playerChoices } from "../src/bases/model";
import {
  DEFAULT_LIMITS, filterCreatures, kindCounts, levelText, nameOf, portraitUrl, statsFrom, statsLevel, strengthText, tierProblem, tierValues, uniqueRows, wordsOf,
  type CreatureRow, type StatsAnswer, type Tier,
} from "../src/creatures/model";

const rows: CreatureRow[] = [
  { guid: "g1", name: "Enemy_Wildlife_Wolf_T2", display: "Wolf", kind: "wildlife", faction: "Wildlife", level: 12, levelMax: 12 },
  { guid: "g2", name: "Enemy_Fell_Brute_T3", display: "", displayName: "Enemy_Fell_Brute_T3", kind: "enemy", faction: "Fell", level: 18, levelMax: 22 },
  { guid: "g3", name: "Enemy_Boss_Queen", display: "Scavenger Matron", kind: "enemy", level: 25, boss: true },
  { guid: "g4", name: "Animal_Sheep", display: "Sheep", kind: "animal", level: 1 },
  { guid: "g5", name: "NPC_Blacksmith", display: "Blacksmith", kind: "villager" },
  { guid: "g6", name: "Mod_Glow_Wisp", display: "Glow Wisp", kind: null, runtime: true },
  { guid: "g1b", name: "enemy_wildlife_wolf_t2", display: "Wolf (again)", kind: "wildlife" },
];

describe("the creature catalog in the browser", () => {
  test("one row per template, with counts for the chips", () => {
    const u = uniqueRows(rows);
    expect(u).toHaveLength(6);
    expect(kindCounts(u)).toEqual({ all: 6, boss: 1, enemy: 2, wildlife: 1, animal: 1, villager: 1, other: 1 });
  });
  test("the name players see, else words from the template name, marked as a guess", () => {
    expect(nameOf(rows[0])).toEqual({ name: "Wolf", guess: false });
    expect(nameOf(rows[1])).toEqual({ name: "Fell Brute T3", guess: true });
    expect(wordsOf("Enemy_Wildlife_Wolf_T2")).toBe("Wolf T2");
    expect(wordsOf("Enemy")).toBe("Enemy");
  });
  test("a kind, the bosses, a search over every word; what the name starts with comes first", () => {
    const u = uniqueRows(rows);
    expect(filterCreatures(u, { kind: "enemy" }).map((r) => r.guid)).toEqual(["g2", "g3"]);
    expect(filterCreatures(u, { kind: "boss" }).map((r) => r.guid)).toEqual(["g3"]);
    expect(filterCreatures(u, { kind: "other" }).map((r) => r.guid)).toEqual(["g6"]);
    expect(filterCreatures(u, { query: "fell brute" }).map((r) => r.guid)).toEqual(["g2"]);
    expect(filterCreatures(u, { query: "WILD" }).map((r) => r.guid)).toEqual(["g1"]);
    // by kind (enemies, wildlife, animals, villagers, then the rest), then by name
    expect(filterCreatures(u, {}).map((r) => r.guid)).toEqual(["g2", "g3", "g1", "g4", "g5", "g6"]);
    expect(filterCreatures(u, { query: "s" }).map((r) => r.guid)[0]).toBe("g3");
  });
  test("levels and pictures", () => {
    expect(levelText(rows[0])).toBe("Level 12");
    expect(levelText(rows[1])).toBe("Level 18–22");
    expect(levelText(rows[4])).toBeNull();
    const root = "https://assets.kiln.nexus/v1/creatures/1287369/";
    expect(portraitUrl(root, "Enemy_Wildlife_Wolf_T2")).toBe(root + "Enemy_Wildlife_Wolf_T2@128.webp");
    expect(portraitUrl(root, "Enemy_Wildlife_Wolf_T2", 256)).toBe(root + "Enemy_Wildlife_Wolf_T2.webp");
    expect(portraitUrl(root, "a b/c", 64)).toBe(root + "a%20b%2Fc@64.webp");
    expect(portraitUrl(undefined, "Enemy_Wildlife_Wolf_T2")).toBeNull();
  });
  test("the game's numbers from the template's fields (the wolf's, read on a lab server)", () => {
    const s = statsFrom([
      { path: "EnemyScaling.enemyLevelScaling.healthScaleFactor", value: 0.35 },
      { path: "EnemyScaling.playerCountScaling.healthScaling", value: 0.48 },
      { path: "EnemyScaling.playerCountScaling.damageScaling", value: 0.05 },
      { path: "DamageMod.dataStorage[2]", value: 1 },
      { path: "DamageMod.dataStorage[0]", value: "x" },
    ]);
    expect(s).toEqual({ healthPerLevel: 0.35, playerHealth: 0.48, playerDamage: 0.05, damage: 1 });
    expect(statsFrom(null)).toEqual({});
  });
});

describe("the creature tiers", () => {
  const tough: Tier = { id: "tough", name: "Tough", health: 2, damage: 1.25, level: null };
  test("no upper ends: only a factor of 0 or below or a level below 1 is wrong; one name each", () => {
    expect(tierProblem([tough])).toBeNull();
    expect(tierProblem([])).toContain("at least one");
    expect(tierProblem([{ ...tough, health: 400, damage: 0.01, level: 5000 }])).toBeNull();
    expect(tierProblem([{ ...tough, health: 0 }])).toContain("health, a number above 0");
    expect(tierProblem([{ ...tough, damage: -1 }])).toContain("damage, a number above 0");
    expect(tierProblem([{ ...tough, health: Number.NaN }])).toContain("health");
    expect(tierProblem([{ ...tough, level: 0 }])).toContain("a whole number from 1");
    expect(tierProblem([{ ...tough, level: 2.5 }])).toContain("level");
    expect(tierProblem([tough, { ...tough, id: "b", name: "tough" }])).toContain("Two tiers");
    expect(tierProblem([{ ...tough, name: "  " }])).toContain("needs a name");
    expect(tierProblem(Array.from({ length: DEFAULT_LIMITS.tiers + 1 }, (_, i) => ({ ...tough, id: `t${i}`, name: `T${i}` })))).toContain("At most");
  });
  test("what a tier puts in a form: a factor of 1 is the game's own (empty), the level chosen beats the tier's", () => {
    expect(tierValues(null, null)).toEqual({ level: null, health: null, damage: null });
    expect(tierValues(null, 30)).toEqual({ level: 30, health: null, damage: null });
    expect(tierValues(tough, null)).toEqual({ level: null, health: 2, damage: 1.25 });
    expect(tierValues({ ...tough, damage: 1, level: 40 }, null)).toEqual({ level: 40, health: 2, damage: null });
    expect(tierValues({ ...tough, level: 40 }, 12)).toEqual({ level: 12, health: 2, damage: 1.25 });
  });
});

describe("a creature's numbers (creature_stats)", () => {
  // the Vukah at level 20, as a lab server's Kiln worked it out (health 1031)
  const vukah: StatsAnswer = { template: "g", level: 20, levelMax: 30, players: 1, scaled: true, health: 1031, damage: 85.4 };
  test("health and a hit's damage, a tier's factors on top", () => {
    expect(strengthText(vukah)).toBe("1,031 health · 85 damage a hit");
    expect(strengthText(vukah, { health: 10, damage: 2.5 })).toBe("10,310 health · 214 damage a hit");
    expect(strengthText(vukah, { health: 4, damage: 1 })).toBe("4,124 health · 85 damage a hit");
    expect(strengthText({ ...vukah, damage: null }, null)).toBe("1,031 health");
    expect(strengthText({ ...vukah, scaled: false, health: null, damage: null })).toBeNull();
    expect(strengthText(undefined)).toBeNull();
  });
  test("the level asked for: the one chosen, else the tier's, else the creature's lowest", () => {
    expect(statsLevel(33, { level: 40 }, { level: 12 })).toBe(33);
    expect(statsLevel(null, { level: 40 }, { level: 12 })).toBe(40);
    expect(statsLevel(null, { level: null }, { level: 12 })).toBe(12);
    expect(statsLevel(null, null, { level: null })).toBe(1);
  });
});

describe("the altar's owner", () => {
  test("as the route takes it", () => {
    expect(ownerBody({ kind: "none" })).toBeNull();
    expect(ownerBody({ kind: "player", id: "76561198000000001", name: "Brannoc" })).toEqual({ player: "76561198000000001" });
    expect(ownerBody({ kind: "team", id: "t-ember", name: "Ember Guard" })).toEqual({ team: "t-ember" });
    expect(ownerBody({ kind: "base", id: "6f1c2a90-0000-4000-8000-000000000001", name: "x" })).toEqual({ base: "6f1c2a90-0000-4000-8000-000000000001" });
  });
  test("the players: online first, then those the activity log knows, once each, never one without a SteamID", () => {
    const got = playerChoices(
      [{ name: "Brannoc", steamId: "76561198000000001" }, { name: "Guest" }, { name: "Bot Alder", steamId: "0" }],
      [{ steamId: "76561198000000001", name: "Brannoc", online: true }, { steamId: "76561198000000002", name: "Ysolde", online: false }, { steamId: null, name: "Nobody", online: false }],
    );
    expect(got).toEqual([{ id: "76561198000000001", name: "Brannoc", online: true }, { id: "76561198000000002", name: "Ysolde", online: false }]);
    expect(playerChoices(undefined, null)).toEqual([]);
  });
});
