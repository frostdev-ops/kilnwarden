// SPDX-License-Identifier: MIT
// A sole owner who lost the password (peter, #support, 2026-12-11): signed in with Discord, but every way to a usable
// password asks for the old one. These tests pin the manual way out (accounts.json edited over FTP while the server is
// stopped) and the server-side reset (kilnwarden owner reset: a one-time code from the server console or a console file).
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kilnwarden.Auth;
using Kilnwarden.Hosting;
using Kilnwarden.Offline.Support;

namespace Kilnwarden.Offline.Auth;

public sealed class OwnerRecoveryTests
{
    private const string NewPw = "a brand new owner password";
    private const string DiscordId = "123456789012345678";
    private static readonly GameCaller Peter = new("peter", 76561190000000042);

    /// <summary>The manual workaround: with the server stopped, "disabled": false becomes true on the owner's entry in
    /// accounts.json. The panel then starts with no enabled owner, so the in-game window (or a setup link) creates the
    /// owner again; typing the same name sets that account's new password and keeps its Discord link.</summary>
    [Fact]
    public async Task Disabling_the_sole_owner_in_the_file_lets_the_game_window_set_a_new_password_on_the_same_account()
    {
        using var root = new TempDir();
        string id;
        await using (var h = await AuthHarness.StartAsync(kap: false, root: root))
        {
            var peter = await h.AccountAsync("peter", BuiltinRoles.Owner);
            h.Auth.Accounts.LinkIfFree(peter.Id, "discord", DiscordId);
            await h.AccountAsync("helper", BuiltinRoles.Viewer);
            id = peter.Id;
        }
        var file = Path.Combine(root.Path, "kiln", "data", Product.ModId, AccountStore.File);
        var text = File.ReadAllText(file);
        // the edit a player makes in a text editor: the owner's entry only (it is the first account in the file)
        var at = text.IndexOf("\"disabled\": false", StringComparison.Ordinal);
        Assert.True(at > 0, text);
        Assert.True(at < text.IndexOf("\"helper\"", StringComparison.Ordinal));
        File.WriteAllText(file, text[..at] + "\"disabled\": true" + text[(at + "\"disabled\": false".Length)..]);

        await using var again = await AuthHarness.StartAsync(kap: false, root: root);
        Assert.False(again.Auth.OwnerExists);
        var r = await again.Auth.CreateOwnerFromGameAsync(Peter, "peter", Encoding.UTF8.GetBytes(NewPw), false, CancellationToken.None);
        Assert.NotNull(r.Owner);
        Assert.Equal(id, r.Owner!.Id);
        var after = again.Auth.Accounts.Find(id)!;
        Assert.False(after.Disabled);
        Assert.True(after.IsOwner);
        Assert.Equal(DiscordId, after.Links["discord"]);
        Assert.Equal(2, again.Auth.Accounts.All.Count);
        using var browser = again.NewClient();
        Assert.Equal(System.Net.HttpStatusCode.OK, (await browser.SignInAsync("peter", NewPw)).StatusCode);
    }

    // ------------------------------------------------------------------------------------------------ kilnwarden owner reset

    private static async Task<AuthHarness> Start(TimeProvider? time = null)
    {
        var h = await AuthHarness.StartAsync(kap: false, time: time);
        await Eventually.True(() => h.Host.Endpoints.Count > 0, 5000, "listening");   // the answer's links name where it listens
        return h;
    }

    private static string Code(string answer) => Regex.Match(answer, @"/reset#code=([A-Za-z0-9_-]{43})").Groups[1].Value;

    /// <summary>The console file's line (a .txt uploaded over FTP), as ConsoleFolder runs it.</summary>
    private static string Reset(AuthHarness h, string name)
    {
        var a = ConsoleCommands.RunLine(h.Host, "kilnwarden owner reset " + name);
        Assert.NotNull(a);
        Assert.True(a!.Ok, a.Error);
        return string.Join("\n", a.Output);
    }

    private static async Task<HttpResponseMessage> Redeem(AuthHarness h, string code, string password = NewPw)
    {
        using var b = h.NewClient();
        return await b.PostAsync("/api/auth/owner-reset", new { code, password });
    }

    private static async Task<string?> ErrorCode(HttpResponseMessage r) =>
        JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.TryGetProperty("error", out var e) && e.ValueKind == JsonValueKind.Object
            && e.TryGetProperty("code", out var c) ? c.GetString() : await r.Content.ReadAsStringAsync();

