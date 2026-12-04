// SPDX-License-Identifier: MIT
// (0.2.6, AlphaNovaLight; 0.2.7 on Kiln 0.2.0-dev.32.17's own altar ops) The creature tiers (named level, health and damage
// presets for spawns, spawners and raids) and "Place a Flame Altar here" from the panel's map: the routes, their
// permissions, the checks before an altar is placed, the owner it gets, joining a base, Undo, the durable notice and the audit.
using System.Net;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Offline.Support;
using Kilnwarden.Ops;
using Kilnwarden.Storage;

namespace Kilnwarden.Offline.Ops;

public sealed class AltarTierTests
{
    private static Task<OpsHarness> StartAsync(AltarWorld w, string[]? ops = null) => OpsHarness.StartAsync(k =>
    {
        k.Ops = ops ?? AltarWorld.Ops;
        k.Answer = w.Answer;
    });

    private static IEnumerable<JsonNode> Real(OpsHarness h) =>
        h.Kap.Requests("bases_place_altar").Select(r => r["args"]!).Where(a => a["dryRun"]?.GetValue<bool>() != true);

    private static IEnumerable<string> Problems(JsonNode spot) => spot["problems"]!.AsArray().Select(p => p!.GetValue<string>());

    [Fact]
    public async Task The_tiers_start_with_defaults_and_an_admin_changes_and_resets_them()
    {
        await using var h = await StartAsync(new AltarWorld());
        using var mod = await h.UserAsync("bob", BuiltinRoles.Moderator);
        var got = await OpsHarness.Client.JsonAsync(await mod.GetAsync("/api/spawners/tiers"));
        // the three requested steps, as Tough, Elite and Champion
        Assert.Equal(["Tough", "Elite", "Champion"], got!["tiers"]!.AsArray().Select(t => t!["name"]!.GetValue<string>()));
        Assert.False(got["custom"]!.GetValue<bool>());
        Assert.Equal([3.0, 10.0, 40.0], got["tiers"]!.AsArray().Select(t => t!["health"]!.GetValue<double>()));
        Assert.Equal([1.5, 2.5, 5.0], got["tiers"]!.AsArray().Select(t => t!["damage"]!.GetValue<double>()));
        Assert.False(got["canEdit"]!.GetValue<bool>());
        // no upper ends: above 0 for the factors, from 1 for the level
        Assert.Equal(0, got["limits"]!["health"]!["above"]!.GetValue<double>());
        Assert.Null(got["limits"]!["health"]!["max"]);
        Assert.Equal(1, got["limits"]!["level"]!["min"]!.GetValue<int>());
        Assert.Null(got["limits"]!["level"]!["max"]);
        var tiers = new[] { new { name = "Brute", health = 60.0, damage = 0.01, level = (int?)250 }, new { name = "Pack leader", health = 3.0, damage = 1.5, level = (int?)null } };
        Assert.Equal(HttpStatusCode.Forbidden, (await mod.PutAsync("/api/spawners/tiers", new { tiers })).StatusCode);

        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        var put = await admin.PutAsync("/api/spawners/tiers", new { tiers });
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        var saved = await OpsHarness.Client.JsonAsync(put);
        Assert.True(saved!["custom"]!.GetValue<bool>());
        Assert.Equal("brute", saved["tiers"]![0]!["id"]!.GetValue<string>());
        Assert.Equal(250, saved["tiers"]![0]!["level"]!.GetValue<int>());
        Assert.Equal(60, saved["tiers"]![0]!["health"]!.GetValue<double>());
        Assert.Equal(0.01, saved["tiers"]![0]!["damage"]!.GetValue<double>());
        Assert.Null(saved["tiers"]![1]!["level"]);
        Assert.True(File.Exists(Path.Combine(h.DataDir, "creatures", "tiers.json")));
        // only what means nothing is refused: a factor of 0 or below, a level below 1, two of one name, none at all
        foreach (var bad in new object[]
                 {
                     new { tiers = new[] { new { name = "Ghost", health = 0.0, damage = 1.0 } } },
                     new { tiers = new[] { new { name = "Soft", health = 1.0, damage = -1.0 } } },
                     new { tiers = new[] { new { name = "Zero", health = 1.0, damage = 1.0, level = 0 } } },
                     new { tiers = new[] { new { name = "A", health = 1.0, damage = 1.0 }, new { name = "a", health = 2.0, damage = 1.0 } } },
                     new { tiers = Array.Empty<object>() },
                     new { tiers = new[] { new { name = "Line\nbreak", health = 1.0, damage = 1.0 } } },
                 })
            Assert.Equal((HttpStatusCode)422, (await admin.PutAsync("/api/spawners/tiers", bad)).StatusCode);
        var text = await admin.PutAsync("/api/spawners/tiers", new { tiers = new[] { new { name = "Old one", health = "lots", damage = 1.0 } } });
        Assert.Contains("a number above 0", (await OpsHarness.Client.JsonAsync(text))!["error"]!["message"]!.GetValue<string>());
        // the moderator sees the admin's tiers
        got = await OpsHarness.Client.JsonAsync(await mod.GetAsync("/api/spawners/tiers"));
        Assert.Equal("Pack leader", got!["tiers"]![1]!["name"]!.GetValue<string>());
        var reset = await OpsHarness.Client.JsonAsync(await admin.DeleteAsync("/api/spawners/tiers"));
        Assert.False(reset!["custom"]!.GetValue<bool>());
        Assert.Equal(3, reset["tiers"]!.AsArray().Count);
        Assert.False(File.Exists(Path.Combine(h.DataDir, "creatures", "tiers.json")));
        await Eventually.True(() => h.Audit.Read(50).Count(e => e.GetProperty("op").GetString() == "spawners.tiers") == 2, 3000, "two audit entries");
    }

