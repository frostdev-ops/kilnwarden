// SPDX-License-Identifier: MIT
using System.Globalization;
using System.Text.Json.Nodes;
using Kilnwarden.Kap;

namespace Kilnwarden.Offline.Kap;

/// <summary>BINDING (step-1 requirements, 30.9 review-2): command_run, command_complete and commands_describe always carry
/// source "web:&lt;user&gt;" and the level from the user's role; no code path may omit them.</summary>
public class KapOpsTests
{
    public static TheoryData<string> CommandOps => new(KapOps.CommandOps);

    [Theory]
    [MemberData(nameof(CommandOps))]
    public void Command_ops_always_get_the_users_source_and_level(string op)
    {
        foreach (var level in new[] { CommandLevel.Everyone, CommandLevel.Admin, CommandLevel.Console })
        {
            var a = KapOps.Stamp(KapCaller.ForUser("alice", level), op, new JsonObject { ["line"] = "/kick bob" });
            Assert.Equal("web:alice", a["source"]!.GetValue<string>());
            Assert.Equal(CommandLevels.Wire(level), a["level"]!.GetValue<string>());
        }
        // no args at all
        var b = KapOps.Stamp(KapCaller.ForUser("bob", CommandLevel.Everyone), op, null);
        Assert.Equal("web:bob", b["source"]!.GetValue<string>());
        Assert.Equal("everyone", b["level"]!.GetValue<string>());
    }

    [Theory]
    [MemberData(nameof(CommandOps))]
    public void A_caller_cannot_choose_its_own_source_or_level(string op)
    {
        var a = KapOps.Stamp(KapCaller.ForUser("mod", CommandLevel.Everyone), op,
            new JsonObject { ["line"] = "x", ["source"] = "dashboard", ["level"] = "console", ["Level"] = "console" });
        Assert.Equal("web:mod", a["source"]!.GetValue<string>());
        Assert.Equal("everyone", a["level"]!.GetValue<string>());
    }