    private static async Task<List<JsonElement>> Entries(AuthHarness h, string op, int count)
    {
        List<JsonElement> found = [];
        await Eventually.True(() => (found = [.. h.Auth.Audit.Read(1000, opPrefix: op).Where(e => e.GetProperty("op").GetString() == op)]).Count >= count,
            5000, $"{count} audit entries {op}");
        return found;
    }

    [Fact]
    public async Task The_sole_owner_gets_a_new_password_from_a_console_code_that_works_once()
    {
        await using var h = await Start();
        var peter = await h.AccountAsync("peter", BuiltinRoles.Owner);
        h.Auth.Accounts.LinkIfFree(peter.Id, "discord", DiscordId);
        using var before = h.NewClient();
        Assert.Equal(HttpStatusCode.OK, (await before.SignInAsync("peter")).StatusCode);

        var answer = Reset(h, "peter");
        var code = Code(answer);
        Assert.True(code.Length == 43, answer);
        Assert.Contains("owner account 'peter'", answer);
        Assert.Contains("works once, for 15 minutes", answer);
        Assert.Contains($"paste this code: {code}", answer);
        // the code is never in kiln.log, which says only that one was made
        Assert.DoesNotContain(code, h.Log.ToString());
        Assert.True(h.Log.Has("made a one-time code to set a new password for the owner account 'peter'"), h.Log.ToString());
        // nothing changed yet: the old password still works, the code alone does nothing
        Assert.Equal(PasswordHashOf(h, peter.Id), peter.PasswordHash);

        // a password the rules refuse keeps the code
        var weak = await Redeem(h, code, "short");
        Assert.Equal((HttpStatusCode)422, weak.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Redeem(h, code)).StatusCode);

        // the new password signs in, the old one no longer does, every old session ended, the Discord link stays
        using var after = h.NewClient();
        Assert.Equal(HttpStatusCode.OK, (await after.SignInAsync("peter", NewPw)).StatusCode);
        using (var old = h.NewClient()) Assert.Equal(HttpStatusCode.Unauthorized, (await old.SignInAsync("peter")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await before.GetAsync("/api/auth/me")).StatusCode);
        var now = h.Auth.Accounts.Find(peter.Id)!;
        Assert.Equal(DiscordId, now.Links["discord"]);
        Assert.True(now.IsOwner);
        Assert.False(now.Disabled);
        Assert.False(now.MustChangePassword);

        // single use: the same code again is refused, and so is a made-up one
        var again = await Redeem(h, code, NewPw + " two");
        Assert.Equal(HttpStatusCode.Unauthorized, again.StatusCode);
        Assert.Equal("invalid_reset_code", await ErrorCode(again));
        Assert.Equal("invalid_reset_code", await ErrorCode(await Redeem(h, new string('A', 43))));
        using (var c2 = h.NewClient()) Assert.Equal(HttpStatusCode.OK, (await c2.SignInAsync("peter", NewPw)).StatusCode);