    [Fact]
    public async Task An_admin_places_an_altar_on_the_ground_for_a_player_and_can_take_it_back()
    {
        var w = new AltarWorld();
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        var spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=3000&z=2000"));
        Assert.Equal(848.5, spot!["ground"]!.GetValue<double>());
        Assert.Equal(1, spot["count"]!.GetValue<int>());
        Assert.Equal(2, spot["limit"]!.GetValue<int>());
        Assert.Equal(16, spot["gameMax"]!.GetValue<int>());
        Assert.Empty(Problems(spot));
        Assert.Contains("how steep the ground is", spot["uncheckedNote"]!.GetValue<string>());
        // the spot is the game's own check without placing: past the limit, so the other checks still answer
        var look = Assert.Single(h.Kap.Requests("bases_place_altar"))["args"]!;
        Assert.True(look["dryRun"]!.GetValue<bool>());
        Assert.True(look["pastLimit"]!.GetValue<bool>());
        Assert.Equal(848.5, look["y"]!.GetValue<double>());
        Assert.Equal(3000, Assert.Single(h.Kap.Requests("world_ground"))["args"]!["x"]!.GetValue<double>());
        // a placement is asked again first
        var body = new { x = 3000, z = 2000, owner = new { player = "76561198000000001" } };
        var asked = await admin.PostAsync("/api/bases/altars", body);
        Assert.Equal(HttpStatusCode.Forbidden, asked.StatusCode);
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(asked));
        Assert.Empty(Real(h));
        await admin.ReauthAsync();
        var r = await admin.PostAsync("/api/bases/altars", body);
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var placed = await OpsHarness.Client.JsonAsync(r);
        Assert.Equal(6814, placed!["entity"]!.GetValue<long>());
        Assert.Equal("22222222-2222-2222-2222-000000006814", placed["id"]!.GetValue<string>());
        Assert.True(placed["ownerSet"]!.GetValue<bool>());
        Assert.Equal("ground", placed["heightFrom"]!.GetValue<string>());
        Assert.Equal(15, placed["undoMinutes"]!.GetValue<int>());
        // one call places the altar and founds its base with the owner (Kiln writes it in the step the base shows)
        var place = Assert.Single(Real(h));
        Assert.Equal(848.5, place["y"]!.GetValue<double>());
        Assert.False(place["pastLimit"]!.GetValue<bool>());
        Assert.Equal("76561198000000001", Assert.Single(place["owner"]!["players"]!.AsArray())!.GetValue<string>());
        Assert.Equal("76561198000000001", place["owner"]!["founder"]!.GetValue<string>());
        Assert.Empty(h.Kap.Requests("bases_set"));
        Assert.Empty(h.Kap.Requests("build_prop_place"));
        await Eventually.True(() => h.Audit.Read(50).Any(e => e.GetProperty("op").GetString() == "bases.place_altar" && e.GetProperty("ok").GetBoolean()), 3000, "the audit entry");

