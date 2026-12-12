// SPDX-License-Identifier: MIT
// 0.1.5 (JaceTheGrayOne on Nexus Mods): "/kilnwarden setup" in the game, for a player with the server's admin rights
// (Kiln checks them: Mod/GameSetupModTests). Here the panel's side: the answer, its link, the limits and the audit.
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kilnwarden.Auth;
using Kilnwarden.Hosting;
using Kilnwarden.Offline.Support;
using Kilnwarden.Setup;

namespace Kilnwarden.Offline.Setup;

public sealed class GameSetupTests
{
    private static readonly GameCaller Alice = new("Alice", 76561190000000001), Bob = new("Bob", 76561190000000002);

    private static string Token(string text) => Regex.Match(text, @"setup#token=([A-Za-z0-9_-]{43})").Groups[1].Value;

    private static async Task<AuthHarness> StartAsync(TimeProvider? time = null)
    {
        var h = await AuthHarness.StartAsync(kap: false, time: time);
        await Eventually.True(() => h.Host.Endpoints.Count > 0, 5000, "listening");
        return h;
    }

    private static async Task<HttpResponseMessage> CreateOwner(AuthHarness h, string token, string name = "owner")
    {
        using var b = h.NewClient();
        return await b.PostAsync("/api/auth/setup", new { token, name, password = AuthHarness.Password });
    }

    /// <summary>A file the panel may still have open (the audit log's writer), read without getting in its way.</summary>
    private static string ReadShared(string path)
    {
        try
        {
            using var s = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var r = new StreamReader(s);
            return r.ReadToEnd();
        }
        catch (IOException)
        {
            return "";
        }
    }

    private static IEnumerable<JsonElement> GameEntries(AuthHarness h) => h.Auth.Audit.Read(100).Where(e =>
        e.GetProperty("op").GetString() == "auth.setup_link" && e.TryGetProperty("args", out var a) && a.GetProperty("via").GetString() is "game" or "game-hosted");

