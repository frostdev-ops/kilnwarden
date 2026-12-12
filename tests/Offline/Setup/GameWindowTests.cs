// SPDX-License-Identifier: MIT
// 0.2.0: the in-game Kilnwarden window (Setup/GameWindow; DESIGN.md §3 "In the game") on a real panel's auth (AuthHarness)
// with a fake of Kiln's server windows' submits (secrets as UTF-8 bytes). What the lane's gate names: the owner made once
// under two racing admins, the rights checked again at every submit, the owner's answers of 2026-11-29 (before the owner:
// any admin, the claim without an audit entry; after: nothing for an admin without a linked panel account), delegation,
// the limits and the password proofs' lockouts, the audit lines and kiln.log lines with no secret and no link.
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Kilnwarden.Auth;
using Kilnwarden.Config;
using Kilnwarden.Hosting;
using Kilnwarden.Offline.Acme;
using Kilnwarden.Offline.Support;
using Kilnwarden.Relay;
using Kilnwarden.Setup;
using Kilnwarden.Tls.Acme;

namespace Kilnwarden.Offline.Setup;

public sealed class GameWindowTests
{
    private const string Pw = "a good long panel password";
    private static readonly GameViewer Alice = new(1, "Alice", 76561190000000001, IsAdmin: true);
    private static readonly GameViewer Bob = new(2, "Bob", 76561190000000002, IsAdmin: true);
    private static readonly GameViewer Guest = new(3, "Guest", 76561190000000003, IsAdmin: false);

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = new(2026, 11, 29, 1, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class Secret(string text) : IGwSecret
    {
        private byte[]? _b = Encoding.UTF8.GetBytes(text);
        public bool Disposed => _b is null;
        public int ByteLength => _b?.Length ?? 0;
        public void CopyUtf8To(Span<byte> d) => (_b ?? throw new ObjectDisposedException("secret")).CopyTo(d);
        public void Dispose() => _b = null;
    }

    private sealed class Ctx : IAsyncDisposable
    {
        public required AuthHarness H;
        public required GameWindow W;
        public required Clock Time;
        public bool GameSetup = true;
        public readonly List<RelayClaims.Link> ClaimsMade = [];
        public readonly List<Secret> Secrets = [];
        public ValueTask DisposeAsync() => H.DisposeAsync();
    }

    private static async Task<Ctx> StartAsync(bool claims = false)
    {
        var h = await AuthHarness.StartAsync(kap: false);
        var clock = new Clock();
        Ctx? ctx = null;
        var w = new GameWindow(new GameWindowDeps
        {
            Auth = () => h.Auth,
            Settings = () => new ServerSettings { GameSetup = ctx?.GameSetup ?? true },
            Claims = () => claims ? new RelayClaims(source =>
            {
                var link = new RelayClaims.Link($"https://relay.example/claim?t=claim-secret-{ctx!.ClaimsMade.Count}", "mine.kiln.nexus", "ab:cd", null, [], null);
                ctx!.ClaimsMade.Add(link);
                return link;
            }) : null,
            HostedHost = () => claims ? "mine.kiln.nexus" : null,
            Endpoints = () => [new Uri($"http://127.0.0.1:{h.Port}/")],
            Log = h.Log,
            Time = clock,
        });
        ctx = new Ctx { H = h, W = w, Time = clock };
        return ctx;
    }

    private static Task<GwReply> Submit(Ctx c, GameViewer v, string button, Dictionary<string, string>? texts = null, Dictionary<string, bool>? toggles = null,
        Dictionary<string, string>? secrets = null)
    {
        var made = (secrets ?? []).ToDictionary(kv => kv.Key, kv => new Secret(kv.Value));
        c.Secrets.AddRange(made.Values);
        var s = new GwSubmit(v, button, r => texts?.GetValueOrDefault(r), r => toggles is not null && toggles.TryGetValue(r, out var t) ? t : null,
            r => made.TryGetValue(r, out var x) ? x : null);
        return c.W.SubmitAsync(s).AsTask();
    }

    private static Task<GwReply> CreateOwner(Ctx c, GameViewer v, string name = "owner", string pw = Pw, string? again = null, bool link = true) =>
        Submit(c, v, "create_owner", new() { ["name"] = name }, new() { ["link_steam"] = link }, new() { ["password"] = pw, ["password2"] = again ?? pw });

    private static IEnumerable<JsonElement> Audit(Ctx c, string op) => c.H.Auth.Audit.Read(200).Where(e => e.GetProperty("op").GetString() == op);

    private static void NoSecretAnywhere(Ctx c, params string[] secrets)
    {
        var audit = string.Join("\n", c.H.Auth.Audit.Read(500).Select(e => e.GetRawText()));
        foreach (var s in secrets)
        {
            Assert.DoesNotContain(s, c.H.Log.ToString());
            Assert.DoesNotContain(s, audit);
        }
    }

    // ---- who sees the window ------------------------------------------------------------------------------------------

    [Fact]
    public async Task Before_the_owner_any_admin_sees_the_setup_and_no_one_else_and_gameSetup_false_withdraws_it()
    {
        await using var c = await StartAsync();
        Assert.True(c.W.Visible(Alice));
        Assert.False(c.W.Visible(Guest));
        var page = c.W.Page(Alice);
        Assert.Contains(page.Rows, r => r is GwButton { Id: "create_owner", Sends: ["name", "password", "password2", "link_steam"] });
        Assert.All(page.Rows.OfType<GwField>().Where(f => f.Kind == GwFieldKind.Secret), f => Assert.Null(f.Value));
        Assert.Contains(page.Rows, r => r is GwChecklist);
        c.GameSetup = false;
        Assert.False(c.W.Visible(Alice));
        Assert.False((await CreateOwner(c, Alice)).Ok);
        Assert.False(c.H.Auth.OwnerExists);
    }

    [Fact]
    public async Task A_non_admin_is_refused_at_submit_even_with_a_forged_message()
    {
        await using var c = await StartAsync();
        var r = await CreateOwner(c, Guest);
        Assert.False(r.Ok);
        Assert.False(c.H.Auth.OwnerExists);
        await Eventually.True(() => Audit(c, "game.window").Any(e => !e.GetProperty("ok").GetBoolean()), 5000, "the refusal's audit line");
    }

    // ---- the owner -----------------------------------------------------------------------------------------------------

    [Fact]
    public async Task The_owner_is_made_once_with_the_steam_link_and_every_setup_link_stops_working()
    {
        await using var c = await StartAsync();
        var token = c.H.Auth.NewSetupToken(TimeSpan.FromHours(1));
        var r = await CreateOwner(c, Alice);
        Assert.True(r.Ok, r.Message);
        var owner = Assert.Single(c.H.Auth.Accounts.All);
        Assert.True(owner.IsOwner);
        Assert.Equal("76561190000000001", owner.Links["steam"]);
        Assert.StartsWith("pbkdf2-sha256$", owner.PasswordHash);
        Assert.Contains(r.Page!.Rows, x => x is GwText { Style: GwStyle.Warning } t && t.Text.Contains("two-factor"));
        // the browser's setup link made before is spent too
        using var b = c.H.NewClient();
        var setup = await b.PostAsync("/api/auth/setup", new { token, name = "other", password = AuthHarness.Password });
        Assert.NotEqual(System.Net.HttpStatusCode.OK, setup.StatusCode);
        // kiln.log and the audit log say who did it, never the password; every secret buffer was cleared
        Assert.True(c.H.Log.Has("Kilnwarden: Alice (Steam 76561190000000001) created the owner account 'owner' in the game"), c.H.Log.ToString());
        await Eventually.True(() => Audit(c, "auth.setup").Any(e => e.GetProperty("ok").GetBoolean()), 5000, "the audit line");
        var entry = Audit(c, "auth.setup").First(e => e.GetProperty("ok").GetBoolean()).GetProperty("args");
        Assert.Equal(("game", "Alice", "76561190000000001"), (entry.GetProperty("source").GetString(), entry.GetProperty("player").GetString(), entry.GetProperty("steamId").GetString()));
        NoSecretAnywhere(c, Pw);
        Assert.All(c.Secrets, s => Assert.True(s.Disposed));
    }

    [Fact]
    public async Task Two_admins_racing_make_exactly_one_owner()
    {
        await using var c = await StartAsync();
        var both = await Task.WhenAll(CreateOwner(c, Alice, "alice"), CreateOwner(c, Bob, "bobby"));
        Assert.Single(both, x => x.Ok);
        // the loser is refused wherever the race put it: inside the setup lock ("another admin created the owner account
        // first"; Two_owner_creations_that_both_got_past_the_first_check_meet_in_the_setup_lock makes that path happen every
        // time), at AuthService's check before hashing ("exists already"), or, when it reached the window after the owner
        // existed, as an admin without a panel account (owner, 2026-11-29: nothing)
        var loser = Assert.Single(both, x => !x.Ok);
        Assert.True(loser.Message!.Contains("first") || loser.Message.Contains("exists already") || loser.Message.Contains("not available"), loser.Message);
        Assert.Single(c.H.Auth.Accounts.All);
        Assert.Single(c.H.Auth.Accounts.All, a => a.IsOwner);
    }

    [Fact]
    public async Task Two_owner_creations_that_both_got_past_the_first_check_meet_in_the_setup_lock()
    {
        await using var c = await StartAsync();
        // called straight one after the other: the first yields at its hashing (a pool thread), so the second also passes
        // the check before the hash, and only the check inside the setup lock tells them apart
        var pw = Encoding.UTF8.GetBytes(Pw);
        var first = c.H.Auth.CreateOwnerFromGameAsync(Alice.Caller, "alice", pw, true, CancellationToken.None);
        var second = c.H.Auth.CreateOwnerFromGameAsync(Bob.Caller, "bobby", pw, true, CancellationToken.None);
        var both = await Task.WhenAll(first, second);
        Assert.Single(both, r => r.Owner is not null);
        var loser = Assert.Single(both, r => r.Owner is null);
        Assert.Contains("another admin created the owner account first", loser.Refusal, StringComparison.OrdinalIgnoreCase);
        Assert.Single(c.H.Auth.Accounts.All, a => a.IsOwner);
        Assert.Single(c.H.Auth.Accounts.All);
        // and once the owner exists, no later creation gets anywhere near the lock
        var late = await c.H.Auth.CreateOwnerFromGameAsync(Bob.Caller, "third", pw, false, CancellationToken.None);
        Assert.Null(late.Owner);
        Assert.Contains("exists already", late.Refusal);
        Assert.Single(c.H.Auth.Accounts.All);
    }

    [Fact]
    public async Task Wrong_passwords_are_refused_with_what_to_do()
    {
        await using var c = await StartAsync();
        Assert.Contains("not the same", (await CreateOwner(c, Alice, again: Pw + "x")).Message);
        Assert.Contains("simple", (await CreateOwner(c, Bob, pw: "aaaaaaaaaaaaaaaa")).Message, StringComparison.OrdinalIgnoreCase);
        Assert.False(c.H.Auth.OwnerExists);
    }

    // ---- after the owner (owner, 2026-11-29: an admin without a panel account gets nothing) ------------------------------

    [Fact]
    public async Task After_the_owner_an_admin_without_a_linked_account_gets_nothing()
    {
        await using var c = await StartAsync();
        Assert.True((await CreateOwner(c, Alice)).Ok);
        Assert.False(c.W.Visible(Bob));
        Assert.DoesNotContain(c.W.Page(Bob).Rows, r => r is GwButton or GwField);
        Assert.False((await CreateOwner(c, Bob, "second")).Ok);
        Assert.False((await Submit(c, Bob, "add_account", new() { ["new_name"] = "x1x", ["new_role"] = "admin" }, null, new() { ["new_password"] = Pw, ["your_password"] = Pw })).Ok);
        Assert.Single(c.H.Auth.Accounts.All);
    }

    [Fact]
    public async Task The_linked_owner_adds_accounts_with_their_password_and_never_above_their_rights()
    {
        await using var c = await StartAsync();
        Assert.True((await CreateOwner(c, Alice)).Ok);
        var notAdmin = Alice with { IsAdmin = false };  // a linked account needs no game admin right
        Assert.True(c.W.Visible(notAdmin));
        var page = c.W.Page(notAdmin);
        Assert.Contains(page.Rows, r => r is GwTable { Id: "accounts" });
        Assert.Contains(page.Rows, r => r is GwChoice { Id: "new_role" } ch && ch.Options.Any(o => o.Value == BuiltinRoles.Owner));  // an owner may give owner
        c.Time.Now += TimeSpan.FromSeconds(11);
        var wrong = await Submit(c, notAdmin, "add_account", new() { ["new_name"] = "helper", ["new_role"] = "admin" }, null,
            new() { ["new_password"] = "another good password", ["your_password"] = "not my password" });
        Assert.False(wrong.Ok);
        Assert.Contains("Wrong password", wrong.Message);
        c.Time.Now += TimeSpan.FromSeconds(11);
        var ok = await Submit(c, notAdmin, "add_account", new() { ["new_name"] = "helper", ["new_role"] = "admin" }, null,
            new() { ["new_password"] = "another good password", ["your_password"] = Pw });
        Assert.True(ok.Ok, ok.Message);
        var helper = c.H.Auth.Accounts.FindByName("helper")!;
        Assert.True(helper.MustChangePassword);
        Assert.Equal("owner", helper.CreatedBy);
        Assert.Equal(new[] { "admin" }, helper.Roles);
        Assert.True(c.H.Log.Has("added the account 'helper' (admin) in the game"), c.H.Log.ToString());
        await Eventually.True(() => Audit(c, "users.create").Any(e => e.GetProperty("ok").GetBoolean()), 5000, "users.create");
        NoSecretAnywhere(c, Pw, "another good password", "not my password");
    }

    [Fact]
    public async Task A_linked_account_manager_gives_only_roles_it_covers_even_against_a_forged_value()
    {
        await using var c = await StartAsync();
        Assert.True((await CreateOwner(c, Alice)).Ok);
        // a custom role that may manage accounts and see them, nothing else
        c.H.Auth.Roles.Put(new RoleDef { Id = "accounts", Name = "Accounts", Grants = [UserRoutes.Manage, UserRoutes.View] });
        var hash = await c.H.Auth.Hasher.HashAsync(Pw, CancellationToken.None);
        var keeper = c.H.Auth.Accounts.Add(new Account { Name = "keeper", PasswordHash = hash, Roles = ["accounts"] });
        c.H.Auth.Accounts.LinkIfFree(keeper.Id, "steam", Bob.SteamId.ToString());
        Assert.True(c.W.Visible(Bob));
        var page = c.W.Page(Bob);
        var choice = page.Rows.OfType<GwChoice>().Single(r => r.Id == "new_role");
        Assert.DoesNotContain(choice.Options, o => o.Value is BuiltinRoles.Owner or BuiltinRoles.Admin);
        Assert.Contains(choice.Options, o => o.Value == "accounts");
        Assert.DoesNotContain(page.Rows, r => r.Id == "change_hosted");  // the address is an owner's
        Assert.DoesNotContain(page.Rows, r => r.Id == "lost-password");  // and so is the owner reset's hint
        // kw-owner-recovery: the owner (Alice, linked at creation) sees where a lost password is set again
        var hint = Assert.Single(c.W.Page(Alice).Rows.OfType<GwText>(), r => r.Id == "lost-password");
        Assert.Contains("kilnwarden owner reset <name>", hint.Text);
        foreach (var forged in new[] { BuiltinRoles.Owner, BuiltinRoles.Admin })
        {
            c.Time.Now += TimeSpan.FromSeconds(11);
            var r = await Submit(c, Bob, "add_account", new() { ["new_name"] = "eviltwin", ["new_role"] = forged }, null,
                new() { ["new_password"] = "another good password", ["your_password"] = Pw });
            Assert.False(r.Ok, forged);
        }
        Assert.Null(c.H.Auth.Accounts.FindByName("eviltwin"));
        c.Time.Now += TimeSpan.FromSeconds(11);
        Assert.False((await Submit(c, Bob, "new_claim", null, null, new() { ["owner_password"] = Pw })).Ok);
        c.Time.Now += TimeSpan.FromSeconds(11);
        var ok = await Submit(c, Bob, "add_account", new() { ["new_name"] = "deputy", ["new_role"] = "accounts" }, null,
            new() { ["new_password"] = "another good password", ["your_password"] = Pw });
        Assert.True(ok.Ok, ok.Message);
        // a linked account without the right to manage accounts gets nothing
        var viewer = c.H.Auth.Accounts.Add(new Account { Name = "watcher", PasswordHash = hash, Roles = [BuiltinRoles.Viewer] });
        c.H.Auth.Accounts.LinkIfFree(viewer.Id, "steam", Guest.SteamId.ToString());
        Assert.False(c.W.Visible(Guest));
    }

    [Fact]
    public async Task Rights_are_checked_again_at_the_submit()
    {
        await using var c = await StartAsync();
        Assert.True(c.W.Visible(Alice));
        var revoked = Alice with { IsAdmin = false };  // Kiln's admin check fails by the time the button is handled
        Assert.False((await CreateOwner(c, revoked)).Ok);
        Assert.False(c.H.Auth.OwnerExists);
        Assert.True((await CreateOwner(c, Alice)).Ok);
        // the linked owner disabled in the panel: nothing more from the game
        var owner = c.H.Auth.Accounts.All.Single();
        var hash = await c.H.Auth.Hasher.HashAsync(Pw, CancellationToken.None);
        c.H.Auth.Accounts.Add(new Account { Name = "spareowner", PasswordHash = hash, Roles = [BuiltinRoles.Owner] });
        c.H.Auth.Accounts.Update(owner.Id, x => x with { Disabled = true });
        Assert.False(c.W.Visible(Alice));
    }

    // ---- limits -------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task One_action_every_10_seconds_per_player_10_per_10_minutes_and_30_in_all()
    {
        await using var c = await StartAsync();
        Assert.False((await CreateOwner(c, Alice, again: "x")).Ok);
        var second = await CreateOwner(c, Alice);
        Assert.False(second.Ok);
        Assert.Contains("try again in", second.Message);
        Assert.False(c.H.Auth.OwnerExists);
        for (var i = 0; i < 9; i++)
        {
            c.Time.Now += TimeSpan.FromSeconds(11);
            Assert.DoesNotContain("try again in", (await CreateOwner(c, Alice, again: "x")).Message);
        }
        c.Time.Now += TimeSpan.FromSeconds(11);
        Assert.Contains("try again in", (await CreateOwner(c, Alice)).Message);  // the eleventh in 10 minutes
        // 30 in all: twenty more from other admins, then everyone waits
        for (var i = 0; i < 20; i++)
            Assert.DoesNotContain("try again in", (await CreateOwner(c, new GameViewer((uint)(10 + i), $"Admin{i}", 76561190000001000 + (ulong)i, true), again: "x")).Message);
        Assert.Contains("try again in", (await CreateOwner(c, new GameViewer(99, "Late", 76561190000009999, true))).Message);
        c.Time.Now += TimeSpan.FromMinutes(10);
        Assert.True((await CreateOwner(c, Bob)).Ok);
    }

    [Fact]
    public async Task Wrong_password_proofs_lock_out_by_account_and_steam_id()
    {
        await using var c = await StartAsync();
        Assert.True((await CreateOwner(c, Alice)).Ok);
        string? last = null;
        for (var i = 0; i < 12; i++)
        {
            c.Time.Now += TimeSpan.FromSeconds(11);
            if (i == 6) c.Time.Now += TimeSpan.FromMinutes(10);  // past the window's own limit
            last = (await Submit(c, Alice, "add_account", new() { ["new_name"] = $"try{i}x", ["new_role"] = "admin" }, null,
                new() { ["new_password"] = "another good password", ["your_password"] = "wrong guess " + i })).Message;
        }
        Assert.Contains("Too many attempts", last);
        await Eventually.True(() => Audit(c, "users.create").Any(e => e.TryGetProperty("error", out var er) && er.GetString() == "rate limited"), 5000, "the lockout's audit line");
        NoSecretAnywhere(c, "wrong guess 3");
    }

    // ---- hosted access and the claim (owner, 2026-11-29: any admin may claim before the owner; no audit entry) ------------

    [Fact]
    public async Task A_claim_link_is_shown_only_to_who_asked_sensitive_and_never_logged_or_audited()
    {
        await using var c = await StartAsync(claims: true);
        Assert.True((await CreateOwner(c, Alice)).Ok);
        c.Time.Now += TimeSpan.FromSeconds(11);
        var r = await Submit(c, Alice, "new_claim", null, null, new() { ["owner_password"] = Pw });
        Assert.True(r.Ok, r.Message);
        var link = Assert.Single(c.W.Page(Alice).Rows.OfType<GwLink>(), l => l.Id == "claim");
        Assert.True(link.Sensitive);
        Assert.Equal(c.ClaimsMade.Single().Url, link.Url);
        Assert.DoesNotContain(c.W.Page(Bob).Rows, x => x.Id == "claim");
        Assert.True(c.H.Log.Has("a claim link for mine.kiln.nexus (one use, 15 minutes) went to Alice"), c.H.Log.ToString());
        NoSecretAnywhere(c, "claim-secret");
        Assert.Empty(Audit(c, "core.relay.claim_link").Where(e => e.GetProperty("ok").GetBoolean()));
        c.Time.Now += GameWindow.ClaimLife;
        Assert.DoesNotContain(c.W.Page(Alice).Rows, x => x.Id == "claim");
        // kw-claim-flow: the page says it expired (the owner's Make a new claim link, with the password, is right above)
        var expired = Assert.Single(c.W.Page(Alice).Rows.OfType<GwText>(), x => x.Id == "claim-expired");
        Assert.Equal(("Your claim link for mine.kiln.nexus expired: links work for 15 minutes.", GwStyle.Warning), (expired.Text, expired.Style));
        Assert.DoesNotContain(c.W.Page(Alice).Rows, x => x.Id == "fresh_claim");
        Assert.DoesNotContain(c.W.Page(Bob).Rows, x => x.Id == "claim-expired");
        c.Time.Now += TimeSpan.FromSeconds(11);
        Assert.True((await Submit(c, Alice, "new_claim", null, null, new() { ["owner_password"] = Pw })).Ok);
        Assert.DoesNotContain(c.W.Page(Alice).Rows, x => x.Id == "claim-expired");
        Assert.Single(c.W.Page(Alice).Rows.OfType<GwLink>(), l => l.Id == "claim");
    }

    [Fact]
    public async Task The_chat_answer_says_the_last_link_expired_when_it_brings_a_fresh_one()
    {
        var time = new Kilnwarden.Offline.Auth.ManualTime(DateTimeOffset.UtcNow);
        await using var h = await AuthHarness.StartAsync(kap: false, time: time);
        await Eventually.True(() => h.Host.Endpoints.Count > 0, 5000, "listening");
        var caller = new GameCaller("Alice", Alice.SteamId);
        var first = ConsoleCommands.GameSetup(h.Host, caller);
        Assert.DoesNotContain("expired", first);
        time.Advance(TimeSpan.FromMinutes(5));
        Assert.DoesNotContain("expired", ConsoleCommands.GameSetup(h.Host, caller));   // the last one still works
        time.Advance(ConsoleCommands.GameLinkLife + TimeSpan.FromSeconds(1));
        var again = ConsoleCommands.GameSetup(h.Host, caller);
        Assert.StartsWith("Your last link expired (links from the game work 15 minutes). Here is a fresh one:\n", again);
        Assert.Contains("setup#token=", again);
        Assert.DoesNotContain("expired", ConsoleCommands.GameSetup(h.Host, new GameCaller("Bob", Bob.SteamId)));   // Bob had none
        // and the web page says an expired link expired (where a fresh one comes from is its text)
        var token = System.Text.RegularExpressions.Regex.Match(first, @"setup#token=([A-Za-z0-9_-]{43})").Groups[1].Value;
        using var b = h.NewClient();
        using var res = await b.PostAsync("/api/auth/setup", new { token, name = "owner", password = AuthHarness.Password });
        Assert.Equal(System.Net.HttpStatusCode.Unauthorized, res.StatusCode);
        Assert.Contains("setup_link_expired", await res.Content.ReadAsStringAsync());
        Assert.False(h.Auth.OwnerExists);
    }

    // ---- the chat command ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task The_chat_answer_points_to_the_window_first_on_a_game_that_shows_it()
    {
        await using var c = await StartAsync();
        await Eventually.True(() => c.H.Host.Endpoints.Count > 0, 5000, "listening");
        var with = ConsoleCommands.GameSetup(c.H.Host, new GameCaller("Alice", Alice.SteamId), window: true);
        Assert.StartsWith("Kilnwarden: open Kiln menu > Server > Kilnwarden", with);
        c.Time.Now += TimeSpan.FromMinutes(1);
        var without = ConsoleCommands.GameSetup(c.H.Host, new GameCaller("Bob", Bob.SteamId));
        Assert.DoesNotContain("Kiln menu > Server", without);
        Assert.Contains("setup#token=", without);  // 0.1.5's answer, unchanged
    }
}

/// <summary>Owner's answer 1 (2026-11-29) on a panel with hosted access in the build (the setup component, the stand-in
/// relay, the in-memory ACME CA), wired as the mod wires the window: before the owner exists any game admin sets up hosted
/// access from the window and gets the claim link (Sensitive, theirs alone), the claim leaves no audit entry, and
/// settings.json gameSetup false still withdraws it all.</summary>
[Collection("setup")]
public sealed class GameWindowHostedTests
{
    private static readonly GameViewer Alice = new(1, "Alice", 76561190000000001, IsAdmin: true);
    private static readonly GameViewer Bob = new(2, "Bob", 76561190000000002, IsAdmin: true);
    private static readonly AcmePolling Fast = new(TimeSpan.FromMilliseconds(20), 50, TimeSpan.FromSeconds(10));