        // the world's Flame level allows 2: a third only when the admin says to go past it
        var limited = await admin.PostAsync("/api/bases/altars", new { x = 5000, z = 5000 });
        Assert.Equal(HttpStatusCode.Conflict, limited.StatusCode);
        Assert.Equal("altar_limit", await OpsHarness.Client.CodeAsync(limited));
        Assert.Contains("Flame level allows 2", await limited.Content.ReadAsStringAsync());
        var past = await admin.PostAsync("/api/bases/altars", new { x = 5000, z = 5000, y = 120.5, pastLimit = true, owner = new { team = "emberguard" } });
        Assert.Equal(HttpStatusCode.Created, past.StatusCode);
        var third = await OpsHarness.Client.JsonAsync(past);
        Assert.Equal("given", third!["heightFrom"]!.GetValue<string>());
        Assert.Equal(120.5, Real(h).Last()["y"]!.GetValue<double>());
        Assert.True(Real(h).Last()["pastLimit"]!.GetValue<bool>());
        Assert.Equal("emberguard", Real(h).Last()["owner"]!["team"]!.GetValue<string>());

        // Undo: the altar and its owner record go together, by the altar's id
        var undo = await admin.DeleteAsync($"/api/bases/altars/{third["entity"]!.GetValue<long>()}");
        Assert.Equal(HttpStatusCode.OK, undo.StatusCode);
        Assert.True((await OpsHarness.Client.JsonAsync(undo))!["removed"]!.GetValue<bool>());
        Assert.Equal(third["id"]!.GetValue<string>(), Assert.Single(h.Kap.Requests("bases_remove_altar"))["args"]!["altar"]!.GetValue<string>());
        lock (w.Gate)
        {
            Assert.Equal(2, w.Altars.Count);
            Assert.False(w.Owners.ContainsKey(third["id"]!.GetValue<string>()));
        }
        // an altar the panel did not place is never taken back here
        Assert.Equal(HttpStatusCode.NotFound, (await admin.DeleteAsync("/api/bases/altars/5101")).StatusCode);
        Assert.Single(h.Kap.Requests("bases_remove_altar"));
        await Eventually.True(() => h.Audit.Read(80).Any(e => e.GetProperty("op").GetString() == "bases.remove_altar" && e.GetProperty("ok").GetBoolean()), 3000, "the Undo in the audit");
    }

    [Fact]
    public async Task An_altar_that_would_join_a_base_needs_the_admins_word_and_moderators_never_place()
    {
        var w = new AltarWorld { Limit = 40 };
        await using var h = await StartAsync(w);
        using var mod = await h.UserAsync("bob", BuiltinRoles.Moderator);
        Assert.Equal(HttpStatusCode.Forbidden, (await mod.GetAsync("/api/bases/altars/spot?x=3000&z=2000")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mod.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 })).StatusCode);

        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        // inside a base, or so close that the new base's build area reaches it: the game makes them one base
        foreach (var (x, z) in new[] { (1010, 990), (1030, 1000), (1040, 1000) })
        {
            var spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync($"/api/bases/altars/spot?x={x}&z={z}"));
            var touch = Assert.Single(spot!["touches"]!.AsArray())!;
            Assert.Equal("Brannoc's hall", touch["name"]!.GetValue<string>());
            Assert.True(touch["owned"]!.GetValue<bool>());
            Assert.Contains("joins", Problems(spot));
        }
        var joins = await admin.PostAsync("/api/bases/altars", new { x = 1030, z = 1000 });
        Assert.Equal("joins_base", await OpsHarness.Client.CodeAsync(joins));
        Assert.Contains("Brannoc's hall", (await OpsHarness.Client.JsonAsync(joins))!["error"]!["message"]!.GetValue<string>());
        // joining keeps that base's owners: no owner of its own
        Assert.Equal((HttpStatusCode)422, (await admin.PostAsync("/api/bases/altars", new { x = 1030, z = 1000, join = true, owner = new { team = "emberguard" } })).StatusCode);
        Assert.Empty(Real(h));
        var joined = await admin.PostAsync("/api/bases/altars", new { x = 1030, z = 1000, join = true });
        Assert.Equal(HttpStatusCode.Created, joined.StatusCode);
        Assert.Equal("Brannoc's hall", (await OpsHarness.Client.JsonAsync(joined))!["joined"]!.GetValue<string>());
        Assert.Null(Assert.Single(Real(h))["owner"]);
        // two bases at once: never, even when the admin says to join
        lock (w.Gate) w.Altars.Add(AltarWorld.Altar(5200, "33333333-3333-3333-3333-333333333333", 1060, 1060));
        var both = await admin.PostAsync("/api/bases/altars", new { x = 1040, z = 1040, join = true });
        Assert.Equal("joins_many", await OpsHarness.Client.CodeAsync(both));
        // close to it, the two areas apart: the spot says how close, nothing more
        var apart = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=1000&z=1050"));
        Assert.Empty(apart!["touches"]!.AsArray());
        Assert.Empty(Problems(apart));
        Assert.Equal(30, apart["near"]![0]!["metres"]!.GetValue<double>());
        // nonsense is refused before anything is asked of the game
        var placedSoFar = Real(h).Count();
        foreach (var bad in new object[] { new { x = 3000 }, new { x = 3000, z = 2000, owner = new { player = "bob" } }, new { x = 3000, z = 2000, owner = new { player = "76561198000000001", team = "emberguard" } },
                     new { x = 3000, z = 2000, owner = new { team = "nobody-here" } }, new { x = 3000, z = 2000, owner = new { @base = "44444444-4444-4444-4444-444444444444" } } })
            Assert.Equal((HttpStatusCode)422, (await admin.PostAsync("/api/bases/altars", bad)).StatusCode);
        Assert.Equal(placedSoFar, Real(h).Count());
        // the owners of another base: its players and founder
        var like = await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000, owner = new { @base = AltarWorld.Hall } });
        Assert.Equal(HttpStatusCode.Created, like.StatusCode);
        Assert.Equal(AltarWorld.Founder, Real(h).Last()["owner"]!["founder"]!.GetValue<string>());
        // the game keeps 16 bases at most: past the world's own limit or not
        lock (w.Gate)
            for (var i = 0; w.Altars.Count < AltarService.GameMaxBases; i++) w.Altars.Add(AltarWorld.Altar(9000 + i, Guid.NewGuid().ToString(), 100 + i * 100, 100));
        var full = await admin.PostAsync("/api/bases/altars", new { x = 8000, z = 8000, pastLimit = true });
        Assert.Equal("game_limit", await OpsHarness.Client.CodeAsync(full));
        Assert.Contains("at most 16 bases", await full.Content.ReadAsStringAsync());
        await Eventually.True(() => h.Audit.Read(80).Any(e => e.GetProperty("op").GetString() == "bases.place_altar" && e.TryGetProperty("error", out var err) && err.GetString() == "game_limit"), 3000, "the refusal in the audit");
    }

    [Fact]
    public async Task The_games_refusals_come_back_in_plain_words_and_nothing_is_placed()
    {
        var w = new AltarWorld { Limit = 10 };
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=7050&z=2000"));
        Assert.Equal("no_build", spot!["refusal"]!.GetValue<string>());
        Assert.Contains("does not allow building here", spot["reason"]!.GetValue<string>());
        var r = await admin.PostAsync("/api/bases/altars", new { x = 7050, z = 2000 });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("no_build", await OpsHarness.Client.CodeAsync(r));
        Assert.Empty(Real(h));
        // no ground: the admin gives a height, and the spot is checked again with it
        w.NoGround = true;
        spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=3000&z=2000"));
        Assert.Null(spot!["ground"]);
        Assert.Equal("no ground in this column", spot["groundReason"]!.GetValue<string>());
        Assert.Contains("no_ground", Problems(spot));
        var none = await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 });
        Assert.Equal("no_ground", await OpsHarness.Client.CodeAsync(none));
        Assert.Contains("give a height", await none.Content.ReadAsStringAsync());
        spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=3000&z=2000&y=300"));
        Assert.Empty(Problems(spot!));
        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000, y = 300 })).StatusCode);
        Assert.Equal(300, Assert.Single(Real(h))["y"]!.GetValue<double>());
        Assert.False(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
    }

    [Fact]
    public async Task A_column_nobody_had_near_is_asked_for_its_ground_once_more_after_retry_cap()
    {
        var w = new AltarWorld { Limit = 10 };
        lock (w.Gate) { w.Cold.Add((4000, 4000)); w.Cold.Add((4100, 4000)); }
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=4000&z=4000"));
        Assert.Equal(848.5, spot!["ground"]!.GetValue<double>());
        Assert.DoesNotContain("no_ground", Problems(spot));
        lock (w.Gate) Assert.Equal(2, w.GroundCalls);
        // the placement's own ground search too
        var r = await admin.PostAsync("/api/bases/altars", new { x = 4100, z = 4000 });
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        Assert.Equal(848.5, Assert.Single(Real(h))["y"]!.GetValue<double>());
        lock (w.Gate) Assert.Equal(4, w.GroundCalls);
        // a column that does not load at all is asked twice, then the admin is told
        w.NoGround = true;
        lock (w.Gate) w.Cold.Add((4200, 4000));
        spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=4200&z=4000"));
        Assert.Null(spot!["ground"]);
        lock (w.Gate) Assert.Equal(6, w.GroundCalls);
    }

    [Fact]
    public async Task A_base_the_game_has_not_shown_in_time_is_placed_and_its_owner_left_to_the_Bases_page()
    {
        var w = new AltarWorld { Shows = false };
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var r = await OpsHarness.Client.JsonAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000, owner = new { player = "76561198000000001" } }));
        Assert.False(r!["ownerSet"]!.GetValue<bool>());
        Assert.Equal(0, r["undoMinutes"]!.GetValue<int>());
        Assert.Contains("Bases page", r["ownerError"]!.GetValue<string>());
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        Assert.Empty(h.Kap.Requests("bases_set"));
        await Eventually.True(() => h.Audit.Read(80).Any(e => e.GetProperty("op").GetString() == "bases.place_altar" && !e.GetProperty("ok").GetBoolean()), 3000, "incomplete owner audit");
        // with no owner asked for, a base that shows late is no problem: placed, its id read from the list for Undo
        w.Shows = true;
        Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync("/api/bases/altars/pending")).StatusCode);
        w.Shows = false;
        w.Limit = 10;
        var late = await OpsHarness.Client.JsonAsync(await admin.PostAsync("/api/bases/altars", new { x = 5000, z = 5000 }));
        Assert.True(late!["ownerSet"]!.GetValue<bool>());
        Assert.Equal(15, late["undoMinutes"]!.GetValue<int>());
        Assert.Equal("22222222-2222-2222-2222-000000006815", late["id"]!.GetValue<string>());
        Assert.False(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
    }

    [Fact]
    public async Task Undo_checks_the_altar_id_not_just_a_reused_entity_number()
    {
        var w = new AltarWorld();
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var placed = await OpsHarness.Client.JsonAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 }));
        var entity = placed!["entity"]!.GetValue<long>();
        lock (w.Gate) w.Altars.Last()["id"] = Guid.NewGuid().ToString();
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/bases/altars/{entity}")).StatusCode);
        Assert.Empty(h.Kap.Requests("bases_remove_altar"));
    }

    [Fact]
    public async Task Undo_the_game_refuses_changes_nothing_and_a_lost_answer_leaves_a_durable_warning()
    {
        var w = new AltarWorld();
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var placed = await OpsHarness.Client.JsonAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000, owner = new { player = "76561198000000001" } }));
        var entity = placed!["entity"]!.GetValue<long>();
        // A mod refused the removal, but op_failed also covers failures after a removal. Keep the notice until checked.
        h.Kap.Answer = req => req["op"]!.GetValue<string>() == "bases_remove_altar" ? AltarWorld.Fail(req, "a mod refused it") : w.Answer(req);
        var refused = await admin.DeleteAsync($"/api/bases/altars/{entity}");
        Assert.Equal(HttpStatusCode.BadGateway, refused.StatusCode);
        Assert.Equal("undo_pending", await OpsHarness.Client.CodeAsync(refused));
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync("/api/bases/altars/pending")).StatusCode);
        // the answer is lost: the panel cannot tell, so it says to check Bases and keeps a notice
        h.Kap.Answer = req => req["op"]!.GetValue<string>() == "bases_remove_altar" ? AltarWorld.Fail(req, "the op ran past its budget", "timeout") : w.Answer(req);
        var lost = await admin.DeleteAsync($"/api/bases/altars/{entity}");
        Assert.Equal(HttpStatusCode.BadGateway, lost.StatusCode);
        Assert.Equal("undo_pending", await OpsHarness.Client.CodeAsync(lost));
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        Assert.Equal("placement_pending", await OpsHarness.Client.CodeAsync(await admin.DeleteAsync($"/api/bases/altars/{entity}")));
        // dismissed after a look at Bases: two Undo calls at once, one does it
        h.Kap.Answer = w.Answer;
        Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync("/api/bases/altars/pending")).StatusCode);
        var replies = await Task.WhenAll(admin.DeleteAsync($"/api/bases/altars/{entity}"), admin.DeleteAsync($"/api/bases/altars/{entity}"));
        Assert.Single(replies.Where(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Single(replies.Where(r => r.StatusCode == HttpStatusCode.NotFound));
        lock (w.Gate) Assert.DoesNotContain(w.Altars, a => a["entity"]!.GetValue<long>() == entity);
    }

    [Fact]
    public async Task Undo_that_Kiln_refuses_before_removing_anything_leaves_no_notice()
    {
        // (0.2.8) Kiln 0.2.0-dev.32.18's bases_remove_altar answers KAP code `refused` for every error before anything is
        // removed (op_failed only when the game throws mid-removal): the res frame comes through KapClient as Kiln sent it
        var w = new AltarWorld();
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var placed = await OpsHarness.Client.JsonAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000, owner = new { player = "76561198000000001" } }));
        var entity = placed!["entity"]!.GetValue<long>();
        h.Kap.Answer = req => req["op"]!.GetValue<string>() == "bases_remove_altar"
            ? AltarWorld.Fail(req, "a mod refused the removal (BuildEditingEvent); nothing changed", "refused") : w.Answer(req);
        var refused = await admin.DeleteAsync($"/api/bases/altars/{entity}");
        Assert.Equal(HttpStatusCode.BadGateway, refused.StatusCode);
        Assert.Equal("kap_refused", await OpsHarness.Client.CodeAsync(refused));
        Assert.Contains("nothing changed", await refused.Content.ReadAsStringAsync());
        Assert.Single(h.Kap.Requests("bases_remove_altar"));
        // no persistent notice: no journal file, none on the spot check, and the altar is still there
        Assert.False(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        var spot = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/bases/altars/spot?x=5000&z=5000"));
        Assert.Null(spot!["pending"]);
        lock (w.Gate) Assert.Contains(w.Altars, a => a["entity"]!.GetValue<long>() == entity);
        await Eventually.True(() => h.Audit.Read(80).Any(e => e.GetProperty("op").GetString() == "bases.remove_altar" && !e.GetProperty("ok").GetBoolean()
            && e.ToString().Contains("kap_refused")), 3000, "the refused Undo in the audit");
        // the same Undo works once Kiln takes it (a notice would answer placement_pending)
        h.Kap.Answer = w.Answer;
        Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync($"/api/bases/altars/{entity}")).StatusCode);
        lock (w.Gate) Assert.DoesNotContain(w.Altars, a => a["entity"]!.GetValue<long>() == entity);
    }

    [Fact]
    public async Task An_unfinished_placement_is_durable_visible_and_blocks_duplicate_placement_after_restart()
    {
        var w = new AltarWorld { AfterPlace = "op_failed" };
        await using var h = await StartAsync(w);
        using (var admin = await h.UserAsync("alice", BuiltinRoles.Admin))
        {
            await admin.ReauthAsync();
            // the op threw after the altar was placed: the panel sees the new altar and keeps a notice
            var r = await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000, owner = new { player = "76561198000000001" } });
            Assert.Equal("placement_unknown", await OpsHarness.Client.CodeAsync(r));
        }
        var journal = Path.Combine(h.DataDir, "bases", "altar-pending.json");
        Assert.True(File.Exists(journal));
        h.StopHost();
        await using var again = await OpsHarness.StartAsync(reuse: h);
        using var next = await again.UserAsync("other", BuiltinRoles.Admin);
        var spot = await OpsHarness.Client.JsonAsync(await next.GetAsync("/api/bases/altars/spot?x=5000&z=5000"));
        Assert.Contains("3000", spot!["pending"]!.GetValue<string>());
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await next.DeleteAsync("/api/bases/altars/pending")));
        await next.ReauthAsync();
        var retry = await next.PostAsync("/api/bases/altars", new { x = 5000, z = 5000 });
        Assert.Equal("placement_pending", await OpsHarness.Client.CodeAsync(retry));
        Assert.Single(Real(h));
        // Acknowledgement only dismisses the notice, never changes the world. It is sensitive and audited.
        using var mod = await again.UserAsync("mod", BuiltinRoles.Moderator);
        Assert.Equal(HttpStatusCode.Forbidden, (await mod.DeleteAsync("/api/bases/altars/pending")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await next.DeleteAsync("/api/bases/altars/pending")).StatusCode);
        Assert.False(File.Exists(journal));
        Assert.Empty(h.Kap.Requests("bases_remove_altar"));
    }

    [Fact]
    public async Task A_placement_whose_answer_is_lost_or_failed_keeps_a_notice()
    {
        var w = new AltarWorld { AfterPlace = "timeout", Limit = 10 };
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var lost = await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 });
        Assert.Equal(HttpStatusCode.GatewayTimeout, lost.StatusCode);
        Assert.Equal("placement_unknown", await OpsHarness.Client.CodeAsync(lost));
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync("/api/bases/altars/pending")).StatusCode);
        // Kiln threw before placing, but that shares op_failed with failures after placement: keep a notice here too.
        w.AfterPlace = null;
        h.Kap.Answer = req => req["op"]!.GetValue<string>() == "bases_place_altar" && req["args"]!["dryRun"]?.GetValue<bool>() != true
            ? AltarWorld.Fail(req, "the altar was not placed (a mod's BuildEditingEvent handler refused it)") : w.Answer(req);
        var no = await admin.PostAsync("/api/bases/altars", new { x = 5000, z = 5000 });
        Assert.Equal(HttpStatusCode.Conflict, no.StatusCode);
        Assert.Equal("placement_unknown", await OpsHarness.Client.CodeAsync(no));
        Assert.Contains("BuildEditingEvent", await no.Content.ReadAsStringAsync());
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
    }

    [Fact]
    public async Task A_placement_that_throws_before_its_base_is_listed_keeps_the_notice()
    {
        var w = new AltarWorld { AfterPlace = "op_failed", Limit = 10 };
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        // Kiln placed the entity, but its base has not shown in altars_list yet when a later step throws.
        h.Kap.Answer = req =>
        {
            var answer = w.Answer(req);
            if (req["op"]!.GetValue<string>() == "altars_list")
                answer!["data"]!["altars"] = new JsonArray(AltarWorld.Altar(5101, AltarWorld.Hall, 1000, 1000));
            return answer;
        };
        var r = await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 });
        Assert.Equal("placement_unknown", await OpsHarness.Client.CodeAsync(r));
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        Assert.Equal("placement_pending", await OpsHarness.Client.CodeAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 })));
        Assert.Single(Real(h));
        lock (w.Gate) Assert.Equal(2, w.Altars.Count);
    }

    [Fact]
    public async Task Undo_that_removes_the_altar_then_throws_keeps_the_notice()
    {
        var w = new AltarWorld();
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var placed = await OpsHarness.Client.JsonAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 }));
        var entity = placed!["entity"]!.GetValue<long>();
        h.Kap.Answer = req =>
        {
            var answer = w.Answer(req);
            // A failure writing the owner record or syncing bases can follow a successful world removal.
            return req["op"]!.GetValue<string>() == "bases_remove_altar" ? AltarWorld.Fail(req, "bases.json could not be written") : answer;
        };
        var r = await admin.DeleteAsync($"/api/bases/altars/{entity}");
        Assert.Equal("undo_pending", await OpsHarness.Client.CodeAsync(r));
        Assert.True(File.Exists(Path.Combine(h.DataDir, "bases", "altar-pending.json")));
        lock (w.Gate) Assert.DoesNotContain(w.Altars, a => a["entity"]!.GetValue<long>() == entity);
    }

    [Fact]
    public async Task Concurrent_placements_at_the_same_spot_get_distinct_outcomes_not_the_same_altar()
    {
        var w = new AltarWorld { Limit = 10 };
        await using var h = await StartAsync(w);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var replies = await Task.WhenAll(admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 }), admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 }));
        Assert.Single(replies.Where(r => r.StatusCode == HttpStatusCode.Created));
        // the second waits its turn, then the game says it would join the first one's base
        var second = Assert.Single(replies.Where(r => r.StatusCode == HttpStatusCode.Conflict));
        Assert.Equal("joins_base", await OpsHarness.Client.CodeAsync(second));
        Assert.Single(Real(h));
        h.Time.Advance(AltarService.UndoWindow + TimeSpan.FromSeconds(1));
        await admin.ReauthAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await admin.DeleteAsync("/api/bases/altars/6814")).StatusCode);
        Assert.Empty(h.Kap.Requests("bases_remove_altar"));
    }

    [Fact]
    public async Task A_Kiln_without_the_altar_ops_says_which_Kiln_places_altars()
    {
        await using var h = await StartAsync(new AltarWorld(), [.. FakeKap.DefaultOps, "altars_list", "bases_list"]);
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        var r = await admin.GetAsync("/api/bases/altars/spot?x=3000&z=2000");
        Assert.Equal((HttpStatusCode)501, r.StatusCode);
        Assert.Contains("0.2.0-dev.32.17", await r.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task New_mutations_reject_missing_and_cross_site_origins_before_calling_the_game()
    {
        await using var h = await StartAsync(new AltarWorld());
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        foreach (var origin in new string?[] { null, "https://unrelated.invalid" })
        {
            admin.Http.DefaultRequestHeaders.Remove("Origin");
            if (origin is not null) admin.Http.DefaultRequestHeaders.Add("Origin", origin);
            Assert.Equal("csrf", await OpsHarness.Client.CodeAsync(await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 })));
            Assert.Equal("csrf", await OpsHarness.Client.CodeAsync(await admin.DeleteAsync("/api/bases/altars/6814")));
            Assert.Equal("csrf", await OpsHarness.Client.CodeAsync(await admin.DeleteAsync("/api/bases/altars/pending")));
            Assert.Equal("csrf", await OpsHarness.Client.CodeAsync(await admin.PutAsync("/api/spawners/tiers", new { tiers = new[] { new { name = "Test", health = 2, damage = 1 } } })));
            Assert.Equal("csrf", await OpsHarness.Client.CodeAsync(await admin.DeleteAsync("/api/spawners/tiers")));
        }
        Assert.Empty(h.Kap.Requests("bases_place_altar"));
    }

    [Fact]
    public async Task Malformed_coordinates_and_override_flags_are_refused_and_module_switches_apply()
    {
        await using var h = await StartAsync(new AltarWorld());
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        foreach (var raw in new[] {
            "{\"x\":1e309,\"z\":2000}", "{\"x\":20001,\"z\":2000}", "{\"x\":\"3000\",\"z\":2000}",
            "{\"x\":3000,\"z\":2000,\"y\":5001}", "{\"x\":3000,\"z\":2000,\"yaw\":361}", "{\"x\":3000,\"z\":2000,\"pastLimit\":\"true\"}",
            "{\"x\":3000,\"z\":2000,\"join\":1}" })
        {
            using var body = new StringContent(raw, System.Text.Encoding.UTF8, "application/json");
            Assert.Equal((HttpStatusCode)422, (await admin.Http.PostAsync("/api/bases/altars", body)).StatusCode);
        }
        h.Auth.Registry.SetEnabled("build", false);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PostAsync("/api/bases/altars", new { x = 3000, z = 2000 })).StatusCode);
        h.Auth.Registry.SetEnabled("build", true);
        h.Auth.Registry.SetEnabled("bases", false);
        Assert.False((await admin.GetAsync("/api/bases/altars/spot?x=3000&z=2000")).IsSuccessStatusCode);
        h.Auth.Registry.SetEnabled("spawners", false);
        Assert.False((await admin.GetAsync("/api/spawners/tiers")).IsSuccessStatusCode);
        Assert.Empty(h.Kap.Requests("bases_place_altar"));
    }

    [Theory]
    [InlineData("99999999999999999999")]
    [InlineData("00000000000000000")]
    [InlineData("76561197960265728")]
    public void A_player_id_must_fit_the_games_unsigned_64_bit_id_before_placing_anything(string player)
    {
        var body = JsonNode.Parse("{\"x\":3000,\"z\":2000,\"owner\":{\"player\":\"" + player + "\"}}")!.AsObject();
        Assert.Null(AltarService.Parse(body, out var problem));
        Assert.Contains("SteamID64", problem);
    }

    [Fact]
    public void Saved_tiers_load_again_at_the_next_start_levels_included()
    {
        using var dir = new TempDir();
        var log = new TestLog();
        var first = new CreatureTierStore(new DataStore(dir.Path), log);
        // as PUT /api/spawners/tiers reads them: parsed from the request's text
        var tiers = CreatureTierStore.Validate([.. JsonNode.Parse("""
            [{ "name": "Warlord", "health": 400, "damage": 30, "level": 600 }, { "name": "Pack leader", "health": 3, "damage": 1.5, "level": null }]
            """)!.AsArray()], out var problem);
        Assert.Null(problem);
        first.Replace(tiers!);
        var again = new CreatureTierStore(new DataStore(dir.Path), log);
        Assert.True(again.Custom, log.ToString());
        Assert.Equal(600, again.Tiers[0].Level);
        Assert.Equal(400, again.Tiers[0].Health);
        Assert.Null(again.Tiers[1].Level);
        Assert.Equal(["warlord", "pack-leader"], again.Tiers.Select(t => t.Id));
        Assert.False(log.Has("not a valid list of tiers"));
    }

    [Fact]
    public void Kilns_refusal_codes_and_unchecked_list_read_as_plain_words()
    {
        var d = new JsonObject { ["count"] = 3, ["limit"] = 3, ["world"] = 16, ["hard"] = 16, ["zones"] = new JsonArray("no_build", "no_build_strict") };
        Assert.Equal("the world has 3 Flame Altars and its Flame level allows 3: say to go past it to place one more", AltarService.RefusalWords("limit", d));
        Assert.Contains("at most 16 bases", AltarService.RefusalWords("game_limit", d));
        Assert.Contains("around villagers", AltarService.RefusalWords("no_build", d));
        Assert.Contains("did not load in time", AltarService.RefusalWords("unloaded", d));
        Assert.Equal("refused: something new", AltarService.RefusalWords("something_new", new JsonObject { ["reason"] = "refused: something new" }));
        Assert.Null(AltarService.UncheckedWords(new JsonObject()));
        Assert.Equal("Not checked here, as the game would for a player: how steep the ground is, whether the spot is in the Shroud and a player's own limits (reach, materials, enemies nearby, something already standing there).",
            AltarService.UncheckedWords(new JsonObject { ["unchecked"] = new JsonArray("slope", "shroud", "player") }));
        Assert.Equal("the world there did not load in time", AltarService.GroundWords("deadline", false));
        Assert.Equal("no ground in this column", AltarService.GroundWords("no-crossing", true));
    }
}