    [Theory]
    [MemberData(nameof(CommandOps))]
    public void Command_ops_are_refused_without_a_user_or_a_level(string op)
    {
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.Panel, op, null));
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.ForUser("viewer", CommandLevel.None), op, null));
    }

    [Theory]
    [InlineData("command")]
    [InlineData("login_mint")]
    [InlineData("admin_token_rotate")]
    public void Some_ops_are_never_sent(string op)
    {
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.Panel, op, null));
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.ForUser("owner", CommandLevel.Console), op, null));
    }

    [Fact]
    public void Login_redeem_is_the_panels_own()
    {
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.ForUser("owner", CommandLevel.Console), "login_redeem", null));
        Assert.NotNull(KapOps.Stamp(KapCaller.Panel, "login_redeem", new JsonObject { ["secret"] = "x" }));
    }

    [Fact]
    public void By_ops_record_the_user()
    {
        foreach (var op in KapOps.ByOps)
        {
            Assert.Equal("web:ann", KapOps.Stamp(KapCaller.ForUser("ann", CommandLevel.None), op, new JsonObject { ["by"] = "someone else" })["by"]!.GetValue<string>());
            Assert.Equal(Product.ModId, KapOps.Stamp(KapCaller.Panel, op, null)["by"]!.GetValue<string>());
        }
    }

    [Fact]
    public void Identity_named_arguments_of_other_ops_are_data_and_pass_through()
    {
        // admin-protocol.md §8: give_item, creative_give and build_shape take an item or flatten `level`, and update_stage's
        // required `source` is its incoming folder. Only the command ops (source, level) and the by-ops (by) carry identity.
        var user = KapCaller.ForUser("ann", CommandLevel.Everyone);
        Assert.Equal("25", KapOps.Stamp(user, "give_item", new JsonObject { ["entity"] = 1, ["item"] = "sword", ["level"] = 25 })["level"]!.ToJsonString());
        Assert.Equal("25", KapOps.Stamp(user, "creative_give", new JsonObject { ["entity"] = 1, ["item"] = "sword", ["level"] = 25 })["level"]!.ToJsonString());
        Assert.Equal("12.5", KapOps.Stamp(user, "build_shape", new JsonObject { ["edit"] = "flatten", ["level"] = 12.5 })["level"]!.ToJsonString());
        var stage = KapOps.Stamp(user, "update_stage", new JsonObject { ["kind"] = "mod", ["source"] = "my-mod-1.2", ["by"] = "someone else" });
        Assert.Equal("my-mod-1.2", stage["source"]!.GetValue<string>());
        Assert.Equal("web:ann", stage["by"]!.GetValue<string>());
    }

    [Fact]
    public void Stamping_copies_the_args()
    {
        var args = new JsonObject { ["line"] = "x" };
        var a = KapOps.Stamp(KapCaller.ForUser("ann", CommandLevel.Admin), "command_run", args);
        Assert.False(args.ContainsKey("source"));
        Assert.NotSame(args, a);
    }

    [Theory]
    [InlineData("web:alice")]
    [InlineData("al ice")]
    [InlineData("alice\nINFO forged")]
    [InlineData("")]
    public void Source_names_are_safe(string name)
    {
        Assert.Throws<ArgumentException>(() => KapCaller.ForUser(name, CommandLevel.Everyone));
    }

    [Fact]
    public void Op_names_are_checked()
    {
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.Panel, "Bad Op", null));
        Assert.Throws<KapRefusedException>(() => KapOps.Stamp(KapCaller.Panel, "", null));
    }

    /// <summary>Every op of the Kiln.Admin this build targets (kiln-admin-ops.txt) has a rule: an unlisted op is refused
    /// for everyone, owners too, so a missing row silently hides a feature.</summary>
    [Fact]
    public void Policy_names_every_op_of_the_targeted_Kiln_Admin()
    {
        var file = Path.Combine(AppContext.BaseDirectory, "kiln-admin-ops.txt");
        var ops = File.ReadAllLines(file).Select(l => l.Trim()).Where(l => l.Length > 0 && !l.StartsWith('#')).ToList();
        Assert.True(ops.Count > 150, "the op list is there");
        Assert.DoesNotContain(ops, op => KapPolicy.Rule(op) is null);
    }

    /// <summary>(0.1.8, Kiln 0.2.0-dev.31.32, AlphaNovaLight) The map's Flame Altar layer reads altars_list, in the World
    /// module. Where players' bases stand is sensitive on PvP-style servers, so it is a moderator read, as build_bases (the
    /// same zones) has always been; viewers keep the map's players and zones. Teleports and new zones from the map keep
    /// their own rows (moderators teleport, admins add zones).</summary>
    [Fact]
    public void Altars_are_a_moderator_read_like_build_bases_and_the_map_actions_keep_their_rights()
    {
        var r = KapPolicy.Rule("altars_list")!;
        Assert.Equal("world", r.Module);
        Assert.Equal("world.altars_list", r.Permission);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Moderator, r.DefaultRole);
        Assert.Equal(KapPolicy.Rule("build_bases")!.DefaultRole, r.DefaultRole);
        Assert.False(r.Write);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Moderator, KapPolicy.Rule("teleport")!.DefaultRole);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Admin, KapPolicy.Rule("zones_add")!.DefaultRole);
    }

    [Fact]
    public void Replication_diagnostics_are_admin_and_capture_is_a_write()
    {
        foreach (var op in new[] { "repl_stats", "repl_watch", "repl_component" })
        {
            var r = KapPolicy.Rule(op)!;
            Assert.Equal(Kilnwarden.Modules.BuiltinRole.Admin, r.DefaultRole);
            Assert.False(r.Write);
        }
        var capture = KapPolicy.Rule("repl_capture")!;
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Admin, capture.DefaultRole);
        Assert.True(capture.Write);
    }

    /// <summary>(0.2.0, Kiln 0.2.0-dev.31.33) The deck-out's first ops: server_stats (the overview's cards, its own "stats"
    /// module) and combat_tally with its live topic; both are moderator reads, and a reset of the tally is the one call
    /// whose arguments make it a stricter rule (admin, audited) with a permission of its own.</summary>
    [Fact]
    public void Server_stats_and_the_combat_tally_have_their_rows()
    {
        var stats = KapPolicy.Rule("server_stats")!;
        Assert.Equal("stats", stats.Module);
        Assert.Equal("stats.server_stats", stats.Permission);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Moderator, stats.DefaultRole);
        Assert.False(stats.Write);
        Assert.Contains(KapPolicy.Modules, m => m.Id == "stats" && m.Pages.Count == 0);

        var read = KapPolicy.Rule("combat_tally", new JsonObject())!;
        Assert.Equal("combat", read.Module);
        Assert.Equal("combat.combat_tally", read.Permission);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Moderator, read.DefaultRole);
        Assert.False(read.Write);
        Assert.Same(read, KapPolicy.Rule("combat_tally"));
        Assert.Same(read, KapPolicy.Rule("combat_tally", new JsonObject { ["reset"] = false }));

        var reset = KapPolicy.Rule("combat_tally", new JsonObject { ["reset"] = true })!;
        Assert.Equal("combat.combat_tally_reset", reset.Permission);
        Assert.Equal(Kilnwarden.Modules.BuiltinRole.Admin, reset.DefaultRole);
        Assert.True(reset.Write);
        Assert.Equal("combat.combat_tally", KapPolicy.TopicPermission["tally"]);
        Assert.Contains(KapPolicy.PermissionsOf("combat"), p => p.Name == "combat.combat_tally_reset" && p.DefaultRole == Kilnwarden.Modules.BuiltinRole.Admin);
        Assert.Contains(KapPolicy.PermissionsOf("combat"), p => p.Name == "combat.combat_tally");
        Assert.Contains(KapPolicy.PermissionsOf("stats"), p => p.Name == "stats.server_stats");
        Assert.Contains("combat_tally", KapOps.ByOps);
        // an unknown op stays unknown, with or without arguments
        Assert.Null(KapPolicy.Rule("brand_new_op", new JsonObject { ["reset"] = true }));
        Assert.Null(KapPolicy.Rule("command", new JsonObject()));
    }

    /// <summary>(0.2.0, Kiln 0.2.0-dev.31.33) The admin deck-out's ops of lanes B3 (places, spawners, groups, raids), B4 (teams,
    /// PvP, bases, protected objects, chest labels) and B5 (powers, item edits, progression rules), mapped as the lanes'
    /// reviews asked: views are moderators', changes admins', and the ones that turn PvP on or off or raise or lower
    /// protection, or change item edits or progression rules, are sensitive (asked again). Every row is the op's own:
    /// nothing is reachable through another.</summary>
    [Theory]
    // views: Moderator
    [InlineData("places_list", "spawners", "Moderator", false, false)]
    [InlineData("spawners_list", "spawners", "Moderator", false, false)]
    [InlineData("groups_list", "spawners", "Moderator", false, false)]
    [InlineData("raids_list", "spawners", "Moderator", false, false)]
    [InlineData("teams_list", "teams", "Moderator", false, false)]
    [InlineData("pvp_get", "teams", "Moderator", false, false)]
    [InlineData("bases_list", "bases", "Moderator", false, false)]
    [InlineData("objects_list", "bases", "Moderator", false, false)]
    [InlineData("powers_get", "powers", "Moderator", false, false)]
    [InlineData("item_edit_fields", "items", "Moderator", false, false)]
    [InlineData("item_edits_list", "items", "Moderator", false, false)]
    [InlineData("progression_rules_get", "progression", "Moderator", false, false)]
    // writes: Admin
    [InlineData("places_set", "spawners", "Admin", true, false)]
    [InlineData("places_remove", "spawners", "Admin", true, false)]
    [InlineData("spawners_set", "spawners", "Admin", true, false)]
    [InlineData("spawners_remove", "spawners", "Admin", true, false)]
    [InlineData("spawners_reset", "spawners", "Admin", true, false)]
    [InlineData("groups_set", "spawners", "Admin", true, false)]
    [InlineData("groups_remove", "spawners", "Admin", true, false)]
    [InlineData("raids_set", "spawners", "Admin", true, false)]
    [InlineData("raids_remove", "spawners", "Admin", true, false)]
    [InlineData("raid_launch", "spawners", "Admin", true, false)]
    [InlineData("raid_stop", "spawners", "Admin", true, false)]
    [InlineData("teams_set", "teams", "Admin", true, false)]
    [InlineData("teams_remove", "teams", "Admin", true, false)]
    [InlineData("teams_member", "teams", "Admin", true, false)]
    [InlineData("chest_label", "bases", "Admin", true, false)]
    [InlineData("powers_set", "powers", "Admin", true, false)]
    [InlineData("item_edits_remove", "items", "Admin", true, false)]
    [InlineData("creature_spawn", "creatures", "Admin", true, false)]
    // writes: Admin, sensitive
    [InlineData("pvp_set", "teams", "Admin", true, true)]
    [InlineData("bases_set", "bases", "Admin", true, true)]
    [InlineData("objects_protect", "bases", "Admin", true, true)]
    [InlineData("objects_remove", "bases", "Admin", true, true)]
    [InlineData("item_edits_set", "items", "Admin", true, true)]
    [InlineData("progression_rules_set", "progression", "Admin", true, true)]
    public void The_deck_outs_ops_have_the_rows_the_lane_reviews_asked_for(string op, string module, string role, bool write, bool sensitive)
    {
        var r = KapPolicy.Rule(op)!;
        Assert.Equal(module, r.Module);
        Assert.Equal($"{module}.{op}", r.Permission);
        Assert.Equal(Enum.Parse<Kilnwarden.Modules.BuiltinRole>(role), r.DefaultRole);
        Assert.Equal(write, r.Write);
        Assert.Equal(sensitive, r.Sensitive);
    }

    [Fact]
    public void The_spawner_and_raid_topics_follow_their_lists_and_unknown_topics_stay_closed()
    {
        Assert.Equal("spawners.spawners_list", KapPolicy.TopicPermission["spawners"]);
        Assert.Equal("spawners.raids_list", KapPolicy.TopicPermission["raids"]);
        Assert.Equal("combat.combat_tally", KapPolicy.TopicPermission["tally"]);
        Assert.False(KapPolicy.TopicPermission.ContainsKey("bases"));
        Assert.False(KapPolicy.TopicPermission.ContainsKey("future_topic"));
        // each topic's permission is one a module declares
        var declared = KapPolicy.Modules.SelectMany(m => KapPolicy.PermissionsOf(m.Id)).Select(p => p.Name).ToHashSet();
        foreach (var perm in KapPolicy.TopicPermission.Values) Assert.Contains(perm, declared);
    }

    [Fact]
    public void The_deck_outs_pages_are_in_their_modules_with_the_permission_of_their_list()
    {
        var pages = KapPolicy.Modules.SelectMany(m => m.Pages.Select(p => (Module: m.Id, p.Id, p.Permission, p.Order))).ToDictionary(p => p.Id);
        Assert.Equal(("spawners", "spawners.spawners_list"), (pages["spawners"].Module, pages["spawners"].Permission));
        Assert.Equal(("spawners", "spawners.raids_list"), (pages["raids"].Module, pages["raids"].Permission));
        Assert.Equal(("teams", "teams.teams_list"), (pages["teams"].Module, pages["teams"].Permission));
        Assert.Equal(("bases", "bases.bases_list"), (pages["bases"].Module, pages["bases"].Permission));
        // every page's permission is a declared one, and no two pages share an order
        var declared = KapPolicy.Modules.SelectMany(m => KapPolicy.PermissionsOf(m.Id)).Select(p => p.Name).ToHashSet();
        Assert.All(pages.Values, p => Assert.Contains(p.Permission, declared));
        Assert.Equal(pages.Count, pages.Values.Select(p => p.Order).Distinct().Count());
    }

    [Fact]
    public void Ops_the_deck_out_did_not_name_still_fail_closed()
    {
        foreach (var op in new[] { "teams_wipe", "bases_delete", "powers_all", "spawners_import", "raid_start" }) Assert.Null(KapPolicy.Rule(op));
        Assert.Null(KapPolicy.Rule("teams_member_", new JsonObject { ["action"] = "add" }));
    }

    [Fact]
    public void Policy_never_lists_a_blocked_or_unknown_op()
    {
        foreach (var op in KapOps.Never.Concat(KapOps.PanelOnly)) Assert.Null(KapPolicy.Rule(op));
        Assert.Null(KapPolicy.Rule("brand_new_op"));
        // code-loading and update ops are the owner's by default
        foreach (var op in new[] { "mod_load", "mod_reload", "update_stage", "config_set", "permissions_player_node", "backup_restore" })
            Assert.Equal(Kilnwarden.Modules.BuiltinRole.Owner, KapPolicy.Rule(op)!.DefaultRole);
    }

    // (0.2.8) The client's wait for one answer. Kiln 0.2.0-dev.32.18's Kiln.Admin budgets world_ground at 30 s + its
    // timeoutMs and bases_place_altar at 30 s + 3 x its timeoutMs (TcpAdmin.BudgetMs); the client adds 5 s for the trip.
    [Theory]
    [InlineData("bases_place_altar", 8000, 59_000)]   // the web panel's steps (AltarService.StepMs)
    [InlineData("bases_place_altar", 2500, 42_500)]   // the game map entry's steps
    [InlineData("bases_place_altar", 30_000, 125_000)]
    [InlineData("bases_place_altar", 0.5, 35_003)]    // whole milliseconds, rounded up, as Kiln counts them
    [InlineData("world_ground", 8000, 43_000)]
    [InlineData("world_ground", 4500, 39_500)]        // the game map entry's ground search
    [InlineData("world_ground", 1, 35_001)]
    public void The_altar_and_ground_waits_follow_the_requests_own_timeoutMs(string op, double timeoutMs, long expectedMs)
    {
        var forms = new List<JsonObject>
        {
            new() { ["timeoutMs"] = timeoutMs },
            // as a browser's frame arrives through the gateway
            (JsonObject)JsonNode.Parse($"{{\"timeoutMs\":{timeoutMs.ToString(CultureInfo.InvariantCulture)},\"x\":1}}")!,
        };
        if (timeoutMs == Math.Floor(timeoutMs))
        {
            // as the panel's own routes build it
            forms.Add(new JsonObject { ["timeoutMs"] = (int)timeoutMs, ["x"] = 1.5 });
            forms.Add(new JsonObject { ["timeoutMs"] = (long)timeoutMs });
        }
        foreach (var args in forms) Assert.Equal(expectedMs, KapOps.RequestTimeoutMs(op, args));
    }

    [Fact]
    public void A_valid_long_wait_is_not_shortened_to_one_timer()
    {
        Assert.Equal(1_000_000_035_000L, KapOps.RequestTimeoutMs("world_ground", new JsonObject { ["timeoutMs"] = 1e12 }));
        Assert.Equal(3_000_000_035_000L, KapOps.RequestTimeoutMs("bases_place_altar", new JsonObject { ["timeoutMs"] = 1e12 }));
    }

    [Fact]
    public void A_wait_Kiln_does_not_take_adds_nothing_and_none_is_ever_below_35_seconds()
    {
        // none named: bases_place_altar's three waits of 10 s each; world_ground's 10 s default fits in its 30 s
        Assert.Equal(65_000L, KapOps.RequestTimeoutMs("bases_place_altar", null));
        Assert.Equal(65_000L, KapOps.RequestTimeoutMs("bases_place_altar", new JsonObject { ["dryRun"] = true }));
        Assert.Equal(65_000L, KapOps.RequestTimeoutMs("bases_place_altar", new JsonObject { ["timeoutMs"] = null }));
        Assert.Equal(35_000L, KapOps.RequestTimeoutMs("world_ground", null));
        Assert.Equal(35_000L, KapOps.RequestTimeoutMs("world_ground", new JsonObject { ["timeoutMs"] = null }));
        // not a number above 0 (Kiln refuses it at once): nothing on top
        JsonNode?[] refused = [0, -2500, 0.0, "8000", true, new JsonArray(8000), new JsonObject { ["ms"] = 8000 }, double.NaN, double.PositiveInfinity, double.NegativeInfinity, 1e300, Math.BitIncrement(TimeSpan.MaxValue.TotalMilliseconds)];
        foreach (var op in new[] { "bases_place_altar", "world_ground" })
            foreach (var bad in refused)
                Assert.Equal(35_000L, KapOps.RequestTimeoutMs(op, new JsonObject { ["timeoutMs"] = bad?.DeepClone() }));
        Assert.Equal(35_000L, KapOps.RequestTimeoutMs("world_ground", (JsonObject)JsonNode.Parse("{\"timeoutMs\":1e400}")!));
        // Any step wait a TimeSpan holds is Kiln's to take; even three of them fit in a long, without a timer cap.
        foreach (var op in new[] { "bases_place_altar", "world_ground" })
        {
            var steps = op == "bases_place_altar" ? 3L : 1L;
            Assert.Equal(35_000 + steps * 1_000_000_000_000L, KapOps.RequestTimeoutMs(op, new JsonObject { ["timeoutMs"] = 1e12 }));
            Assert.Equal(35_000 + steps * (long)Math.Ceiling(TimeSpan.MaxValue.TotalMilliseconds),
                KapOps.RequestTimeoutMs(op, new JsonObject { ["timeoutMs"] = TimeSpan.MaxValue.TotalMilliseconds }));
        }
        // other ops keep their own budget whatever they are sent
        Assert.Equal(35_000L, KapOps.RequestTimeoutMs("players", new JsonObject { ["timeoutMs"] = 600_000 }));
        Assert.Equal(35_000L, KapOps.RequestTimeoutMs("bases_remove_altar", new JsonObject { ["timeoutMs"] = 600_000 }));
        Assert.Equal(185_000L, KapOps.RequestTimeoutMs("mod_test", new JsonObject { ["timeoutMs"] = 600_000 }));
        Assert.Equal(50_000L, KapOps.RequestTimeoutMs("mod_load", null));
        // never below the wait before 0.2.8 (the op's budget + 5 s), which is all a 32.17 Kiln.Admin needs
        foreach (var ms in new[] { 1, 250, 2500, 4500, 8000, 10_000, 60_000 })
        {
            Assert.True(KapOps.RequestTimeoutMs("bases_place_altar", new JsonObject { ["timeoutMs"] = ms }) >= 35_000L + 3L * ms);
            Assert.True(KapOps.RequestTimeoutMs("world_ground", new JsonObject { ["timeoutMs"] = ms }) >= 35_000L + ms);
        }
    }
}
