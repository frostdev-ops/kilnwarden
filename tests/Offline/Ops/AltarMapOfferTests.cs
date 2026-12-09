// SPDX-License-Identifier: MIT
// (0.2.7) "Place a Flame Altar here" on the game's own map (Ops/AltarMapOffer.cs, Kiln.Map's server offers): who sees it,
// what its submenu holds, what a click places, and when Kiln is asked to check the offers again. Kiln's side is a fake port.
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Offline.Support;
using Kilnwarden.Ops;

namespace Kilnwarden.Offline.Ops;

public sealed class AltarMapOfferTests
{
    private const ulong AliceSteam = 76561198000000101, BobSteam = 76561198000000102, GuestSteam = 76561198000000103;

    private sealed class FakePort : IMapOfferPort
    {
        public string? Id, Label;
        public IReadOnlyList<MapChoice> Choices = [];
        public Func<MapAsk, IReadOnlyList<MapChoice>>? More;
        public Func<MapAsk, string?>? Permission;
        public Func<MapAsk, Task<MapReply>>? Run;
        public int Refreshes;
        public bool Disposed;
        public List<(string Name, ulong SteamId)> Players = [("Alice", AliceSteam), ("Guest", GuestSteam), ("Nobody", 0)];

        public IDisposable Offer(string id, string label, IReadOnlyList<MapChoice> choices, Func<MapAsk, IReadOnlyList<MapChoice>> more,
            Func<MapAsk, string?> permission, Func<MapAsk, Task<MapReply>> run)
        {
            (Id, Label, Choices, More, Permission, Run) = (id, label, choices, more, permission, run);
            return new Off(() => Disposed = true);
        }

        public void Refresh() => Interlocked.Increment(ref Refreshes);

        public IReadOnlyList<(string Name, ulong SteamId)> Online() => Players;

        private sealed class Off(Action a) : IDisposable
        {
            public void Dispose() => a();
        }
    }

    private static MapAsk Click(ulong steam, string? arg, double x = 3000, double z = 2000, string name = "Alice") =>
        new(7, name, steam, x, z, arg, false);

    private static async Task<(OpsHarness H, AltarWorld W, FakePort Port, AltarMapOffer Offer)> StartAsync()
    {
        var w = new AltarWorld { Limit = 10 };
        var h = await OpsHarness.StartAsync(k =>
        {
            k.Ops = AltarWorld.Ops;
            k.Answer = w.Answer;
        });
        var port = new FakePort();
        var offer = new AltarMapOffer(port, () => h.Auth, () => h.Host.Services.TryGet<AltarService>(), () => h.KapClient, h.Log);
        offer.Start(Task.CompletedTask);
        return (h, w, port, offer);
    }

    private static async Task<Account> LinkedAsync(OpsHarness h, string name, ulong steam, params string[] roles)
    {
        var a = await h.AccountAsync(name, roles);
        return h.Auth.Accounts.LinkIfFree(a.Id, "steam", steam.ToString(System.Globalization.CultureInfo.InvariantCulture));
    }

    [Fact]
    public async Task Only_a_player_linked_to_a_panel_account_that_may_place_altars_sees_the_entry()
    {
        var (h, _, port, offer) = await StartAsync();
        await using var _h = h;
        using var _o = offer;
        Assert.Equal(AltarMapOffer.ActionId, port.Id);
        Assert.Equal("Place a Flame Altar here", port.Label);
        Assert.Equal(["For me", "No owner yet"], port.Choices.Select(c => c.Label));
        var offerCheck = new MapAsk(7, "Alice", AliceSteam, 0, 0, null, true);
        Assert.Contains("link your Steam account", port.Permission!(offerCheck));
        await LinkedAsync(h, "alice", AliceSteam, BuiltinRoles.Admin);
        Assert.Null(port.Permission!(offerCheck));
        // a moderator's account may not; a player Kilnwarden has no SteamID for is never matched
        await LinkedAsync(h, "bob", BobSteam, BuiltinRoles.Moderator);
        Assert.Contains("may not place Flame Altars", port.Permission!(offerCheck with { SteamId = BobSteam }));
        Assert.Contains("Steam account", port.Permission!(offerCheck with { SteamId = 0 }));
        // a role that requires two-factor gives nothing here, as a sign-in without it would not
        h.Auth.Roles.Put(RoleStore.Default(BuiltinRoles.Admin) with { Require2fa = true });
        Assert.Contains("sign-in on the panel first", port.Permission!(offerCheck));
        h.Auth.Roles.Put(RoleStore.Default(BuiltinRoles.Admin));
        Assert.Null(port.Permission!(offerCheck));
        // the World editing module off: nobody
        h.Auth.Registry.SetEnabled("build", false);
        Assert.Contains("World editing module", port.Permission!(offerCheck));
        h.Auth.Registry.SetEnabled("build", true);
        // the submenu adds the other players online
        var more = port.More!(Click(AliceSteam, null));
        var guest = Assert.Single(more);
        Assert.Equal("For Guest", guest.Label);
        Assert.Equal("p:" + GuestSteam, guest.Argument);
    }