        // the audit log: the code made (source: the console file), the reset done, the refusals; never the code
        var made = Assert.Single(await Entries(h, "auth.owner_reset_code", 1));
        Assert.True(made.GetProperty("ok").GetBoolean());
        Assert.Equal(peter.Id, made.GetProperty("user").GetString());
        Assert.Equal("console file", made.GetProperty("args").GetProperty("source").GetString());
        var resets = await Entries(h, "auth.owner_reset", 3);
        Assert.Single(resets, e => e.GetProperty("ok").GetBoolean() && e.GetProperty("user").GetString() == peter.Id);
        Assert.Equal(2, resets.Count(e => !e.GetProperty("ok").GetBoolean()));
        Assert.DoesNotContain(code, string.Join("\n", h.Auth.Audit.Read(1000).Select(e => e.GetRawText())));
        Assert.True(h.Log.Has("the owner account 'peter' got a new password with a reset code from the server console (console file)"), h.Log.ToString());
    }

    private static string PasswordHashOf(AuthHarness h, string id) => h.Auth.Accounts.Find(id)!.PasswordHash;

    [Fact]
    public async Task A_code_expires_after_15_minutes_and_a_newer_code_replaces_the_last()
    {
        var time = new ManualTime(DateTimeOffset.UtcNow);
        await using var h = await Start(time);
        var peter = await h.AccountAsync("peter", BuiltinRoles.Owner);

        var first = Code(Reset(h, "peter"));
        time.Advance(AuthService.OwnerResetLifetime + TimeSpan.FromSeconds(1));
        var late = await Redeem(h, first);
        Assert.Equal(HttpStatusCode.Unauthorized, late.StatusCode);
        Assert.Equal("reset_code_expired", await ErrorCode(late));
        Assert.Equal("invalid_reset_code", await ErrorCode(await Redeem(h, first)));   // gone for good once seen expired

        var second = Code(Reset(h, "peter"));
        var third = Code(Reset(h, "peter"));
        Assert.Equal("invalid_reset_code", await ErrorCode(await Redeem(h, second)));   // only the newest one works
        time.Advance(AuthService.OwnerResetLifetime - TimeSpan.FromSeconds(5));
        Assert.Equal(HttpStatusCode.OK, (await Redeem(h, third)).StatusCode);
        Assert.NotEqual(peter.PasswordHash, PasswordHashOf(h, peter.Id));
    }

    [Fact]
    public async Task A_code_stops_working_when_the_password_changed_since_it_was_made()
    {
        await using var h = await Start();
        var peter = await h.AccountAsync("peter", BuiltinRoles.Owner);
        var code = Code(Reset(h, "peter"));
        h.Auth.Accounts.Update(peter.Id, x => x with { CredentialStamp = x.CredentialStamp + 1 });   // the password changed in the panel
        Assert.Equal("invalid_reset_code", await ErrorCode(await Redeem(h, code)));
    }

    /// <summary>Review: two /reset posts with the same code at once (both past the first look while the password hashes):
    /// exactly one sets its password, the other is refused and the password is the winner's.</summary>
    [Fact]
    public async Task Two_posts_racing_with_one_code_set_one_password()
    {
        await using var h = await Start();
        await h.AccountAsync("peter", BuiltinRoles.Owner);
        var code = Code(Reset(h, "peter"));
        var posts = await Task.WhenAll(Redeem(h, code, NewPw + " one"), Redeem(h, code, NewPw + " two"));
        Assert.Single(posts, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(posts, r => r.StatusCode == HttpStatusCode.Unauthorized);
        var won = posts[0].StatusCode == HttpStatusCode.OK ? " one" : " two";
        using var c = h.NewClient();
        Assert.Equal(HttpStatusCode.OK, (await c.SignInAsync("peter", NewPw + won)).StatusCode);
    }

    [Fact]
    public async Task Only_an_enabled_owner_account_gets_a_code()
    {
        await using var h = await Start();
        await h.AccountAsync("peter", BuiltinRoles.Owner);
        await h.AccountAsync("helper", BuiltinRoles.Admin);
        var off = await h.AccountAsync("oldowner", BuiltinRoles.Owner);
        h.Auth.Accounts.Update(off.Id, x => x with { Disabled = true });

        var helper = Reset(h, "helper");
        Assert.StartsWith("No reset code: no owner account named 'helper' (owner accounts: peter)", helper);
        Assert.Empty(Code(helper));
        Assert.StartsWith("No reset code: name the owner account: kilnwarden owner reset <name> (owner accounts: peter)", Reset(h, ""));
        Assert.StartsWith("No reset code: the account 'oldowner' is switched off", Reset(h, "oldowner"));
        Assert.StartsWith("No reset code: no owner account named 'nobody'", Reset(h, "nobody"));
        var refused = await Entries(h, "auth.owner_reset_code", 4);
        Assert.All(refused, e => Assert.False(e.GetProperty("ok").GetBoolean()));

        // the console file's other shapes are refused like Kiln's parser would
        var bad = ConsoleCommands.RunLine(h.Host, "kilnwarden owner nope peter")!;
        Assert.Equal((false, true, "expected kilnwarden owner reset <name>"), (bad.Ok, bad.ParseError, bad.Error));
        Assert.True(ConsoleCommands.RunLine(h.Host, "kilnwarden owner reset peter extra")!.ParseError);
    }

    [Fact]
    public void The_game_and_the_console_say_where_an_owner_gets_a_new_password()
    {
        Assert.Contains("kilnwarden owner reset <name>", Kilnwarden.Setup.SetupTexts.OwnerLostPassword);
        Assert.Contains("kiln/control/console", Kilnwarden.Setup.SetupTexts.OwnerResetConsoleOnly);
        // no address to link to yet: the code alone, without a dangling "Or"
        var noLinks = Kilnwarden.Setup.SetupTexts.OwnerReset("peter", [], "CODE", 15, false);
        Assert.Contains("Open /reset on the panel and paste this code: CODE", noLinks);
        Assert.DoesNotContain(noLinks, l => l.StartsWith("Or", StringComparison.Ordinal));
    }
}
