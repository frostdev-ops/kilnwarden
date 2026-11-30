// What the Users and roles page works out from its data (0.2.1: pages/usersModel.ts): pure, so the pickers on that
// page show and send what its forms did.
import { describe, expect, test } from "bun:test";
import type { PermissionModule } from "../src/api/types";
import { ROLE_ID, commandOptions, filterModules, levelOptions, roleNotes, sameRoles } from "../src/pages/usersModel";

describe("Users and roles", () => {
  test("a role's notes say what to know before giving it", () => {
    expect(roleNotes({ builtin: true, require2fa: false })).toBe("");
    expect(roleNotes({ builtin: false, require2fa: false })).toBe("custom role");
    expect(roleNotes({ builtin: true, require2fa: true })).toBe("needs two-factor sign-in");
    expect(roleNotes({ builtin: false, require2fa: true })).toBe("custom role · needs two-factor sign-in");
  });

  test("the same roles in another order are the same roles", () => {
    expect(sameRoles(["viewer", "helper"], ["helper", "viewer"])).toBe(true);
    expect(sameRoles(["viewer"], ["viewer", "helper"])).toBe(false);
    expect(sameRoles(["viewer", "admin"], ["viewer", "helper"])).toBe(false);
    expect(sameRoles([], [])).toBe(true);
  });

  test("the command levels above what a role may have are there, switched off, and say why", () => {
    const o = levelOptions("admin");
    expect(o.map((x) => x.value)).toEqual(["none", "everyone", "admin", "console"]);
    expect(o.map((x) => !!x.disabled)).toEqual([false, false, false, true]);
    expect(o[3].title).toBe("Above what this role may have (at most admin).");
    expect(levelOptions("console").some((x) => x.disabled)).toBe(false);
    expect(levelOptions("none").filter((x) => !x.disabled).map((x) => x.value)).toEqual(["none"]);
  });

  test("the server's commands become options whose value is the name a role keeps", () => {
    const o = commandOptions([{ name: "weather", description: "sets the weather", owner: "kiln", node: "kiln.command.weather" }, { name: "claim", owner: "claims" }, { name: "weather", owner: "dup" }, { name: "" } as never]);
    expect(o).toEqual([
      { value: "claim", label: "/claim", sub: undefined, group: "claims", keywords: undefined },
      { value: "weather", label: "/weather", sub: "sets the weather", group: "kiln", keywords: "kiln.command.weather" },
    ]);
    expect(commandOptions([{ name: "x" }])[0].group).toBe("other");
  });

  test("a new role's id is as the server takes it", () => {
    for (const ok of ["helper", "a", "night-watch_2"]) expect(ROLE_ID.test(ok)).toBe(true);
    for (const no of ["", "Helper", "2nd", "-x", "a b", "x".repeat(33)]) expect(ROLE_ID.test(no)).toBe(false);
  });

  const mods: PermissionModule[] = [
    { module: "players", title: "Players", enabled: true, permissions: [
      { name: "players.kick", title: "Kick a player", description: "Ends their connection", defaultRole: "moderator", sensitive: false },
      { name: "players.ban", title: "Ban a player", description: null, defaultRole: "admin", sensitive: true },
    ] },
    { module: "acme", title: "Certificates (ACME)", enabled: true, permissions: [{ name: "acme.renew", title: "Renew the certificate now", description: null, defaultRole: "owner", sensitive: true }] },
    { module: "auth", title: "Sign-in", enabled: true, permissions: [] },
  ];

  test("the permission list's filter: every word, in a module's title or a permission's title, name or description", () => {
    expect(filterModules(mods, "").map((m) => m.module)).toEqual(["players", "acme"]); // a module with nothing to tick is left out
    expect(filterModules(mods, "kick")).toEqual([{ ...mods[0], permissions: [mods[0].permissions[0]] }]);
    expect(filterModules(mods, "connection")[0].permissions.map((p) => p.name)).toEqual(["players.kick"]);
    expect(filterModules(mods, "players").map((m) => m.permissions.length)).toEqual([2]); // the module's title: all of it
    expect(filterModules(mods, "players ban")[0].permissions.map((p) => p.name)).toEqual(["players.ban"]); // a word from the module, a word from the permission
    expect(filterModules(mods, "ACME.RENEW").map((m) => m.module)).toEqual(["acme"]);
    expect(filterModules(mods, "sign-in")).toEqual([]);
    expect(filterModules(mods, "zzz")).toEqual([]);
  });
});
