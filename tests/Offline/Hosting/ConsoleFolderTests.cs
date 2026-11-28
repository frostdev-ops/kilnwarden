// SPDX-License-Identifier: MIT
// 0.1.5 (JaceTheGrayOne on Nexus Mods): rented game servers refuse .cmd uploads (an executable there) and give no console,
// so Kilnwarden reads kiln/control/console/<name>.txt itself: the same lines and the same answer as a .cmd file.
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kilnwarden.Hosting;
using Kilnwarden.Offline.Support;
using Kilnwarden.Relay;
using Kilnwarden.Setup;

namespace Kilnwarden.Offline.Hosting;

public sealed class ConsoleFolderTests
{
    private static string Token(string text) => Regex.Match(text, @"setup#token=([A-Za-z0-9_-]{43})").Groups[1].Value;

    private static string Output(JsonNode doc, int i = 0) =>
        string.Join("\n", doc["results"]![i]!["output"]!.AsArray().Select(o => o!.GetValue<string>()));

    private static JsonNode Result(string dir, string name) => JsonNode.Parse(File.ReadAllText(Path.Combine(dir, name + ".result.json")))!;

    /// <summary>The panel with the setup and relay components (the console's commands), and a reader of its console
    /// folder that reads a file at its first look unless <paramref name="settle"/> says otherwise.</summary>
    private static async Task<(AuthHarness H, ConsoleFolder Folder, string Dir)> StartAsync(TimeProvider? time = null, TimeSpan? settle = null)
    {
        var h = await AuthHarness.StartAsync(kap: false, extra: [new RelayComponent(), new SetupComponent()]);
        await Eventually.True(() => h.Host.Endpoints.Count > 0, 5000, "listening");
        var dir = WebAdminEnvironment.ConsoleDirectoryOf(h.DataDir);
        Directory.CreateDirectory(dir);
        return (h, new ConsoleFolder(dir, line => ConsoleCommands.RunLine(h.Host, line), h.Log, time, settle ?? TimeSpan.Zero), dir);
    }

