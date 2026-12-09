// SPDX-License-Identifier: MIT
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Config;
using Kilnwarden.Hosting;
using Kilnwarden.Http;
using Kilnwarden.Kap;
using Kilnwarden.Modules;
using Kilnwarden.Offline.Support;
using Kilnwarden.Routing;
using Kilnwarden.Server;
using Kilnwarden.Storage;

namespace Kilnwarden.Offline.Auth;

/// <summary>Pure service/pipeline checks: no listener, upstream connection or game.</summary>
public class DefensivePolicyTests
{
    [Theory]
    [InlineData("update_stage", "kind")]
    [InlineData("update_rollback", "unit")]
    [InlineData("update_cancel", "unit")]
    public void Raw_kiln_staging_is_owner_only_even_with_a_delegated_op(string op, string field)
    {
        using var f = new Fixture();
        f.Auth.Roles.Put(new RoleDef { Id = "installer", Name = "Installer", Grants = ["mods." + op] });
        var installer = f.PrincipalAs("installer");
        Assert.False(KapGate.CheckOp(installer, op, new JsonObject { [field] = "kiln" }, f.Registry, requireRecent: false).Allowed);
        Assert.True(KapGate.CheckOp(installer, op, new JsonObject { [field] = field == "kind" ? "mod" : "mod.example" }, f.Registry, requireRecent: false).Allowed);
    }

    [Fact]
    public void Unknown_ops_and_topics_fail_closed_even_for_owner()
    {
        using var f = new Fixture();
        var p = f.Principal();
        Assert.False(KapGate.CheckOp(p, "future_op", null, f.Registry).Allowed);
        Assert.False(KapGate.CheckTopic(p, "future_topic", f.Registry).Allowed);
    }

    [Theory]
    [InlineData("config_set")]
    [InlineData("command_run")]
    [InlineData("future_op")]
    public void Audit_never_keeps_unstructured_game_arguments(string op)
    {
        var args = new JsonObject { ["line"] = "private fixture value", ["nested"] = new JsonObject { ["Password"] = "private fixture value" } };
        Assert.DoesNotContain("private fixture value", KapGateway.Redact(op, args).ToJsonString());
    }

    /// <summary>Audit follow-up: command_run keeps the parsed command name and safe shape metadata (argument count,
    /// run-as-player flag, the level it ran at), never the line, its arguments or the player id.</summary>
    [Fact]
    public void Command_run_audit_keeps_the_command_name_and_safe_metadata_only()
    {
        var args = new JsonObject { ["line"] = "  /Kick bob private-fixture-secret", ["steamId"] = "76561198000000042", ["source"] = "dashboard" };
        var o = KapGateway.Redact("command_run", args, KapCaller.ForUser("ann", CommandLevel.Admin));
        var json = o.ToJsonString();
        Assert.Equal("kick", o["command"]!.GetValue<string>());
        Assert.Equal(2, o["argCount"]!.GetValue<int>());
        Assert.True(o["asPlayer"]!.GetValue<bool>());
        Assert.Equal("admin", o["level"]!.GetValue<string>());
        Assert.True(o["redacted"]!.GetValue<bool>());
        foreach (var leak in new[] { "bob", "private-fixture-secret", "76561198000000042", "dashboard", "Kick" })
            Assert.DoesNotContain(leak, json);
    }

    [Theory]
    [InlineData("hunter2=private-fixture-secret")]
    [InlineData("/p@ss:private-fixture-secret rest")]
    [InlineData("private-fixture-secret-that-is-much-longer-than-any-command-name")]
    [InlineData("/ünïcode-private-fixture-secret")]
    public void Command_run_audit_drops_first_words_that_are_not_command_names(string line)
    {
        var o = KapGateway.Redact("command_run", new JsonObject { ["line"] = line }, null);
        Assert.DoesNotContain("private-fixture-secret", o.ToJsonString());
        Assert.Null(o["command"]);
        Assert.False(o["commandValid"]!.GetValue<bool>());
        Assert.Null(o["level"]);
    }

    [Theory]
    [InlineData(null, 0)]
    [InlineData("", 0)]
    [InlineData("   ", 0)]
    [InlineData("/help", 0)]
    [InlineData("help   a\tb  c ", 3)]
    public void Command_run_audit_counts_arguments_without_keeping_them(string? line, int count)
    {
        var args = new JsonObject();
        if (line is not null) args["line"] = line;
        var o = KapGateway.Redact("command_run", args, null);
        Assert.Equal(count, o["argCount"]!.GetValue<int>());
        Assert.False(o["asPlayer"]!.GetValue<bool>());
    }

    /// <summary>Audit follow-up 2: command_run entries add the command's own outcome from Kiln.Admin's result (ran ok,
    /// not found, denied, parse error, canceled) as booleans, never its name, error or output text.</summary>
    [Theory]
    [InlineData(true, true, false, false, false)]   // ran ok
    [InlineData(false, false, false, false, false)] // no such command
    [InlineData(true, false, true, false, false)]   // denied
    [InlineData(true, false, false, false, true)]   // parse error
    [InlineData(true, false, false, true, false)]   // canceled by a hook
    public void Command_run_audit_adds_the_commands_own_outcome_as_booleans(bool found, bool ok, bool denied, bool canceled, bool parseError)
    {
        var res = KapResult.FromFrame(new JsonObject
        {
            ["t"] = "res", ["ok"] = true, ["op"] = "command_run", ["ms"] = 1,
            ["data"] = new JsonObject
            {
                ["name"] = "private-fixture-name", ["found"] = found, ["ok"] = ok, ["denied"] = denied, ["canceled"] = canceled,
                ["parseError"] = parseError, ["error"] = "private-fixture-error", ["output"] = new JsonArray("private-fixture-output"),
            },
        });
        var o = KapGateway.Redact("command_run", new JsonObject { ["line"] = "/time private-fixture-arg" }, null);
        KapGateway.AddCommandOutcome(o, res);
        var outcome = o["outcome"]!.AsObject();
        Assert.Equal(KapGateway.CommandOutcomeFields, outcome.Select(kv => kv.Key));
        Assert.Equal(found, outcome["found"]!.GetValue<bool>());
        Assert.Equal(ok, outcome["ok"]!.GetValue<bool>());
        Assert.Equal(denied, outcome["denied"]!.GetValue<bool>());
        Assert.Equal(canceled, outcome["canceled"]!.GetValue<bool>());
        Assert.Equal(parseError, outcome["parseError"]!.GetValue<bool>());
        Assert.DoesNotContain("private-fixture", o.ToJsonString());
    }

