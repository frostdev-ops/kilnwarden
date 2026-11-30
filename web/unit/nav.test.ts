import { describe, expect, test } from "bun:test";
import type { NavModule } from "../src/api/types";
import { SECTIONS, buildNav, isActive, sectionOf } from "../src/state/nav";

const mod = (id: string, pages: [string, string, string?][], icon = "x"): NavModule => ({
  id, title: id, icon, widgets: [], permissions: [],
  pages: pages.map(([pid, entry, kind]) => ({ id: pid, title: pid[0].toUpperCase() + pid.slice(1), kind: (kind ?? "builtin") as never, entry, icon: null })),
});

describe("navigation", () => {
  test("entries become app paths, ordered like the server's pages", () => {
    const nav = buildNav([
      mod("users", [["users", "users"]]),
      mod("players", [["players", "players"], ["map", "map"]]),
      mod("commands", [["console", "console"]]),
      mod("configs", [["configs", "configs"]]),
      mod("auth", [["account", "auth/account"]]),
    ]);
    expect(nav.map((n) => n.path)).toEqual(["/servers/this/admin/players", "/servers/this/admin/map", "/servers/this/configs", "/commands", "/users"]);
    expect(nav.find((n) => n.path === "/commands")?.group).toBe("server");
  });

  test("extension pages and unknown entries go to the module page", () => {
    const nav = buildNav([mod("mymod", [["stats", "mymod/stats"], ["cfg", "panel.json", "declarative"]])]);
    expect(nav.map((n) => n.path).sort()).toEqual(["/m/mymod/cfg", "/m/mymod/stats"]);
  });

  test("no modules, no pages (nothing is a placeholder)", () => {
    expect(buildNav([])).toEqual([]);
  });

  test("web-only module pages are real pages in their groups", () => {
    const nav = buildNav([mod("metrics", [["metrics", "metrics"]]), mod("webhooks", [["webhooks", "webhooks"]]), mod("public", [["public-page", "public-page"]]),
      mod("activity", [["activity", "activity"]]), mod("core", [["settings", "core/settings"]])]);
    expect(nav.map((n) => [n.path, n.group])).toEqual([["/activity", "server"], ["/metrics", "server"], ["/settings", "panel"], ["/webhooks", "panel"], ["/public-page", "panel"]]);
  });

  test("the same path once", () => {
    const nav = buildNav([mod("commands", [["console", "console"], ["commands", "commands"]])]);
    expect(nav.length).toBe(1);
  });

  test("active by prefix", () => {
    const [n] = buildNav([mod("users", [["users", "users"]])]);
    expect(isActive(n, "/users")).toBe(true);
    expect(isActive(n, "/users/roles")).toBe(true);
    expect(isActive(n, "/usersx")).toBe(false);
  });
});

test('legacy Console page identity is preserved but displayed as Commands', () => {
  const [n] = buildNav([mod('server', [['console', 'console']])]);
  expect(n.key).toBe('server:console');
  expect(n.path).toBe('/commands');
  expect(n.title).toBe('Commands');
});

describe("the admin deck-out's pages (0.2.0)", () => {
  test("Spawners, Raids, Teams and Bases are admin pages in the server group, in the server's order", () => {
    const nav = buildNav([
      mod("spawners", [["spawners", "spawners"], ["raids", "raids"]]),
      mod("teams", [["teams", "teams"]]),
      mod("bases", [["bases", "bases"]]),
      mod("players", [["players", "players"], ["map", "map"]]),
      mod("combat", [["combat", "combat"]]),
    ]);
    expect(nav.map((n) => [n.path, n.group])).toEqual([
      ["/servers/this/admin/players", "server"], ["/servers/this/admin/map", "server"], ["/servers/this/admin/teams", "server"], ["/servers/this/admin/bases", "server"],
      ["/servers/this/admin/combat", "server"], ["/servers/this/admin/spawners", "server"], ["/servers/this/admin/raids", "server"],
    ]);
  });
});

describe("the list's sections (0.2.1)", () => {
  test("every page falls in one of five sections, by the server's order", () => {
    const nav = buildNav([
      mod("players", [["players", "players"], ["map", "map"], ["zones", "zones"]]), mod("teams", [["teams", "teams"], ["bases", "bases"]]),
      mod("items", [["items", "items"], ["spawn", "spawn"]]), mod("creatures", [["spawners", "spawners"], ["raids", "raids"]]),
      mod("content", [["content", "content"], ["gamedata", "gamedata"]]), mod("saves", [["saves", "saves"]]), mod("configs", [["configs", "configs"]]),
      mod("commands", [["console", "console"]]), mod("updates", [["mods", "mods"]]), mod("schedules", [["schedules", "schedules"]]), mod("metrics", [["metrics", "metrics"]]),
      mod("users", [["users", "users"]]), mod("core", [["settings", "core/settings"]]), mod("mymod", [["stats", "mymod/stats"]]),
    ]);
    const by = (id: string) => nav.filter((n) => sectionOf(n) === id).map((n) => n.path.replace(/^\/servers\/this\/(admin\/)?/, "/"));
    expect(by("players")).toEqual(["/players", "/map", "/zones", "/teams", "/bases"]);
    expect(by("world")).toEqual(["/items", "/spawn", "/spawners", "/raids"]);
    expect(by("data")).toEqual(["/content", "/gamedata", "/saves", "/configs"]);
    expect(by("run")).toEqual(["/commands", "/mods", "/schedules", "/metrics"]);
    expect(by("panel")).toEqual(["/m/mymod/stats", "/settings", "/users"]);
    expect(nav.every((n) => SECTIONS.some((s) => s.id === sectionOf(n)))).toBe(true);
  });
});