    [Fact]
    public async Task Before_the_owner_any_admin_sets_up_hosted_access_and_claims_with_no_audit_entry_and_gameSetup_false_withdraws_it()
    {
        AcmeManager? m = null;
        using var ca = new MockAcmeIssuer(() => m?.Responder?.Port ?? 0);
        var relay = new FakeRelay();
        var setup = new SetupComponent(new SetupOptions { Probe = new SelfProbe { Connect = (_, _, _) => throw new SocketException((int)SocketError.ConnectionRefused) }, ProbeEvery = TimeSpan.FromMilliseconds(200) });
        await using var h = await LaneHost.StartAsync(() =>
        [
            new AcmeComponent(new AcmeOptions { Time = TimeProvider.System, Http = new HttpMessageInvoker(ca, disposeHandler: false), Polling = Fast, FirstCheck = TimeSpan.FromHours(1), Period = TimeSpan.FromHours(1) }),
            relay, setup,
        ], (h, s) =>
        {
            s.Tls.Mode = TlsMode.SelfSigned;
            s.Tls.Engine = TlsEngine.SslStream;
            h.Data.WriteJson("relay.json", new RelaySettings { Enabled = false, Origin = MockAcmeIssuer.Relay });
            h.Data.WriteJson("acme.json", new AcmeSettings { Directory = MockAcmeIssuer.Directory, Dns01PropagationSeconds = 5 });
        });
        m = h.Host.Services.Get<AcmeManager>();
        var off = false;
        // the deps exactly as GameWindowHost.Start gives them
        var w = new GameWindow(new GameWindowDeps
        {
            Auth = () => h.Auth,
            Settings = () => off ? new ServerSettings { GameSetup = false } : h.Host.Settings.Current,
            Setup = () => h.Host.Services.TryGet<SetupComponent>(),
            Claims = () => h.Host.Services.TryGet<RelayClaims>(),
            HostedWindow = () => h.Host.Services.TryGet<HostedSetupWindow>(),
            HostedHost = () => h.Host.Services.TryGet<RelayStatus>()?.Describe() is { Enabled: true, Host.Length: > 0 } r ? r.Host : null,
            Endpoints = () => h.Host.Endpoints,
            Log = h.Log,
        });
        Task<GwReply> Hosted(GameViewer v, string name) =>
            w.SubmitAsync(new GwSubmit(v, "setup_hosted", r => r == "panel_name" ? name : null, _ => null, _ => null)).AsTask();

        Assert.False(h.Auth.OwnerExists);
        Assert.True(w.Visible(Bob));  // Bob is a game admin, not the owner: the owner does not exist yet
        var r = await Hosted(Bob, "alpha");
        Assert.True(r.Ok, r.Message);
        Assert.Contains("alpha.kiln.nexus", r.Message);
        Assert.True(h.Data.ReadJson<RelaySettings>("relay.json")!.Enabled);
        Assert.Equal("alpha.kiln.nexus", h.Data.ReadJson<RelaySettings>("relay.json")!.Host);
        // the claim link: on Bob's page only, Sensitive (sealed to his game's key on the wire, masked until Show)
        var claim = Assert.Single(w.Page(Bob).Rows.OfType<GwLink>(), l => l.Id == "claim");
        Assert.True(claim.Sensitive);
        Assert.StartsWith("https://claim.kiln.nexus/claim?v=1&host=alpha.kiln.nexus&", claim.Url);
        Assert.Equal(1, relay.Claims);
        Assert.DoesNotContain(w.Page(Alice).Rows, x => x.Id == "claim");
        // no audit entry for the claim (owner: "no audit needed"); hosted access itself is audited, source game; neither
        // the audit log nor kiln.log holds the link
        var audit = h.Auth.Audit.Read(500).ToList();
        Assert.DoesNotContain(audit, e => e.GetProperty("op").GetString() == "core.relay.claim_link");
        await Eventually.True(() => h.Auth.Audit.Read(500).Any(e => e.GetProperty("op").GetString() == "setup.hosted" && e.GetProperty("ok").GetBoolean()), 5000, "setup.hosted");
        var hosted = h.Auth.Audit.Read(500).First(e => e.GetProperty("op").GetString() == "setup.hosted").GetProperty("args");
        Assert.Equal(("game", "Bob"), (hosted.GetProperty("source").GetString(), hosted.GetProperty("player").GetString()));
        Assert.DoesNotContain("claim?v=1", string.Join("\n", h.Auth.Audit.Read(500).Select(e => e.GetRawText())));
        Assert.DoesNotContain("claim?v=1", h.Log.ToString());
        Assert.True(h.Log.Has("a claim link for alpha.kiln.nexus (one use, 15 minutes) went to Bob"), h.Log.ToString());

        // settings.json gameSetup false: no window, no submit, no claim link on any page
        off = true;
        Assert.False(w.Visible(Bob));
        Assert.False(w.Visible(Alice));
        Assert.DoesNotContain(w.Page(Bob).Rows, x => x is GwLink or GwButton or GwField);
        Assert.False((await Hosted(Alice, "bravo")).Ok);
        Assert.Equal("alpha.kiln.nexus", h.Data.ReadJson<RelaySettings>("relay.json")!.Host);
        Assert.Equal(1, relay.Claims);
    }

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    /// <summary>kw-claim-flow (JaceTheGrayOne's report): after Set up hosted access the relay link is tried at once. A name
    /// this server holds already is used with no claim link; one moving here is said so; only an unclaimed one gets a link.
    /// The name this server held once is offered as "Use it"; an expired link says so with a button for a fresh one.</summary>
    [Fact]
    public async Task A_name_this_server_holds_is_used_without_a_claim_offered_as_use_it_and_an_expired_link_gets_a_fresh_one()
    {
        AcmeManager? m = null;
        using var ca = new MockAcmeIssuer(() => m?.Responder?.Port ?? 0);
        var relay = new FakeRelay();
        var setup = new SetupComponent(new SetupOptions { Probe = new SelfProbe { Connect = (_, _, _) => throw new SocketException((int)SocketError.ConnectionRefused) }, ProbeEvery = TimeSpan.FromMilliseconds(200) });
        await using var h = await LaneHost.StartAsync(() =>
        [
            new AcmeComponent(new AcmeOptions { Time = TimeProvider.System, Http = new HttpMessageInvoker(ca, disposeHandler: false), Polling = Fast, FirstCheck = TimeSpan.FromHours(1), Period = TimeSpan.FromHours(1) }),
            relay, setup,
        ], (h, s) =>
        {
            s.Tls.Mode = TlsMode.SelfSigned;
            s.Tls.Engine = TlsEngine.SslStream;
            h.Data.WriteJson("relay.json", new RelaySettings { Enabled = false, Origin = MockAcmeIssuer.Relay });
            h.Data.WriteJson("acme.json", new AcmeSettings { Directory = MockAcmeIssuer.Directory, Dns01PropagationSeconds = 5 });
        });
        m = h.Host.Services.Get<AcmeManager>();
        var clock = new Clock();
        var w = new GameWindow(new GameWindowDeps
        {
            Auth = () => h.Auth,
            Settings = () => h.Host.Settings.Current,
            Setup = () => h.Host.Services.TryGet<SetupComponent>(),
            Claims = () => h.Host.Services.TryGet<RelayClaims>(),
            HostedWindow = () => h.Host.Services.TryGet<HostedSetupWindow>(),
            HostedHost = () => h.Host.Services.TryGet<RelayStatus>()?.Describe() is { Enabled: true, Host.Length: > 0 } r ? r.Host : null,
            Endpoints = () => h.Host.Endpoints,
            Log = h.Log,
            Time = clock,
        });
        Task<GwReply> Press(GameViewer v, string button, string? name = null)
        {
            clock.Now += TimeSpan.FromSeconds(11);   // the window's 10 s between actions
            return w.SubmitAsync(new GwSubmit(v, button, r => r == "panel_name" ? name : null, _ => null, _ => null)).AsTask();
        }

        // the relay says this key holds the name: used as it is, no claim link
        relay.Held = RelayClaims.Mine;
        var r = await Press(Bob, "setup_hosted", "alpha");
        Assert.True(r.Ok, r.Message);
        Assert.Equal("Hosted access is set up for alpha.kiln.nexus: the relay confirmed this server already holds it. There is nothing to claim.", r.Message);
        Assert.Equal((0, 1), (relay.Claims, relay.HeldAsks));
        Assert.DoesNotContain(w.Page(Bob).Rows, x => x.Id == "claim");
        Assert.True(h.Log.Has("alpha.kiln.nexus is already this server's name: no claim needed"), h.Log.ToString());
        // moving here after its 24 hours: said so, no link
        relay.Held = RelayClaims.Moving;
        r = await Press(Bob, "setup_hosted", "bravo");
        Assert.Contains("moves to this server once its 24 hours are up", r.Message);
        Assert.Equal(0, relay.Claims);
        // not this key's: the claim link, as before
        relay.Held = RelayClaims.Unclaimed;
        r = await Press(Bob, "setup_hosted", "gamma");
        Assert.Equal("Hosted access is set up for gamma.kiln.nexus. Claim the name with the link below.", r.Message);
        Assert.Equal(1, relay.Claims);
        Assert.Single(w.Page(Bob).Rows.OfType<GwLink>(), l => l.Id == "claim");

        // the link expires unused: the page says so, with a fresh one in one step (no owner yet: no proof needed)
        clock.Now += GameWindow.ClaimLife;
        var page = w.Page(Bob);
        Assert.DoesNotContain(page.Rows, x => x.Id == "claim");
        Assert.Contains(page.Rows, x => x is GwText { Id: "claim-expired", Style: GwStyle.Warning } t && t.Text.Contains("gamma.kiln.nexus"));
        Assert.Contains(page.Rows, x => x is GwButton { Id: "fresh_claim", Sends.Count: 0 });
        Assert.DoesNotContain(w.Page(Alice).Rows, x => x.Id == "claim-expired");   // Bob's alone
        r = await Press(Bob, "fresh_claim");
        Assert.True(r.Ok, r.Message);
        Assert.Equal(2, relay.Claims);
        Assert.Single(w.Page(Bob).Rows.OfType<GwLink>(), l => l.Id == "claim");
        Assert.DoesNotContain(w.Page(Bob).Rows, x => x.Id == "claim-expired");

        // the claim went through: the link came up for gamma (setup.json remembers it); then another name is typed. The
        // name this server holds is offered as "Use it", which needs no claim even when the relay gives no answer
        relay.Set("connected");
        await Eventually.True(() => setup.Progress.ClaimedHost == "gamma.kiln.nexus", 5000, "setup.json's claimed host");
        relay.Set("error", "unclaimed");
        r = await Press(Bob, "setup_hosted", "delta");
        Assert.Equal(3, relay.Claims);
        var use = Assert.Single(w.Page(Bob).Rows.OfType<GwButton>(), b => b.Id == "use_hosted");
        Assert.Equal(("Use gamma.kiln.nexus (previously used)", 0), (use.Label, use.Sends.Count));
        relay.Held = RelayClaims.Unknown;
        r = await Press(Bob, "use_hosted");
        Assert.True(r.Ok, r.Message);
        Assert.Contains("This server used the name before", r.Message);
        Assert.Equal("gamma.kiln.nexus", h.Data.ReadJson<RelaySettings>("relay.json")!.Host);
        Assert.Equal(3, relay.Claims);
        Assert.DoesNotContain(w.Page(Bob).Rows, x => x.Id is "use_hosted" or "claim");

        // An owner can be created while the setup request is waiting for the relay.
        var checkedName = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var outcome = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        relay.HoldCheck = _ => { checkedName.TrySetResult(); return outcome.Task; };
        var pending = Press(Alice, "setup_hosted", "echo");
        try
        {
            await checkedName.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await h.AccountAsync("boss", BuiltinRoles.Owner);
        }
        finally { outcome.TrySetResult(RelayClaims.Unclaimed); }
        Assert.False((await pending).Ok);
        Assert.Equal(3, relay.Claims);
    }
}