    [Fact]
    public void Command_run_outcome_is_left_out_when_the_request_failed_and_non_booleans_become_null()
    {
        var o = KapGateway.Redact("command_run", new JsonObject { ["line"] = "/time" }, null);
        KapGateway.AddCommandOutcome(o, KapResult.Fail("command_run", "op_failed", "line required"));
        KapGateway.AddCommandOutcome(o, KapResult.FromFrame(new JsonObject { ["t"] = "res", ["ok"] = true, ["op"] = "command_run", ["data"] = new JsonArray() }));
        Assert.Null(o["outcome"]);
        KapGateway.AddCommandOutcome(o, KapResult.FromFrame(new JsonObject
        {
            ["t"] = "res", ["ok"] = true, ["op"] = "command_run",
            ["data"] = new JsonObject { ["found"] = "private-fixture-secret", ["ok"] = 1, ["denied"] = new JsonObject { ["x"] = true } },
        }));
        var outcome = o["outcome"]!.AsObject();
        Assert.All(KapGateway.CommandOutcomeFields, f => Assert.True(outcome.ContainsKey(f) && outcome[f] is null));
        Assert.DoesNotContain("private-fixture-secret", o.ToJsonString());
    }

    [Theory]
    [InlineData("config_set")]
    [InlineData("command_complete")]
    [InlineData("future_op")]
    public void Other_ops_keep_only_the_field_count(string op)
    {
        var o = KapGateway.Redact(op, new JsonObject { ["line"] = "/kick bob", ["text"] = "/kick" }, KapCaller.ForUser("ann", CommandLevel.Admin));
        Assert.Equal(["redacted", "fieldCount"], o.Select(kv => kv.Key));
    }

    [Fact]
    public async Task Sensitive_actions_require_explicit_recent_proof()
    {
        using var f = new Fixture();
        var p = f.Principal();
        var r = await f.Request("POST", "/api/users", p, new { name = "helper", password = "another fixture password", roles = new[] { "viewer" } });
        Assert.Equal(403, r.Status);
        Assert.Contains("reauth_required", Encoding.UTF8.GetString(r.Body.Span));
        Assert.False(KapGate.CheckOp(p, "config_set", null, f.Registry).Allowed);
    }