    [Fact]
    public async Task An_admin_gets_a_link_of_their_own_that_works_once_and_never_reaches_a_log()
    {
        await using var h = await StartAsync();
        var answer = ConsoleCommands.GameSetup(h.Host, Alice);
        var lines = answer.Split('\n');
        Assert.Equal("Kilnwarden: open this link in a browser on the server's own computer to create your owner account. It works once, for 15 minutes:", lines[0]);
        var token = Token(answer);
        Assert.Equal(43, token.Length);
        Assert.Equal($"http://127.0.0.1:{h.Port}/setup#token={token}", lines[1]);   // on a line of its own, to type into a browser
        Assert.StartsWith("A rented server? Set up hosted access first: upload a text file kiln/control/console/setup.txt holding kilnwarden setup hosted", lines[2]);

        // kiln.log says who got one, never the link; the audit log says who asked, never the token
        Assert.True(h.Log.Has("a setup link (one use, 15 minutes) went to Alice (Steam 76561190000000001) in the game, in a chat line to that player alone"),
            h.Log.ToString());
        Assert.DoesNotContain(token, h.Log.ToString());
        await Eventually.True(() => GameEntries(h).Any(e => e.GetProperty("ok").GetBoolean()), 5000, "the audit entry (written in the background)");
        var entry = GameEntries(h).First(e => e.GetProperty("ok").GetBoolean());
        Assert.Equal(("Alice", "Alice", "76561190000000001"),
            (entry.GetProperty("userName").GetString(), entry.GetProperty("args").GetProperty("player").GetString(), entry.GetProperty("args").GetProperty("steamId").GetString()));
        Assert.DoesNotContain(h.Auth.Audit.Read(100), e => e.GetRawText().Contains(token, StringComparison.Ordinal));
        foreach (var file in Directory.EnumerateFiles(h.DataDir, "*", SearchOption.AllDirectories))
            Assert.DoesNotContain(token, ReadShared(file));   // not in any file the panel writes (only the token's hash is kept, in memory)

        // one use: the owner, then nothing more
        Assert.Equal(HttpStatusCode.OK, (await CreateOwner(h, token)).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await CreateOwner(h, token, "second")).StatusCode);
        Assert.Single(h.Auth.Accounts.All);
    }

    [Fact]
    public async Task The_game_link_stops_working_after_15_minutes()
    {
        var time = new Kilnwarden.Offline.Auth.ManualTime(DateTimeOffset.UtcNow);
        await using var h = await StartAsync(time);
        var old = Token(ConsoleCommands.GameSetup(h.Host, Alice));
        time.Advance(TimeSpan.FromMinutes(14));
        var fresh = Token(ConsoleCommands.GameSetup(h.Host, Bob));
        time.Advance(TimeSpan.FromMinutes(1) + TimeSpan.FromSeconds(1));
        Assert.Equal(HttpStatusCode.Unauthorized, (await CreateOwner(h, old)).StatusCode);   // 15 minutes and a second old
        Assert.False(h.Auth.OwnerExists);
        Assert.Equal(HttpStatusCode.OK, (await CreateOwner(h, fresh)).StatusCode);
    }

    [Fact]
    public async Task Once_the_owner_exists_there_is_no_link_only_the_panels_way_in()
    {
        await using var h = await StartAsync();
        await h.AccountAsync("owner", BuiltinRoles.Owner);
        Assert.True(h.Auth.OwnerExists);
        var answer = ConsoleCommands.GameSetup(h.Host, Alice);
        Assert.Equal("Kilnwarden is set up: it has an owner account, so it makes no more setup links. For an account of your own, ask the owner to add " +
                     "you in the panel (Users and roles > New account), or to switch on Discord sign-in for helpers. " + SetupTexts.OwnerLostPassword, answer);
        Assert.DoesNotContain("token=", answer);
        await Eventually.True(() => GameEntries(h).Any(e => e.TryGetProperty("error", out var x) && x.GetString() == "owner_exists"), 5000, "the refusal, audited");
        // asked again at once: the same answer (no link to limit), each one audited
        Assert.Equal(answer, ConsoleCommands.GameSetup(h.Host, Alice));
        Assert.False(h.Log.Has("went to Alice"));
    }

    [Fact]
    public async Task Asking_again_waits_30_seconds_per_player_and_10_asks_every_10_minutes_in_all()
    {
        var time = new Kilnwarden.Offline.Auth.ManualTime(DateTimeOffset.UtcNow);
        await using var h = await StartAsync(time);
        Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, Alice)).Length);
        Assert.Equal("Wait 30 seconds, then type /kilnwarden setup again.", ConsoleCommands.GameSetup(h.Host, Alice));
        time.Advance(TimeSpan.FromSeconds(20));
        Assert.Equal("Wait 10 seconds, then type /kilnwarden setup again.", ConsoleCommands.GameSetup(h.Host, Alice));
        Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, Bob)).Length);   // Alice's wait is hers alone
        time.Advance(TimeSpan.FromSeconds(10));
        Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, Alice)).Length);
        // three asks so far: seven more players fill the ten minutes
        for (var i = 0; i < 7; i++) Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, new GameCaller($"P{i}", 76561190000000100 + (ulong)i))).Length);
        var late = new GameCaller("Late", 0);   // no Steam id: limited by name
        Assert.Equal("Wait 570 seconds, then type /kilnwarden setup again.", ConsoleCommands.GameSetup(h.Host, late));
        time.Advance(TimeSpan.FromMinutes(10));
        Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, late)).Length);
        await Eventually.True(() => GameEntries(h).Count(e => e.TryGetProperty("error", out var x) && x.GetString() == "rate_limited") == 3, 5000,
            "the refusals, audited");
        Assert.Contains(GameEntries(h), e => e.GetProperty("userName").GetString() == "Late" && !e.GetProperty("args").TryGetProperty("steamId", out _));
        Assert.True(h.Log.Has("went to Late in the game"), h.Log.ToString());
    }

    [Fact]
    public async Task A_players_name_cannot_forge_a_log_line()
    {
        await using var h = await StartAsync();
        Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, new GameCaller("Eve\nKilnwarden: owner account 'eve' created", 76561190000000003))).Length);
        Assert.True(h.Log.Has("went to Eve?Kilnwarden: owner account 'eve' created (Steam 76561190000000003) in the game"), h.Log.ToString());
        Assert.DoesNotContain(h.Log.Lines, l => l.Contains('\n'));
    }

    [Fact]
    public async Task Before_the_panel_runs_the_game_hears_so()
    {
        Assert.DoesNotContain("token=", ConsoleCommands.GameSetup(null, Alice));   // "not running" (or the old copy's notice)
        await using var h = await StartAsync();
        Assert.Equal(43, Token(ConsoleCommands.GameSetup(h.Host, Alice)).Length);
    }

    [Fact]
    public void The_hosted_checklist_in_the_game_names_the_game_command_and_the_games_15_minutes()
    {
        SetupStep[] waiting = [new("connected", "done"), new("claimed", "todo", Note: "claim"), new("secure", "todo"), new("ready", "todo")];
        var claim = SetupTexts.HostedProgress("alpha.kiln.nexus", waiting, null, game: true, minutes: 15);
        Assert.Contains("[ ] Name claimed (alpha.kiln.nexus): waiting for your claim", claim);
        Assert.EndsWith("Next: open the claim link and sign in with Discord. No link, or it expired? Open Kiln menu > Server > Kilnwarden in the game for a " +
                        "fresh one in one step, or run kilnwarden setup hosted alpha in the server console (or upload it as kiln/control/console/setup.txt).", claim);
        SetupStep[] secure = [new("connected", "done"), new("claimed", "done"), new("secure", "working"), new("ready", "todo")];
        Assert.EndsWith("Next: wait about a minute, then type /kilnwarden setup again.", SetupTexts.HostedProgress("alpha.kiln.nexus", secure, null, game: true, minutes: 15));
        var ready = SetupTexts.HostedProgress("alpha.kiln.nexus", secure, "https://alpha.kiln.nexus/setup#token=T", game: true, minutes: 15);
        Assert.Equal("Ready. Open this link to create your owner account (it works once, for 15 minutes):\nhttps://alpha.kiln.nexus/setup#token=T\n" +
                     "Then bookmark https://alpha.kiln.nexus/", ready);
        // the console's own texts are as before
        Assert.Equal("Ready. Open this link to create your owner account (it works once, for 30 minutes): https://alpha.kiln.nexus/setup#token=T\n" +
                     "Then bookmark https://alpha.kiln.nexus/", SetupTexts.HostedProgress("alpha.kiln.nexus", secure, "https://alpha.kiln.nexus/setup#token=T"));
        Assert.EndsWith("Next: wait about a minute, then type kilnwarden setup again.", SetupTexts.HostedProgress("alpha.kiln.nexus", secure, null));
    }
}