    [Fact]
    public async Task A_click_places_the_altar_for_the_chosen_owner_through_the_panels_checks_and_audit()
    {
        var (h, w, port, offer) = await StartAsync();
        await using var _h = h;
        using var _o = offer;
        await LinkedAsync(h, "alice", AliceSteam, BuiltinRoles.Admin);
        var me = await port.Run!(Click(AliceSteam, AltarMapOffer.Me));
        Assert.Equal(MapReplyKind.Done, me.Kind);
        Assert.Equal("Flame Altar placed at X 3000 · Z 2000 for you", me.Text);
        var place = h.Kap.Requests("bases_place_altar").Select(r => r["args"]!).Last();
        Assert.False(place["dryRun"]!.GetValue<bool>());
        Assert.False(place["pastLimit"]!.GetValue<bool>());
        Assert.Equal(AliceSteam.ToString(), Assert.Single(place["owner"]!["players"]!.AsArray())!.GetValue<string>());
        await Eventually.True(() => h.Audit.Read(50).Any(e => e.GetProperty("op").GetString() == "bases.place_altar" && e.GetProperty("ok").GetBoolean() &&
            e.GetProperty("userName").GetString() == "alice" &&
            e.GetProperty("args").GetProperty("via").GetString() == "game: Alice"), 3000, "the audit names the panel account");

        var forGuest = await port.Run!(Click(AliceSteam, "p:" + GuestSteam, 5000, 5000));
        Assert.Equal("Flame Altar placed at X 5000 · Z 5000 for Guest", forGuest.Text);
        var none = await port.Run!(Click(AliceSteam, AltarMapOffer.Nobody, 6000, 5000));
        Assert.EndsWith("with no owner yet", none.Text);
        Assert.Null(h.Kap.Requests("bases_place_altar").Last()["args"]!["owner"]);

        // next to a base: the game would make them one base; the in-game entry leaves that to the panel's map
        var join = await port.Run!(Click(AliceSteam, AltarMapOffer.Me, 1030, 1000));
        Assert.Equal(MapReplyKind.Refused, join.Kind);
        Assert.Contains("the panel's map can do this", join.Text);
        // the world's altar limit: never passed from the game
        w.Limit = 4;
        var limit = await port.Run!(Click(AliceSteam, AltarMapOffer.Me, 9000, 9000));
        Assert.Equal(MapReplyKind.Refused, limit.Kind);
        Assert.Contains("the panel's map can place past it", limit.Text);
        // an argument it never offered, and a player whose account was unlinked since the menu opened
        Assert.Equal(MapReplyKind.Refused, (await port.Run!(Click(AliceSteam, "p:bob"))).Kind);
        Assert.Equal(MapReplyKind.Refused, (await port.Run!(Click(BobSteam, AltarMapOffer.Me))).Kind);
        lock (w.Gate) Assert.Equal(4, w.Altars.Count);
    }