    /// <summary>(0.1.8) altars_list says where players' bases stand: a moderator read, as build_bases is. A viewer may
    /// not call it, so its session never lists it either (KapGate.Visible filters ready.ops through CheckOp) and the map
    /// hides its altar layer; the viewer keeps the map's zones.</summary>
    [Fact]
    public void Flame_altars_are_for_moderators_not_viewers()
    {
        using var f = new Fixture();
        var viewer = f.PrincipalAs("viewer");
        var moderator = f.PrincipalAs("moderator");
        Assert.False(KapGate.CheckOp(viewer, "altars_list", null, f.Registry).Allowed);
        Assert.False(KapGate.CheckOp(viewer, "build_bases", null, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(viewer, "zones_list", null, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(moderator, "altars_list", null, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(moderator, "build_bases", null, f.Registry).Allowed);
    }

    /// <summary>(0.2.0, Kiln 0.2.0-dev.31.33) The combat tally and the server stats are Kilnwarden's deck-out: a moderator
    /// reads them (and the tally's live topic), a reset of the tally is an admin's, and a call that names `reset` in any
    /// form but a plain false is judged as a reset (Kiln.Admin resets only on true; the gate never judges it milder).</summary>
    [Fact]
    public void The_combat_tally_and_server_stats_are_a_moderators_read_and_a_reset_is_an_admins()
    {
        using var f = new Fixture();
        var viewer = f.PrincipalAs("viewer");
        var moderator = f.PrincipalAs("moderator");
        var admin = f.PrincipalAs("admin");
        foreach (var op in new[] { "combat_tally", "server_stats" })
        {
            Assert.False(KapGate.CheckOp(viewer, op, null, f.Registry).Allowed);
            Assert.True(KapGate.CheckOp(moderator, op, null, f.Registry).Allowed);
        }
        Assert.False(KapGate.CheckTopic(viewer, "tally", f.Registry).Allowed);
        Assert.True(KapGate.CheckTopic(moderator, "tally", f.Registry).Allowed);

        Assert.True(KapGate.CheckOp(moderator, "combat_tally", new JsonObject { ["reset"] = false }, f.Registry).Allowed);
        var asked = KapGate.CheckOp(moderator, "combat_tally", new JsonObject { ["reset"] = true }, f.Registry);
        Assert.False(asked.Allowed);
        Assert.Contains("combat.combat_tally_reset", asked.Message);
        foreach (var odd in new JsonNode?[] { JsonValue.Create("true"), JsonValue.Create(1), null, new JsonObject() })
            Assert.False(KapGate.CheckOp(moderator, "combat_tally", new JsonObject { ["reset"] = odd }, f.Registry).Allowed);
        var ok = KapGate.CheckOp(admin, "combat_tally", new JsonObject { ["reset"] = true }, f.Registry);
        Assert.True(ok.Allowed);
        Assert.True(ok.Rule!.Write, "a reset is audited");
        Assert.False(KapGate.CheckOp(admin, "combat_tally", null, f.Registry).Rule!.Write, "a read is not");
        // the reset has no op name of its own: the permission is a rule on the same op, so a browser cannot call it
        Assert.False(KapGate.CheckOp(admin, "combat_tally_reset", null, f.Registry).Allowed);
    }

    /// <summary>(0.2.6) A prop placed with AllowAltars is a Flame Altar, which founds a base: the gate asks for
    /// bases.place_altar on top of build_prop_place's own permission (an arg rule adds, never replaces), asks again
    /// (sensitive), and judges any flag it does not know as an altar (Kiln.Admin reads numbers and "A, B" as flags too).</summary>
    [Fact]
    public void An_altar_placed_through_build_prop_place_needs_place_altar_as_well_and_a_recent_proof()
    {
        using var f = new Fixture();
        var admin = f.PrincipalAs("admin");
        var moderator = f.PrincipalAs("moderator");
        JsonObject Place(JsonNode? flags) => new() { ["template"] = "Prop_X", ["x"] = 1, ["y"] = 2, ["z"] = 3, ["flags"] = flags?.DeepClone() };
        Assert.True(KapGate.CheckOp(admin, "build_prop_place", Place(new JsonArray("InBases", "DryRun")), f.Registry, requireRecent: false).Allowed);
        Assert.False(KapGate.CheckOp(admin, "build_prop_place", Place(new JsonArray("InBases")), f.Registry, requireRecent: false).Rule!.Sensitive);
        foreach (var flags in new JsonNode?[] { new JsonArray("AllowAltars"), JsonValue.Create("allowaltars"), JsonValue.Create("InBases,AllowAltars"),
                     new JsonArray("InBases, AllowAltars"), new JsonArray("4"), JsonValue.Create(4), new JsonArray(4), new JsonObject() })
        {
            var rule = KapPolicy.Rule("build_prop_place", Place(flags))!;
            Assert.Equal(KapPolicy.PlaceAltar, rule.Permission);
            Assert.True(rule.Sensitive && rule.Write);
            Assert.False(KapGate.CheckOp(moderator, "build_prop_place", Place(flags), f.Registry, requireRecent: false).Allowed);
        }
        // an admin has both, and is asked again first (a plain prop is not asked again)
        Assert.True(KapGate.CheckOp(admin, "build_prop_place", Place(new JsonArray("AllowAltars")), f.Registry, requireRecent: false).Allowed);
        Assert.Equal("reauth_required", KapGate.CheckOp(admin, "build_prop_place", Place(new JsonArray("AllowAltars")), f.Registry, f.Time.GetUtcNow()).Code);
        Assert.True(KapGate.CheckOp(admin, "build_prop_place", Place(new JsonArray("InBases")), f.Registry, f.Time.GetUtcNow()).Allowed);
        // a role with only the altar permission never places other props through it
        f.Auth.Roles.Put(new RoleDef { Id = "keeper", Name = "Base keeper", Grants = [KapPolicy.PlaceAltar] });
        var keeper = f.PrincipalAs("keeper");
        var refused = KapGate.CheckOp(keeper, "build_prop_place", Place(new JsonArray("AllowAltars")), f.Registry, requireRecent: false);
        Assert.False(refused.Allowed);
        Assert.Contains("build.build_prop_place", refused.Message);
        // and a role with build_prop_place but not the altar permission places props, never altars
        f.Auth.Roles.Put(new RoleDef { Id = "builder", Name = "Builder", Grants = ["build.build_prop_place"] });
        var builder = f.PrincipalAs("builder");
        Assert.True(KapGate.CheckOp(builder, "build_prop_place", Place(null), f.Registry, requireRecent: false).Allowed);
        Assert.Contains(KapPolicy.PlaceAltar, KapGate.CheckOp(builder, "build_prop_place", Place(new JsonArray("AllowAltars")), f.Registry, requireRecent: false).Message);
        // the Roles page lists them with their own titles
        Assert.Contains(KapPolicy.PermissionsOf("bases"), p => p.Name == KapPolicy.PlaceAltar && p.Sensitive && p.DefaultRole == Kilnwarden.Modules.BuiltinRole.Admin && p.Title.Contains("Flame Altar"));
        Assert.Contains(KapPolicy.PermissionsOf("combat"), p => p.Name == "combat.combat_tally_reset" && p.Title == "Combat tally (reset)");
        Assert.Contains(KapPolicy.PermissionsOf("spawners"), p => p.Name == KapPolicy.TiersEdit && !p.Sensitive && p.DefaultRole == Kilnwarden.Modules.BuiltinRole.Admin);
    }

    /// <summary>(0.3.1) Spawn with level, health or damage (Kiln 0.2.0-dev.32.28) scales creature strength like
    /// creature_spawn, so the gate also asks for creatures.creature_spawn and the Creatures module. A plain spawn (or
    /// explicit nulls) still only needs spawn.spawn, and the arg rule adds to rather than replaces spawn's own rule.</summary>
    [Fact]
    public void Spawn_with_strength_fields_requires_creature_spawn_and_creatures_module()
    {
        using var f = new Fixture();
        f.Auth.Roles.Put(new RoleDef { Id = "spawner_only", Name = "Spawner only", Grants = ["spawn.spawn"] });
        f.Auth.Roles.Put(new RoleDef { Id = "creature_only", Name = "Creature only", Grants = ["creatures.creature_spawn"] });
        f.Auth.Roles.Put(new RoleDef { Id = "both", Name = "Both", Grants = ["spawn.spawn", "creatures.creature_spawn"] });
        var spawnerOnly = f.PrincipalAs("spawner_only");
        var creatureOnly = f.PrincipalAs("creature_only");
        var both = f.PrincipalAs("both");

        static JsonObject Base() => new() { ["guid"] = "0a8f6b1e-0000-4000-8000-000000000001", ["count"] = 1, ["x"] = 1, ["y"] = 2, ["z"] = 3 };

        // 1. Plain spawn and explicit nulls are allowed for a spawn-only user.
        Assert.True(KapGate.CheckOp(spawnerOnly, "spawn", Base(), f.Registry, requireRecent: false).Allowed);
        Assert.True(KapGate.CheckOp(spawnerOnly, "spawn", null, f.Registry, requireRecent: false).Allowed);
        var allNull = Base();
        allNull["level"] = null;
        allNull["health"] = null;
        allNull["damage"] = null;
        Assert.True(KapGate.CheckOp(spawnerOnly, "spawn", allNull, f.Registry, requireRecent: false).Allowed);

        // Any non-null level, health or damage fails closed and names creatures.creature_spawn.
        foreach (var key in new[] { "level", "health", "damage" })
        {
            foreach (var val in new JsonNode[] { JsonValue.Create(1)!, JsonValue.Create(0)!, JsonValue.Create(-1)!, JsonValue.Create(1.5)!, JsonValue.Create(25)!, JsonValue.Create("strong")!, JsonValue.Create(false)!, new JsonArray(), new JsonObject() })
            {
                var args = Base();
                args[key] = val.DeepClone();
                var denied = KapGate.CheckOp(spawnerOnly, "spawn", args, f.Registry, requireRecent: false);
                Assert.False(denied.Allowed, $"{key}={val.ToJsonString()} must be denied for spawn-only");
                Assert.Contains("creatures.creature_spawn", denied.Message);
            }
        }

        // Exact case-sensitive match (matching Kiln.Admin's JsonObject["level"]): unknown-cased keys stay on plain spawn.
        var cased = Base();
        cased["Level"] = 25;
        Assert.Equal("spawn.spawn", KapPolicy.Rule("spawn", cased)?.Permission);

        // 2. A user with both spawn.spawn and creatures.creature_spawn is allowed with all three set (and not sensitive).
        var full = Base();
        full["level"] = 25;
        full["health"] = 3.5;
        full["damage"] = 2.0;
        var ok = KapGate.CheckOp(both, "spawn", full, f.Registry, f.Time.GetUtcNow());
        Assert.True(ok.Allowed);
        Assert.True(ok.Rule!.Write);
        Assert.False(ok.Rule.Sensitive);
        Assert.Equal("creatures.creature_spawn", ok.Rule.Permission);

        // A user with only creatures.creature_spawn is still denied spawn (both plain and with strength).
        var noSpawnPlain = KapGate.CheckOp(creatureOnly, "spawn", Base(), f.Registry, requireRecent: false);
        Assert.False(noSpawnPlain.Allowed);
        Assert.Contains("spawn.spawn", noSpawnPlain.Message);
        var noSpawnFull = KapGate.CheckOp(creatureOnly, "spawn", full, f.Registry, requireRecent: false);
        Assert.False(noSpawnFull.Allowed);
        Assert.Contains("spawn.spawn", noSpawnFull.Message);

        // 3. Creatures module switched off: spawn with strength is denied, plain spawn stays allowed.
        f.Registry.SetEnabled("creatures", false);
        foreach (var key in new[] { "level", "health", "damage" })
        {
            var args = Base();
            args[key] = 2;
            var off = KapGate.CheckOp(both, "spawn", args, f.Registry, requireRecent: false);
            Assert.False(off.Allowed);
            Assert.Contains("creatures module is switched off", off.Message);
        }
        Assert.True(KapGate.CheckOp(both, "spawn", Base(), f.Registry, requireRecent: false).Allowed);
        f.Registry.SetEnabled("creatures", true);

        // 4. Spawn module switched off: both plain and scaled spawn are denied even with creatures.creature_spawn.
        f.Registry.SetEnabled("spawn", false);
        var spawnOffPlain = KapGate.CheckOp(both, "spawn", Base(), f.Registry, requireRecent: false);
        Assert.False(spawnOffPlain.Allowed);
        Assert.Contains("spawn module is switched off", spawnOffPlain.Message);
        var spawnOffFull = KapGate.CheckOp(both, "spawn", full, f.Registry, requireRecent: false);
        Assert.False(spawnOffFull.Allowed);
        Assert.Contains("spawn module is switched off", spawnOffFull.Message);
        f.Registry.SetEnabled("spawn", true);

        // 5. PermissionsOf("creatures") lists creatures.creature_spawn once with the updated title; PermissionsOf("spawn") is unchanged.
        var creaturePerms = KapPolicy.PermissionsOf("creatures").Where(p => p.Name == "creatures.creature_spawn").ToList();
        var creatureSpawnPerm = Assert.Single(creaturePerms);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Admin, creatureSpawnPerm.DefaultRole);
        Assert.False(creatureSpawnPerm.Sensitive);
        Assert.Equal("Creature spawn (also needed for level, health or damage on the Spawn page)", creatureSpawnPerm.Title);
        Assert.Equal(["spawn.spawn", "spawn.spawn_item", "spawn.despawn_spawned"], KapPolicy.PermissionsOf("spawn").Select(p => p.Name));
        Assert.Equal("combat.combat_tally_reset", KapPolicy.ArgRules[0].Permission);
        Assert.Equal(KapPolicy.PlaceAltar, KapPolicy.ArgRules[1].Permission);
        Assert.Equal("creatures.creature_spawn", KapPolicy.ArgRules[2].Permission);

        // 6. KapGate.Visible still shows spawn to a spawn-only user.
        var session = new KapSession
        {
            Hello = new JsonObject(),
            Ready = new JsonObject(),
            Ops = new HashSet<string>(["spawn", "creature_spawn", "ping"], StringComparer.Ordinal),
            Topics = ["state"],
            Limits = KapLimits.Default,
            Generation = 1,
        };
        var (visibleOps, _) = KapGate.Visible(spawnerOnly, session, f.Registry);
        Assert.Contains("spawn", visibleOps);
        Assert.DoesNotContain("creature_spawn", visibleOps);
    }

    [Fact]
    public void Unknown_prop_flag_bits_are_refused_even_with_altar_permission_but_valid_numeric_and_combined_flags_work()
    {
        using var f = new Fixture();
        var admin = f.PrincipalAs("admin");
        foreach (var flags in new JsonNode[] { JsonValue.Create("128")!, JsonValue.Create("-1")!, new JsonArray("AllowAltars", "future"), new JsonArray("129"), new JsonArray(4) })
        {
            var decision = KapGate.CheckOp(admin, "build_prop_place", new JsonObject { ["flags"] = flags }, f.Registry, requireRecent: false);
            Assert.False(decision.Allowed);
            Assert.Equal("invalid", decision.Code);
        }
        // (0.2.7) Unloaded: Kiln.Admin takes it for build_prop_place since Kiln 0.2.0-dev.32.17 (a prop where nobody is)
        foreach (var flags in new JsonNode[] { JsonValue.Create("None")!, JsonValue.Create("0")!, new JsonArray("InBases, RespectZones"), new JsonArray("3"), new JsonArray("33"), JsonValue.Create("GameSave")!, JsonValue.Create("64")!, JsonValue.Create("InBases | DryRun")!,
                     JsonValue.Create("Unloaded")!, new JsonArray("9"), new JsonArray("AllowAltars", "Unloaded") })
            Assert.True(KapGate.CheckOp(admin, "build_prop_place", new JsonObject { ["flags"] = flags }, f.Registry, requireRecent: false).Allowed);
    }

    /// <summary>(0.2.0) A topic belongs to the module of its permission, as an op does: with the Spawners and raids module or the
    /// Combat module switched off, their live topics are refused too (and the Kiln Admin's server topics still need "server").</summary>
    [Fact]
    public void A_switched_off_module_refuses_its_topics_too()
    {
        using var f = new Fixture();
        var moderator = f.PrincipalAs("moderator");
        foreach (var topic in new[] { "spawners", "raids", "tally", "state", "metrics" })
            Assert.True(KapGate.CheckTopic(moderator, topic, f.Registry).Allowed, topic + " with every module on");
        f.Registry.SetEnabled("spawners", false);
        f.Registry.SetEnabled("combat", false);
        foreach (var topic in new[] { "spawners", "raids", "tally" })
        {
            var d = KapGate.CheckTopic(moderator, topic, f.Registry);
            Assert.False(d.Allowed, topic + " with its module off");
            Assert.Equal("forbidden", d.Code);
        }
        Assert.False(KapGate.CheckOp(moderator, "spawners_list", null, f.Registry).Allowed);
        foreach (var topic in new[] { "state", "metrics" })
            Assert.True(KapGate.CheckTopic(moderator, topic, f.Registry).Allowed, topic + " is the server module's");
        f.Registry.SetEnabled("spawners", true);
        Assert.True(KapGate.CheckTopic(moderator, "spawners", f.Registry).Allowed);
        Assert.False(KapGate.CheckTopic(moderator, "tally", f.Registry).Allowed);
    }

    /// <summary>(0.2.0) The deck-out's other lanes through the gate: a viewer reaches none of their lists, a moderator reads them
    /// (and the spawner and raid topics), an admin changes them, and the sensitive ones (PvP, protection, item edits,
    /// progression rules) ask for a recent proof first.</summary>
    [Fact]
    public void The_deck_outs_lists_are_moderators_changes_are_admins_and_the_sensitive_ones_ask_again()
    {
        using var f = new Fixture();
        var viewer = f.PrincipalAs("viewer");
        var moderator = f.PrincipalAs("moderator");
        var admin = f.PrincipalAs("admin");
        foreach (var op in new[] { "places_list", "spawners_list", "groups_list", "raids_list", "teams_list", "pvp_get", "bases_list", "objects_list", "powers_get", "item_edit_fields", "item_edits_list", "progression_rules_get" })
        {
            Assert.False(KapGate.CheckOp(viewer, op, null, f.Registry).Allowed, op + " for a viewer");
            Assert.True(KapGate.CheckOp(moderator, op, null, f.Registry).Allowed, op + " for a moderator");
        }
        foreach (var op in new[] { "places_set", "spawners_set", "raid_launch", "teams_set", "teams_member", "chest_label", "powers_set", "item_edits_remove", "creature_spawn" })
        {
            Assert.False(KapGate.CheckOp(moderator, op, null, f.Registry).Allowed, op + " for a moderator");
            Assert.True(KapGate.CheckOp(admin, op, null, f.Registry).Allowed, op + " for an admin");
        }
        foreach (var topic in new[] { "spawners", "raids", "tally" })
        {
            Assert.False(KapGate.CheckTopic(viewer, topic, f.Registry).Allowed, topic + " for a viewer");
            Assert.True(KapGate.CheckTopic(moderator, topic, f.Registry).Allowed, topic + " for a moderator");
        }
        // sensitive: refused until the session has a recent proof (requireRecent: the live check), allowed once it has not been asked for
        foreach (var op in new[] { "pvp_set", "bases_set", "objects_protect", "objects_remove", "item_edits_set", "progression_rules_set" })
        {
            Assert.False(KapGate.CheckOp(moderator, op, null, f.Registry).Allowed, op + " for a moderator");
            Assert.True(KapPolicy.Rule(op)!.Sensitive, op);
            Assert.True(KapGate.CheckOp(admin, op, null, f.Registry, requireRecent: false).Allowed, op + " for an admin (no proof asked here)");
        }
        // the lists a session shows: the moderator's ready.ops has the lists and not the changes
        Assert.False(KapGate.CheckOp(moderator, "teams_member", new JsonObject { ["team"] = "t", ["steamId"] = "1", ["action"] = "add" }, f.Registry).Allowed);
    }

    /// <summary>(0.2.3, the zone presets of Kiln 0.2.0-dev.32.1's admin pages) Heal and calm are fields of zones_add, as
    /// pvp ("safe", "arena"), kinds and base have been since 0.2.0: whatever a zone request carries (a PvP zone, a Safe zone
    /// that heals and calms, the map's radius-only change) it is the zones_add row, an admin's write that asks for no
    /// recent password, refused to viewers and moderators. The server's PvP mode is not a zone field: only pvp_set turns
    /// PvP on (the PvP tile's "Allow PvP in PvP zones" too), an admin's with a recent password. bases_list's altar lines
    /// (pos, level, name) are a moderator's read, as altars_list is.</summary>
    [Fact]
    public void Zone_presets_ride_on_zones_add_and_only_pvp_set_turns_pvp_on_with_a_recent_password()
    {
        using var f = new Fixture();
        var viewer = f.PrincipalAs("viewer");
        var moderator = f.PrincipalAs("moderator");
        var admin = f.PrincipalAs("admin");
        var later = f.Time.GetUtcNow().AddHours(2);  // no proof of this session is recent then
        JsonObject Zone(string name, Action<JsonObject>? more = null)
        {
            var z = new JsonObject { ["name"] = name, ["x"] = 3900.0, ["y"] = 60.0, ["z"] = 2100.0, ["radius"] = 30.0 };
            more?.Invoke(z);
            return z;
        }
        var requests = new[]
        {
            Zone("Duel ring", z => { z["deny"] = new JsonArray(); z["owners"] = new JsonArray(); z["allowAdmins"] = true; z["kinds"] = null; z["base"] = null; z["pvp"] = "arena"; }),
            Zone("Haven", z => { z["deny"] = new JsonArray(); z["owners"] = new JsonArray(); z["allowAdmins"] = true; z["kinds"] = null; z["base"] = null; z["pvp"] = "safe"; z["heal"] = 4; z["calm"] = true; }),
            Zone("Haven", z => { z["deny"] = new JsonArray(); z["owners"] = new JsonArray(); z["allowAdmins"] = true; }),
        };
        var rule = KapPolicy.Rule("zones_add")!;
        Assert.Equal(("zones", "zones.zones_add", Kilnwarden.Modules.BuiltinRole.Admin, true, false), (rule.Module, rule.Permission, rule.DefaultRole, rule.Write, rule.Sensitive));
        foreach (var args in requests)
        {
            Assert.Same(rule, KapPolicy.Rule("zones_add", args));  // no field makes it another rule
            Assert.False(KapGate.CheckOp(viewer, "zones_add", args, f.Registry).Allowed);
            Assert.False(KapGate.CheckOp(moderator, "zones_add", args, f.Registry).Allowed);
            Assert.True(KapGate.CheckOp(admin, "zones_add", args, f.Registry, later).Allowed);
        }
        var remove = KapPolicy.Rule("zones_remove")!;
        Assert.Equal((Kilnwarden.Modules.BuiltinRole.Admin, true, false), (remove.DefaultRole, remove.Write, remove.Sensitive));
        Assert.False(KapGate.CheckOp(moderator, "zones_remove", new JsonObject { ["name"] = "Haven" }, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(viewer, "zones_list", null, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(viewer, "gameplay_status", null, f.Registry).Allowed);  // zoneEffects, calmActive: what the tiles show
        // PvP on for the whole server: pvp_set only, an admin's, asked again without a recent proof
        var arenas = new JsonObject { ["mode"] = "arenas" };
        Assert.False(KapGate.CheckOp(moderator, "pvp_set", arenas, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(moderator, "pvp_get", null, f.Registry).Allowed);
        var stale = KapGate.CheckOp(admin, "pvp_set", arenas, f.Registry, later);
        Assert.False(stale.Allowed);
        Assert.Equal("reauth_required", stale.Code);
        Assert.True(KapGate.CheckOp(admin, "pvp_set", arenas, f.Registry, requireRecent: false).Allowed);
        // the Bases page's altar lines: who may see where the altars stand
        Assert.False(KapGate.CheckOp(viewer, "bases_list", null, f.Registry).Allowed);
        Assert.True(KapGate.CheckOp(moderator, "bases_list", null, f.Registry).Allowed);
        Assert.Equal(KapPolicy.Rule("altars_list")!.DefaultRole, KapPolicy.Rule("bases_list")!.DefaultRole);
    }

    [Fact]
    public async Task Reauth_contract_and_session_scope()
    {
        using var f = new Fixture();
        var p = f.Principal();
        Assert.Equal(400, (await f.Request("POST", "/api/auth/reauth", p, new { })).Status);
        Assert.Equal(400, (await f.Request("POST", "/api/auth/reauth", p, new { password = "fixture password", code = "123456" })).Status);
        Assert.Equal(401, (await f.Request("POST", "/api/auth/reauth", p, new { password = "wrong" })).Status);
        var good = await f.Request("POST", "/api/auth/reauth", p, new { password = "fixture password" });
        Assert.Equal(200, good.Status);
        Assert.Contains("reauthenticatedUntil", Encoding.UTF8.GetString(good.Body.Span));
        var fresh = f.Auth.ResolveHandle(p.Session.Handle)!;
        Assert.True(KapGate.CheckOp(fresh, "config_set", null, f.Registry).Allowed);
        var other = f.Auth.Resolve(f.Sessions.Create(f.Account, "launcher", true, "127.0.0.1", "").Record)!;
        Assert.False(KapGate.CheckOp(other, "config_set", null, f.Registry).Allowed);
        f.Time.Advance(TimeSpan.FromMinutes(10));
        var expired = f.Auth.ResolveHandle(p.Session.Handle)!;
        Assert.False(KapGate.CheckOp(expired, "config_set", null, f.Registry, f.Time.GetUtcNow()).Allowed);

    }

    [Fact]
    public async Task Account_management_tracks_the_targets_current_mapped_roles()
    {
        using var f = new Fixture();
        f.Auth.Roles.Put(new RoleDef { Id = "manager", Name = "Manager", Grants = ["users.view", "users.manage"] });
        var manager = f.PrincipalAs("manager");
        var target = f.Auth.Accounts.Add(new Account { Name = "helper", Roles = ["manager"] });
        f.Auth.SyncRoles(target.Id, "discord", ["admin"], null);
        f.Auth.MappedRoles = a => a.Synced.Values.SelectMany(ids => ids);
        async Task<bool> MayManage()
        {
            var response = await f.Request("GET", "/api/users/" + target.Id, manager, new { });
            Assert.Equal(200, response.Status);
            return JsonNode.Parse(response.Body.Span)!["canManage"]!.GetValue<bool>();
        }
        Assert.True(f.Sessions.MarkReauthenticated(manager.Session, manager.Account, f.Time.GetUtcNow() + AuthService.ReauthLifetime));
        Assert.False(await MayManage());
        Assert.Equal(403, (await f.Request("PATCH", "/api/users/" + target.Id, manager, new { })).Status);
        f.Auth.MappedRoles = _ => [];
        Assert.True(await MayManage());
        Assert.Equal(200, (await f.Request("PATCH", "/api/users/" + target.Id, manager, new { })).Status);
    }

    [Theory]
    [InlineData("PATCH", "")]
    [InlineData("POST", "/2fa/reset")]
    [InlineData("DELETE", "")]
    [InlineData("DELETE", "/sessions")]
    public async Task Account_actions_recheck_current_target_before_committing(string method, string suffix)
    {
        using var f = new Fixture();
        f.Auth.Roles.Put(new RoleDef { Id = "manager", Name = "Manager", Grants = ["users.manage"] });
        var manager = f.PrincipalAs("manager");
        Assert.True(f.Sessions.MarkReauthenticated(manager.Session, manager.Account, f.Time.GetUtcNow() + AuthService.ReauthLifetime));
        var target = f.Auth.Accounts.Add(new Account { Name = "helper", Roles = ["manager"] });
        f.Auth.SyncRoles(target.Id, "discord", ["manager"], null);

        // Pause the initial permission lookup at its existing mapping seam, then change the target snapshot.
        // The pending request must observe the new state when it actually acquires the write lock.
        using var initial = new ManualResetEventSlim();
        using var resume = new ManualResetEventSlim();
        f.Auth.MappedRoles = _ =>
        {
            initial.Set();
            if (!resume.Wait(TimeSpan.FromSeconds(5))) throw new TimeoutException();
            return [];
        };
        var pending = Task.Run(() => f.Request(method, $"/api/users/{target.Id}{suffix}", manager, new { }));
        try
        {
            Assert.True(initial.Wait(TimeSpan.FromSeconds(5)));
            f.Auth.Accounts.Update(target.Id, x => x with { Roles = ["admin"], PrivilegeStamp = x.PrivilegeStamp + 1 });
        }
        finally { resume.Set(); }
        Assert.Equal(403, (await pending).Status);
        Assert.Equal(new[] { "admin" }, f.Auth.Accounts.Find(target.Id)!.Roles);
    }

    [Fact]
    public async Task Pending_password_reset_rechecks_the_targets_roles()
    {
        using var f = new Fixture();
        f.Auth.Roles.Put(new RoleDef { Id = "manager", Name = "Manager", Grants = ["users.manage"] });
        var manager = f.PrincipalAs("manager");
        Assert.True(f.Sessions.MarkReauthenticated(manager.Session, manager.Account, f.Time.GetUtcNow() + AuthService.ReauthLifetime));
        var target = f.Auth.Accounts.Add(new Account { Name = "helper", Roles = ["manager"] });
        var slots = (SemaphoreSlim)typeof(PasswordHasher).GetField("_slots", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(f.Auth.Hasher)!;
        Assert.True(slots.Wait(0));
        Task<HttpResponse> pending;
        try
        {
            pending = f.Request("POST", $"/api/users/{target.Id}/password", manager, new { password = "another fixture password" });
            Assert.False(pending.IsCompleted);
            f.Auth.Accounts.Update(target.Id, x => x with { Roles = ["admin"], PrivilegeStamp = x.PrivilegeStamp + 1 });
        }
        finally { slots.Release(); }
        Assert.Equal(403, (await pending).Status);
        Assert.Equal(target.PasswordHash, f.Auth.Accounts.Find(target.Id)!.PasswordHash);
    }

    [Fact]
    public async Task Role_editor_can_clear_command_only_without_clearing_it_on_partial_updates()
    {
        using var f = new Fixture();
        var owner = f.Principal();
        Assert.Equal(200, (await f.Request("POST", "/api/auth/reauth", owner, new { password = "fixture password" })).Status);
        const string path = "/api/users/roles/helper";
        Assert.Equal(201, (await f.Request("POST", "/api/users/roles", owner, new { id = "helper", commandOnly = new[] { "kick" } })).Status);

        Assert.Equal(200, (await f.Request("PUT", path, owner, new { name = "Helpers" })).Status);
        Assert.Equal(new[] { "kick" }, f.Auth.Roles.Find("helper")!.CommandOnly);
        Assert.Equal(200, (await f.Request("PUT", path, owner, new { commandOnly = Array.Empty<string>() })).Status);
        Assert.Empty(f.Auth.Roles.Find("helper")!.CommandOnly!);
        Assert.Equal(200, (await f.Request("PUT", path, owner, new { commandOnly = (string[]?)null })).Status);
        Assert.Null(f.Auth.Roles.Find("helper")!.CommandOnly);
    }

    [Fact]
    public async Task Enrolled_totp_steps_up_once_but_recovery_codes_do_not()
    {
        using var f = new Fixture();
        var secret = Totp.NewSecret();
        f.Auth.Accounts.Update(f.Account.Id, x => x with { TotpSecret = Base32.Encode(secret), RecoveryCodes = [RecoveryCodes.Hash("ABCDE-FGHJK")] });
        var p = f.Principal();
        Assert.Equal(401, (await f.Request("POST", "/api/auth/reauth", p, new { code = "ABCDE-FGHJK" })).Status);
        var code = Totp.Code(secret, Totp.StepAt(f.Time.GetUtcNow()));
        Assert.Equal(200, (await f.Request("POST", "/api/auth/reauth", p, new { code })).Status);
        Assert.Equal(401, (await f.Request("POST", "/api/auth/reauth", p, new { code })).Status);
        Assert.Single(f.Auth.Accounts.Find(p.Id)!.RecoveryCodes);
    }

    [Fact]
    public async Task Touch_and_privilege_rotation_do_not_preserve_stale_step_up_state()
    {
        using var f = new Fixture();
        var p = f.Principal();
        Assert.Equal(200, (await f.Request("POST", "/api/auth/reauth", p, new { password = "fixture password" })).Status);
        f.Time.Advance(TimeSpan.FromMinutes(1));
        f.Sessions.Touch(p.Session); // a request that began before reauth must not overwrite the proof
        Assert.True(f.Auth.RecentlyAuthenticated(p));
        var updated = f.Auth.Accounts.Update(p.Id, x => x with { PrivilegeStamp = x.PrivilegeStamp + 1 });
        Assert.False(f.Auth.RecentlyAuthenticated(p));
        f.Sessions.Rotate(f.Sessions.FindByHandle(p.Session.Handle)!, updated);
        Assert.False(f.Auth.ResolveHandle(p.Session.Handle)!.Session.HasRecentAuthentication(f.Time.GetUtcNow()));
    }

    [Fact]
    public async Task Revocation_during_queued_password_work_cannot_authorize_user_creation()
    {
        using var f = new Fixture();
        var p = f.Principal();
        Assert.Equal(200, (await f.Request("POST", "/api/auth/reauth", p, new { password = "fixture password" })).Status);
        var slots = (SemaphoreSlim)typeof(PasswordHasher).GetField("_slots", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(f.Auth.Hasher)!;
        Assert.True(slots.Wait(0));
        var request = f.Request("POST", "/api/users", p, new { name = "helper", password = "another fixture password", roles = new[] { "viewer" } });
        Assert.False(request.IsCompleted);
        f.Sessions.Revoke(p.Session.Handle);
        slots.Release();
        Assert.Equal(401, (await request).Status);
        Assert.Null(f.Auth.Accounts.FindByName("helper"));
    }

    [Fact]
    public async Task Credential_reset_during_second_factor_completion_invalidates_the_ticket()
    {
        using var f = new Fixture();
        var secret = Totp.NewSecret();
        f.Auth.Accounts.Update(f.Account.Id, x => x with { TotpSecret = Base32.Encode(secret) });
        var c = new ClientInfo(IPAddress.Loopback, "");
        var ticket = Assert.IsType<SignInResult.TwoFactorNeeded>(await f.Auth.SignInAsync(f.Account.Name, "fixture password", c, null, default));
        var reset = false;
        f.Auth.Accounts.AccountChanged += (_, next) =>
        {
            if (!reset && next is { TotpLastStep: > 0 })
            {
                reset = true;
                f.Auth.Accounts.Update(next.Id, x => x with { CredentialStamp = x.CredentialStamp + 1 });
            }
        };
        var result = f.Auth.CompleteTwoFactor(ticket.Ticket, Totp.Code(secret, Totp.StepAt(f.Time.GetUtcNow())), null, c, null);
        Assert.IsType<SignInResult.Refused>(result);
        Assert.Empty(f.Sessions.ForAccount(f.Account.Id));
    }

    [Fact]
    public void Account_attempt_budget_cannot_be_bypassed_with_other_addresses()
    {
        var s = new SignInLimitSettings { AttemptsPerMinutePerIp = 600 };
        var limiter = new SignInLimiter(() => s);
        for (var i = 1; i <= 10; i++) Assert.Null(limiter.Attempt(IPAddress.Parse($"192.0.2.{i}"), "name:alice"));
        Assert.NotNull(limiter.Attempt(IPAddress.Parse("192.0.2.11"), "name:alice"));
        limiter.Succeed("name:alice");
        Assert.NotNull(limiter.Attempt(IPAddress.Parse("192.0.2.12"), "name:alice"));
    }

    [Fact]
    public void Public_bind_does_not_disable_host_allowlist()
    {
        var policy = ServerPolicy.From(new ServerSettings(), true);
        Assert.False(policy.HostAllowed("unlisted.example"));
    }

    [Fact]
    public void Forwarded_ambiguity_fails_closed()
    {
        var s = new ServerSettings();
        s.ReverseProxy.Enabled = true;
        var h = new HttpHeaders();
        h.Add("X-Forwarded-For", "192.0.2.10");
        h.Add("X-Forwarded-For", "192.0.2.11");
        var req = new HttpRequest { Method = "GET", Target = "/", Path = "/", Headers = h, Host = "localhost" };
        Assert.Throws<HttpError>(() => ServerPolicy.From(s, false).Resolve(req, IPAddress.Loopback, false));
    }

    [Fact]
    public void Null_auth_settings_are_refused_not_thrown()
    {
        Assert.NotEmpty(AuthSettings.Validate(new AuthSettings { SignIn = null! }));
    }

    [Fact]
    public void Entire_head_including_blank_lines_is_bounded()
    {
        var bytes = Encoding.ASCII.GetBytes("\r\n\r\nGET / HTTP/1.1\r\nHost: h\r\n\r\n");
        Assert.Throws<HttpError>(() => HttpParser.TryParseHead(bytes, new HttpLimits(bytes.Length - 1, 10, 100), out _, out _));
    }

    [Fact]
    public async Task A_setup_link_that_expires_while_processing_keeps_its_expired_status()
    {
        var clock = new SetupExpiryClock(DateTimeOffset.UtcNow);
        using var f = new Fixture(createOwner: false, authClock: clock);
        var token = f.Auth.NewSetupToken(TimeSpan.FromMinutes(15));
        clock.AdvanceAfterNextRead = true;
        var client = new ClientInfo(IPAddress.Loopback, "");
        var ct = TestContext.Current.CancellationToken;
        var reply = await f.Auth.SetupOwnerAsync(token, "new-owner", "A new owner password", client, ct);
        Assert.Equal("setup_link_expired", Assert.IsType<SignInResult.Refused>(reply).Code);
        reply = await f.Auth.SetupOwnerAsync(token, "new-owner", "A new owner password", client, ct);
        Assert.Equal("setup_link_expired", Assert.IsType<SignInResult.Refused>(reply).Code);
    }

    private sealed class SetupExpiryClock(DateTimeOffset now) : TimeProvider
    {
        public bool AdvanceAfterNextRead;

        public override DateTimeOffset GetUtcNow()
        {
            var current = now;
            if (AdvanceAfterNextRead)
            {
                AdvanceAfterNextRead = false;
                now += TimeSpan.FromMinutes(15);
            }
            return current;
        }
    }

    private sealed class Fixture : IDisposable
    {
        public readonly TempDir Temp = new();
        public readonly ManualTime Time = new(DateTimeOffset.UtcNow);
        public readonly AuthSettings Settings = new() { SignIn = new() { AttemptsPerMinutePerIp = 600 } };
        public readonly ModuleRegistry Registry = new();
        public readonly SessionStore Sessions;
        public readonly AuthService Auth;
        public readonly Account Account;
        private readonly AccountStore _accounts;
        private readonly PasswordHasher _hasher;
        private readonly AuditLog _audit;
        private readonly RequestPipeline _pipeline;
        public Fixture(bool createOwner = true, TimeProvider? authClock = null)
        {
            var data = new DataStore(Temp.Path);
            var log = new TestLog();
            var accounts = _accounts = new AccountStore(data, Time);
            var roles = new RoleStore(data);
            Sessions = new SessionStore(data, () => Settings, log, Time);
            _hasher = new PasswordHasher(1000, 1, null, null, allowWeak: true);
            _audit = new AuditLog(data, log);
            Auth = new AuthService(accounts, roles, Sessions, _hasher, new SignInLimiter(() => Settings.SignIn, Time), () => Settings, _audit, Registry, log, time: authClock ?? Time);
            Account = accounts.Add(new Account { Name = "owner1", PasswordHash = _hasher.HashAsync("fixture password", default).GetAwaiter().GetResult(), Roles = [createOwner ? "owner" : "viewer"] });
            AuthRoutes.Map(Registry.Register(new ModuleSpec { Id = "auth", Title = "Auth" }, "test"), Auth);
            UserRoutes.Map(Registry.Register(new ModuleSpec { Id = "users", Title = "Users", Permissions = [new PermissionSpec("users.view", "View"), new PermissionSpec("users.manage", "Manage") { Sensitive = true }, new PermissionSpec("users.roles", "Roles") { Sensitive = true }] }, "test"), Auth);
            foreach (var m in KapPolicy.Modules)
                Registry.Register(new ModuleSpec { Id = m.Id, Title = m.Title, Permissions = KapPolicy.PermissionsOf(m.Id) }, "test");
            _pipeline = new RequestPipeline(Registry, [], new PermissionGate(_audit, Auth), _ => ValueTask.FromResult(HttpResponse.NotFound()), log);
        }
        public WebPrincipal Principal() => Auth.Resolve(Sessions.Create(Account, "password", false, "127.0.0.1", "").Record)!;
        /// <summary>A signed-in account with one built-in role (no password hash needed: it never signs in by password).</summary>
        public WebPrincipal PrincipalAs(string role) =>
            Auth.Resolve(Sessions.Create(_accounts.Add(new Account { Name = role + "1", Roles = [role] }), "password", false, "127.0.0.1", "").Record)!;
        public async Task<HttpResponse> Request(string method, string path, WebPrincipal user, object body)
        {
            var headers = new HttpHeaders();
            headers.Set("Content-Type", "application/json");
            var ctx = new RequestContext
            {
                Request = new HttpRequest { Method = method, Target = path, Path = path, Headers = headers, Body = System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(body) },
                Connection = new ConnectionInfo { Id = 1, PeerAddress = IPAddress.Loopback, LocalEndPoint = new IPEndPoint(IPAddress.Loopback, 443) }, Services = new WebAdminServices(),
                ClientAddress = IPAddress.Loopback, Scheme = "https", Host = "localhost", User = user,
            };
            Assert.True(PathSegments.TryParse(path, out var segments));
            _pipeline.Match(ctx, segments);
            return await _pipeline.RunAsync(ctx);
        }
        public void Dispose() { Sessions.Dispose(); _hasher.Dispose(); _audit.DisposeAsync().AsTask().GetAwaiter().GetResult(); Temp.Dispose(); }
    }
}