    [Fact]
    public async Task Setup_txt_answers_as_the_console_does_and_its_link_creates_the_owner_once()
    {
        var (h, folder, dir) = await StartAsync();
        await using var _ = h;
        using var __ = folder;
        Assert.Equal(Path.Combine(h.Tmp.Path, "kiln", "control", "console"), dir);   // Kiln's console folder, next to kiln/data

        File.WriteAllText(Path.Combine(dir, "setup.txt"), "kilnwarden setup\r\n");
        Assert.Equal(1, folder.Poll());
        Assert.False(File.Exists(Path.Combine(dir, "setup.txt")));   // read once, then removed, as Kiln does with setup.cmd
        var doc = Result(dir, "setup");
        Assert.Equal("setup.txt", doc["file"]!.GetValue<string>());
        Assert.True(doc["ok"]!.GetValue<bool>(), doc.ToJsonString());
        var entry = doc["results"]!.AsArray().Single()!;
        Assert.Equal(("kilnwarden setup", "console", true, true, false, false),
            (entry["line"]!.GetValue<string>(), entry["source"]!.GetValue<string>(), entry["ok"]!.GetValue<bool>(), entry["found"]!.GetValue<bool>(),
             entry["denied"]!.GetValue<bool>(), entry["parseError"]!.GetValue<bool>()));
        // word for word the console's answer (kilnwarden setup through Kiln's console folder), with a link of its own
        var answer = Output(doc);
        var console = ConsoleCommands.Setup(h.Host);
        var token = Token(answer);
        Assert.Equal(43, token.Length);
        Assert.NotEqual(Token(console), token);
        Assert.Equal(console.Replace(Token(console), "TOKEN"), answer.Replace(token, "TOKEN"));
        Assert.StartsWith("Kilnwarden: set up your panel (about 2 minutes).\n  On this computer, open ", answer);
        // kiln.log says the file was answered, never what the answer was
        Assert.True(h.Log.Has("answered the console file setup.txt (1 line) in setup.result.json"), h.Log.ToString());
        Assert.DoesNotContain(token, h.Log.ToString());

        using (var b = h.NewClient())
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync("/api/auth/setup", new { token, name = "owner", password = AuthHarness.Password })).StatusCode);
        using (var b = h.NewClient())
            Assert.NotEqual(HttpStatusCode.OK, (await b.PostAsync("/api/auth/setup", new { token, name = "other", password = AuthHarness.Password })).StatusCode);
        File.WriteAllText(Path.Combine(dir, "setup.txt"), "kilnwarden setup");
        Assert.Equal(1, folder.Poll());
        Assert.StartsWith("Your owner account exists.", Output(Result(dir, "setup")));   // no more links
    }

    [Fact]
    public async Task Every_kilnwarden_console_command_runs_from_a_txt_file_and_no_other_line_does()
    {
        var (h, folder, dir) = await StartAsync();
        await using var _ = h;
        using var __ = folder;
        File.WriteAllText(Path.Combine(dir, "Anything.TXT"), string.Join("\n",
            "// a comment, then an empty line", "", "/kilnwarden status", "WEBADMIN Status", "kilnwarden setup hosted ab", "kilnwarden setup nonsense",
            "kilnwarden claim", "kilnwarden nope", "kilnwarden status now", "kilnwarden", "time set 7", "#as player Gus"));
        Assert.Equal(1, folder.Poll());
        var doc = Result(dir, "Anything");
        Assert.Equal("Anything.TXT", doc["file"]!.GetValue<string>());
        Assert.False(doc["ok"]!.GetValue<bool>());
        var r = doc["results"]!.AsArray();
        Assert.Equal(10, r.Count);
        Assert.Equal("/kilnwarden status", r[0]!["line"]!.GetValue<string>());
        Assert.Contains("[ ] Owner account", Output(doc, 0));
        Assert.Contains("[ ] Owner account", Output(doc, 1));   // the old first word, any case
        Assert.StartsWith("Use at least 3 characters.", Output(doc, 2));
        Assert.Equal(SetupTexts.SetupUsage, Output(doc, 3));
        Assert.StartsWith("No claim link: set the name first", Output(doc, 4));
        for (var i = 0; i <= 4; i++) Assert.True(r[i]!["ok"]!.GetValue<bool>(), r[i]!.ToJsonString());
        // what Kiln's parser would refuse, refused alike
        Assert.Equal(("unknown 'nope', expected setup | status | claim", true, false),
            (r[5]!["error"]!.GetValue<string>(), r[5]!["parseError"]!.GetValue<bool>(), r[5]!["ok"]!.GetValue<bool>()));
        Assert.Equal("too many arguments: 'now'", r[6]!["error"]!.GetValue<string>());
        Assert.Equal("incomplete command, expected setup | status | claim", r[7]!["error"]!.GetValue<string>());
        // another command: answered, never run (Kiln runs it from a .cmd file)
        Assert.Equal((false, false, ConsoleFolder.NotOurs), (r[8]!["found"]!.GetValue<bool>(), r[8]!["ok"]!.GetValue<bool>(), r[8]!["error"]!.GetValue<string>()));
        Assert.Contains("work in .cmd files only", r[9]!["error"]!.GetValue<string>());
        Assert.True(h.Log.Has("answered the console file Anything.TXT (10 lines) in Anything.result.json"), h.Log.ToString());
    }

    [Fact]
    public async Task A_file_is_read_only_once_it_has_stopped_changing()
    {
        var time = new Kilnwarden.Offline.Auth.ManualTime(DateTimeOffset.UtcNow);
        var (h, folder, dir) = await StartAsync(time, TimeSpan.FromSeconds(2));
        await using var _ = h;
        using var __ = folder;
        var file = Path.Combine(dir, "status.txt");
        File.WriteAllText(file, "kilnwarden sta");   // the upload has begun
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(2.5));
        File.AppendAllText(file, "tus\n");            // and goes on
        Assert.Equal(0, folder.Poll());                // changed since the last look: the wait starts again
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(0, folder.Poll());                // unchanged, but not for 2 seconds yet
        Assert.True(File.Exists(file));
        Assert.False(File.Exists(Path.Combine(dir, "status.result.json")));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());
        Assert.Contains("[ ] Owner account", Output(Result(dir, "status")));
    }

    [Fact]
    public async Task Only_txt_files_are_read_whatever_their_encoding_and_size_and_line_limits_hold()
    {
        var (h, folder, dir) = await StartAsync();
        await using var _ = h;
        using var __ = folder;
        string[] others = ["a.cmd", "b.result.json", "c.txt.part", "d.txtx", "e"];
        foreach (var o in others) File.WriteAllText(Path.Combine(dir, o), "kilnwarden status");
        Assert.Equal(0, folder.Poll());
        foreach (var o in others) Assert.True(File.Exists(Path.Combine(dir, o)), o);   // Kiln's (.cmd, answers) and anything else stay

        // Notepad's "Unicode" (UTF-16 with a byte order mark) and UTF-8 with one
        File.WriteAllText(Path.Combine(dir, "utf16.txt"), "kilnwarden status\r\n", Encoding.Unicode);
        File.WriteAllText(Path.Combine(dir, "utf8bom.txt"), "kilnwarden status\r\n", new UTF8Encoding(true));
        File.WriteAllText(Path.Combine(dir, "big.txt"), "kilnwarden status\n" + new string('x', ConsoleFolder.MaxBytes));
        File.WriteAllText(Path.Combine(dir, "long.txt"), string.Join("\n", Enumerable.Repeat("kilnwarden status", ConsoleFolder.MaxLines + 1)));
        Assert.Equal(4, folder.Poll());
        foreach (var n in new[] { "utf16", "utf8bom" })
        {
            var doc = Result(dir, n);
            Assert.True(doc["ok"]!.GetValue<bool>(), doc.ToJsonString());
            Assert.Contains("[ ] Owner account", Output(doc));
        }
        var big = Result(dir, "big");
        Assert.False(big["ok"]!.GetValue<bool>());
        Assert.Equal("the file is larger than 64 KiB; nothing ran", big["results"]![0]!["error"]!.GetValue<string>());
        Assert.False(File.Exists(Path.Combine(dir, "big.txt")));
        var lines = Result(dir, "long")["results"]!.AsArray();
        Assert.Equal(ConsoleFolder.MaxLines + 1, lines.Count);
        Assert.Equal("more than 64 lines; the rest was skipped", lines[^1]!["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_timer_looks_by_itself_and_stops_on_dispose()
    {
        var (h, folder, dir) = await StartAsync();
        await using var _ = h;
        folder.Start(TimeSpan.FromMilliseconds(50));
        File.WriteAllText(Path.Combine(dir, "t.txt"), "kilnwarden status");
        await Eventually.True(() => File.Exists(Path.Combine(dir, "t.result.json")), 5000, "the answer");
        folder.Dispose();
        File.WriteAllText(Path.Combine(dir, "u.txt"), "kilnwarden status");
        await Task.Delay(300);
        Assert.True(File.Exists(Path.Combine(dir, "u.txt")));   // nothing reads after Dispose
        Assert.Equal(0, folder.Poll());
    }
}