    [Fact]
    public async Task Kiln_is_asked_to_check_the_offers_again_when_accounts_roles_or_modules_change_and_the_entry_goes_at_unload()
    {
        var (h, _, port, offer) = await StartAsync();
        await using var _h = h;
        await Eventually.True(() => Volatile.Read(ref port.Refreshes) >= 1, 3000, "a check once the panel started");
        var before = Volatile.Read(ref port.Refreshes);
        await LinkedAsync(h, "alice", AliceSteam, BuiltinRoles.Admin);
        Assert.True(Volatile.Read(ref port.Refreshes) > before);
        before = Volatile.Read(ref port.Refreshes);
        h.Auth.Registry.SetEnabled("bases", false);
        Assert.True(Volatile.Read(ref port.Refreshes) > before);
        before = Volatile.Read(ref port.Refreshes);
        h.Auth.Roles.Put(RoleStore.Default(BuiltinRoles.Admin) with { Require2fa = true });
        Assert.True(Volatile.Read(ref port.Refreshes) > before);
        offer.Dispose();
        Assert.True(port.Disposed);
        before = Volatile.Read(ref port.Refreshes);
        h.Auth.Registry.SetEnabled("bases", true);
        Assert.Equal(before, Volatile.Read(ref port.Refreshes));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task The_map_reply_obeys_Kilns_deadline_and_does_not_start_a_late_write(bool writing)
    {
        var (h, w, port, offer) = await StartAsync();
        await using var _h = h;
        using var _o = offer;
        await LinkedAsync(h, "alice", AliceSteam, BuiltinRoles.Admin);
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        h.Kap.Answer = req =>
        {
            var answer = w.Answer(req);
            var slow = writing
                ? req["op"]!.GetValue<string>() == "bases_place_altar" && req["args"]!["dryRun"]?.GetValue<bool>() == false
                : req["op"]!.GetValue<string>() == "bases_list";
            if (slow) { entered.Set(); release.Wait(TimeSpan.FromSeconds(3)); }
            return answer;
        };
        var run = port.Run!(Click(AliceSteam, AltarMapOffer.Me) with { TimeLeft = TimeSpan.FromMilliseconds(150) });
        Task first;
        try
        {
            Assert.True(entered.Wait(TimeSpan.FromSeconds(2)));
            first = await Task.WhenAny(run, Task.Delay(700));
        }
        finally { release.Set(); }
        var reply = await run;
        Assert.Same(run, first);
        Assert.Equal(MapReplyKind.Refused, reply.Kind);
        Assert.Contains("Check Bases", reply.Text);
        await Eventually.True(() => h.Host.Services.TryGet<AltarService>()!.Pending is null, 3000, "the operation finishes after the reply");
        lock (w.Gate) Assert.Equal(writing ? 2 : 1, w.Altars.Count);
    }

    [Theory]
    [InlineData("unlinked")]
    [InlineData("disabled")]
    [InlineData("deleted")]
    [InlineData("permission")]
    [InlineData("password")]
    [InlineData("two-factor")]
    [InlineData("left")]
    public async Task A_click_rechecks_the_account_even_after_the_entry_was_offered(string change)
    {
        var (h, _, port, offer) = await StartAsync();
        await using var _h = h;
        using var _o = offer;
        var account = await LinkedAsync(h, "alice", AliceSteam, BuiltinRoles.Admin);
        var ask = Click(AliceSteam, AltarMapOffer.Me);
        Assert.Null(port.Permission!(ask));
        switch (change)
        {
            case "unlinked": h.Auth.Accounts.Update(account.Id, a => a with { Links = new Dictionary<string, string>() }); break;
            case "disabled": h.Auth.Accounts.Update(account.Id, a => a with { Disabled = true }); break;
            case "deleted": h.Auth.Accounts.Remove(account.Id); break;
            case "permission": h.Auth.Accounts.Update(account.Id, a => a with { Roles = [BuiltinRoles.Moderator] }); break;
            case "password": h.Auth.Accounts.Update(account.Id, a => a with { MustChangePassword = true }); break;
            case "two-factor": h.Auth.Roles.Put(RoleStore.Default(BuiltinRoles.Admin) with { Require2fa = true }); break;
            case "left": ask = ask with { SteamId = 0 }; break; // MapActionRequest.SteamId == 0 (unknown or client-only) at Run, not only at offer time
        }
        Assert.Equal(MapReplyKind.Refused, (await port.Run!(ask)).Kind);
        Assert.Empty(h.Kap.Requests("bases_place_altar"));
    }

    [Fact]
    public async Task Before_the_panel_has_started_nothing_is_offered()
    {
        var port = new FakePort();
        using var offer = new AltarMapOffer(port, () => null, () => null, () => null, new TestLog());
        var started = new TaskCompletionSource();
        offer.Start(started.Task);
        Assert.Equal("Kilnwarden has not started yet", port.Permission!(new MapAsk(7, "Alice", AliceSteam, 0, 0, null, true)));
        Assert.Equal(MapReplyKind.Refused, (await port.Run!(Click(AliceSteam, AltarMapOffer.Me))).Kind);
        Assert.Equal(0, port.Refreshes);
    }

    /// <summary>(0.3.1, mod API 0.2.50) MapActionRequest.SteamId is 0 when unknown or client-only: never matched to any
    /// linked account, refused cleanly in both Permission and RunAsync with no KAP call.</summary>
    [Fact]
    public async Task Unknown_steam_id_zero_in_map_ask_is_refused_cleanly()
    {
        var (h, w, port, offer) = await StartAsync();
        await using var _h = h;
        using var _o = offer;
        await LinkedAsync(h, "alice", AliceSteam, BuiltinRoles.Admin);
        var zero = await h.AccountAsync("zero", BuiltinRoles.Admin);
        h.Auth.Accounts.LinkIfFree(zero.Id, "steam", "0");

        var offerAsk = new MapAsk(7, "Unknown", 0, 0, 0, null, true);
        var why = port.Permission!(offerAsk);
        Assert.NotNull(why);
        Assert.Contains("Steam account", why);

        var reply = await port.Run!(Click(0, AltarMapOffer.Me, name: "Unknown"));
        Assert.Equal(MapReplyKind.Refused, reply.Kind);
        Assert.Contains("Steam account", reply.Text);
        Assert.Empty(h.Kap.Requests("bases_place_altar"));
        lock (w.Gate) Assert.Single(w.Altars);
    }
}
