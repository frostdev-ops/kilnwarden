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
using ManualTime = Kilnwarden.Offline.Auth.ManualTime;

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
        // 0.1.6: the link is in both answer files as it is, and on a line of its own in setup.result.txt
        var link = Regex.Match(answer, @"https://\S+/setup#token=[A-Za-z0-9_-]{43}").Value;
        Assert.Contains(link, File.ReadAllText(Path.Combine(dir, "setup.result.json")));
        Assert.Contains(link, File.ReadAllText(Path.Combine(dir, "setup.result.txt")).Split('\n').Select(l => l.TrimEnd('\r')));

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
        Assert.Equal(("unknown 'nope', expected setup | status | claim | owner reset <name>", true, false),
            (r[5]!["error"]!.GetValue<string>(), r[5]!["parseError"]!.GetValue<bool>(), r[5]!["ok"]!.GetValue<bool>()));
        Assert.Equal("too many arguments: 'now'", r[6]!["error"]!.GetValue<string>());
        Assert.Equal("incomplete command, expected setup | status | claim | owner reset <name>", r[7]!["error"]!.GetValue<string>());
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

    /// <summary>0.1.6 (AlphaNovaLight, GTXGaming): setup.result.json held the claim link escaped (&amp; as &), so a
    /// link copied out of it in a text editor was refused as "not a claim link". Both answer files now hold every link
    /// byte for byte, and &lt;name&gt;.result.txt has each link on a line of its own; kiln.log never has one.</summary>
    [Fact]
    public void A_link_with_ampersands_and_quotes_is_written_byte_exactly_in_both_answer_files_and_never_logged()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        const string link = "https://claim.kiln.nexus/claim?v=1&host=it's-mine.kiln.nexus&key=a+b/c<d>`e&nonce=n_1-2&sig=x_y-z";
        const string token = "https://my-panel.kiln.nexus/setup#token=Ab_cd-EF0123456789abcdefghijklmnopqrstuvwxyz";
        using var folder = new ConsoleFolder(tmp.Path, line => line switch
        {
            "kilnwarden claim" => new ConsoleAnswer(true, [$"Claim it (it works once, for 15 minutes): {link} -- This server's relay key: SHA-256 abc."]),
            "kilnwarden setup" => new ConsoleAnswer(true, ["Ready. Open this link to create your owner account:", token, "Then bookmark https://my-panel.kiln.nexus/"]),
            _ => null,
        }, log, settle: TimeSpan.Zero);
        File.WriteAllText(Path.Combine(tmp.Path, "setup.txt"), "kilnwarden claim\nkilnwarden setup\ntime set 7\n");
        Assert.Equal(1, folder.Poll());

        // the .json: valid JSON, the links in it byte for byte (only what JSON itself needs is escaped)
        var json = File.ReadAllText(Path.Combine(tmp.Path, "setup.result.json"));
        Assert.Contains(link, json);
        Assert.Contains(token, json);
        Assert.DoesNotContain("\\u00", json);
        var doc = JsonNode.Parse(json)!;
        Assert.Contains(link, Output(doc, 0));
        Assert.Equal(token, doc["results"]![1]!["output"]![1]!.GetValue<string>());

        // the .txt: the plain answer, each link on a line of its own, nothing escaped
        var txtPath = Path.Combine(tmp.Path, "setup.result.txt");
        Assert.True(File.Exists(txtPath));
        var txt = File.ReadAllText(txtPath);
        var lines = txt.Split('\n').Select(l => l.TrimEnd('\r')).ToList();
        Assert.Contains(link, lines);
        Assert.Contains(token, lines);
        Assert.Contains("https://my-panel.kiln.nexus/", lines);
        Assert.Contains("Claim it (it works once, for 15 minutes):", lines);
        Assert.Contains("-- This server's relay key: SHA-256 abc.", lines);
        Assert.Contains("> kilnwarden claim", lines);
        Assert.Contains("> time set 7", lines);
        Assert.Contains(ConsoleFolder.NotOurs, txt);
        Assert.DoesNotContain("\\u00", txt);
        Assert.DoesNotContain("&amp;", txt);

        // kiln.log: which file was answered, never a link or token
        Assert.True(log.Has("answered the console file setup.txt (3 lines) in setup.result.json and setup.result.txt"), log.ToString());
        Assert.DoesNotContain("claim?", log.ToString());
        Assert.DoesNotContain("token=", log.ToString());
        Assert.DoesNotContain("Ab_cd-EF", log.ToString());
        Assert.False(File.Exists(Path.Combine(tmp.Path, "setup.result.txt.tmp")));
        Assert.False(File.Exists(Path.Combine(tmp.Path, "setup.result.json.tmp")));

        // the answer is a .txt file too, but never read as commands: it stays for the player to download
        Assert.Equal(0, folder.Poll());
        Assert.Equal(txt, File.ReadAllText(txtPath));
    }

    private static ConsoleAnswer? Stub(string line) => line == "kilnwarden status" ? new ConsoleAnswer(true, ["status answer"]) : null;

    private static ConsoleFolder EmptyTestFolder(TempDir tmp, TestLog log, ManualTime time) =>
        new(tmp.Path, Stub, log, time, TimeSpan.FromSeconds(2));   // the usual 2 seconds, and the default 30 for an empty file

    private static JsonNode Answer(TempDir tmp, string name) => JsonNode.Parse(File.ReadAllText(Path.Combine(tmp.Path, name + ".result.json")))!;

    private static void AssertAnsweredAsEmpty(TempDir tmp, TestLog log, string name, string file)
    {
        Assert.False(File.Exists(Path.Combine(tmp.Path, file)));   // read once, then removed, as any file is
        var doc = Answer(tmp, name);
        Assert.Equal(file, doc["file"]!.GetValue<string>());
        Assert.False(doc["ok"]!.GetValue<bool>());
        var entry = doc["results"]!.AsArray().Single()!;
        // the same shape as every other "nothing ran" answer: ok false, the reason in error, nothing in output (what a command printed)
        Assert.Equal((false, false, false, false, ConsoleFolder.EmptyFile), (entry["ok"]!.GetValue<bool>(), entry["found"]!.GetValue<bool>(),
            entry["denied"]!.GetValue<bool>(), entry["parseError"]!.GetValue<bool>(), entry["error"]!.GetValue<string>()));
        Assert.Empty(entry["output"]!.AsArray());
        Assert.Equal("The file was empty, so nothing ran. Write the command in a text editor on your PC, then upload the finished file.", ConsoleFolder.EmptyFile);
        // the plain answer has the sentence and no empty "> " line before it
        var lines = File.ReadAllText(Path.Combine(tmp.Path, name + ".result.txt")).Split('\n').Select(l => l.TrimEnd('\r')).ToList();
        Assert.Contains("Error: " + ConsoleFolder.EmptyFile, lines);
        Assert.DoesNotContain(lines, l => l.StartsWith('>'));
        Assert.True(log.Has($"answered the console file {file} (0 lines) in {name}.result.json and {name}.result.txt"), log.ToString());
    }

    /// <summary>AcidReflux (G-Portal): the web file manager made claim.txt empty and saved its text later; the file was picked up
    /// and deleted in between, and the answer held only its header. A file with nothing in it (any name: every console file is
    /// read the same way) is left alone for 30 seconds, then answered in plain words.</summary>
    [Theory]
    [InlineData("claim.txt", "")]
    [InlineData("claim.txt", " ")]
    [InlineData("setup.txt", "\r\n\r\n")]
    [InlineData("status.txt", "  \t\n \n")]
    [InlineData("Anything.TXT", "\uFEFF")]
    public void A_file_with_nothing_in_it_waits_thirty_seconds_and_is_then_answered_in_plain_words(string file, string content)
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, file);
        File.WriteAllText(path, content);
        var name = Path.GetFileNameWithoutExtension(file);

        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(2.5));         // a file with text is read by now
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(26.5));
        Assert.Equal(0, folder.Poll());                   // 29 seconds: still waiting for the save
        Assert.True(File.Exists(path));
        Assert.False(File.Exists(Path.Combine(tmp.Path, name + ".result.json")));
        Assert.False(File.Exists(Path.Combine(tmp.Path, name + ".result.txt")));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());                   // 30 seconds, unchanged
        AssertAnsweredAsEmpty(tmp, log, name, file);

        // the next file of that name starts from nothing: a normal file is answered after the usual 2 seconds
        File.WriteAllText(path, "kilnwarden status");
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(1, folder.Poll());
        Assert.Equal("status answer", Answer(tmp, name)["results"]![0]!["output"]![0]!.GetValue<string>());
    }

    /// <summary>The same web editor, saving in time: the file that was empty when the folder first looked gets its text within
    /// the wait, and is then run like any other file, after the usual wait for a file that has stopped changing.</summary>
    [Theory]
    [InlineData("claim.txt", "", "kilnwarden status\r\n")]
    [InlineData("claim.txt", "\r\n", "kilnwarden status")]
    [InlineData("status.txt", "   ", "// first\nkilnwarden status\n")]
    public void A_file_that_gets_its_text_while_it_waits_is_run_as_usual(string file, string first, string text)
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, file);
        var name = Path.GetFileNameWithoutExtension(file);
        File.WriteAllText(path, first);
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(12));
        Assert.Equal(0, folder.Poll());
        Assert.True(File.Exists(path));

        File.WriteAllText(path, text);                    // the editor's save lands
        Assert.Equal(0, folder.Poll());                   // changed: the usual wait starts, not the long one
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(0, folder.Poll());                   // 1 second of the 2
        Assert.True(File.Exists(path));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());                   // 2 seconds, long before the 30
        Assert.False(File.Exists(path));
        var doc = Answer(tmp, name);
        Assert.True(doc["ok"]!.GetValue<bool>(), doc.ToJsonString());
        Assert.Equal("status answer", doc["results"]!.AsArray().Single()!["output"]![0]!.GetValue<string>());
        Assert.DoesNotContain(ConsoleFolder.EmptyFile, File.ReadAllText(Path.Combine(tmp.Path, name + ".result.json")));
        Assert.DoesNotContain(ConsoleFolder.EmptyFile, File.ReadAllText(Path.Combine(tmp.Path, name + ".result.txt")));
        Assert.True(log.Has($"answered the console file {file} (1 line) in {name}.result.json"), log.ToString());
    }

    /// <summary>A file that is written to while it waits (a slow typist's autosave) starts the wait again at each change.</summary>
    [Fact]
    public void Each_change_to_a_file_that_is_still_empty_starts_the_wait_again()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, "claim.txt");
        File.WriteAllText(path, "");
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(25));
        File.WriteAllText(path, "\n\n");                 // touched, still nothing in it
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(29));            // 54 seconds since the first look, 29 since the change
        Assert.Equal(0, folder.Poll());
        Assert.True(File.Exists(path));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>Only comments is a file with text in it, so it waits the usual 2 seconds, and gets the same plain answer.</summary>
    [Theory]
    [InlineData("// nothing here")]
    [InlineData("\r\n  // the command goes below\r\n\r\n// another comment\r\n")]
    public void A_file_with_only_comments_is_answered_as_empty_after_the_usual_wait(string content)
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        File.WriteAllText(Path.Combine(tmp.Path, "claim.txt"), content);
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(1.5));
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(0.5));
        Assert.Equal(1, folder.Poll());
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>The wait for an empty file is a constructor setting; one shorter than the usual wait changes nothing (the
    /// usual wait always comes first).</summary>
    [Theory]
    [InlineData(5, 5)]
    [InlineData(0.5, 2)]
    public void The_wait_for_an_empty_file_can_be_set_and_is_never_shorter_than_the_usual_wait(double emptySettle, double answeredAt)
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = new ConsoleFolder(tmp.Path, Stub, log, time, TimeSpan.FromSeconds(2), emptySettle: TimeSpan.FromSeconds(emptySettle));
        File.WriteAllText(Path.Combine(tmp.Path, "claim.txt"), "");
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(answeredAt - 0.5));
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(0.5));
        Assert.Equal(1, folder.Poll());
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>A byte order mark alone (Notepad can save one with nothing after it, in any of its encodings) is nothing too.</summary>
    [Theory]
    [InlineData(new byte[] { 0xEF, 0xBB, 0xBF })]                               // UTF-8
    [InlineData(new byte[] { 0xFF, 0xFE })]                                     // UTF-16 little endian
    [InlineData(new byte[] { 0xFE, 0xFF })]                                     // UTF-16 big endian
    [InlineData(new byte[] { 0xFF, 0xFE, 0x0D, 0x00, 0x0A, 0x00 })]             // UTF-16 little endian, one blank line
    [InlineData(new byte[] { 0xEF, 0xBB, 0xBF, 0x0D, 0x0A, 0x20, 0x09 })]       // UTF-8, blank lines and spaces
    public void A_file_with_only_a_byte_order_mark_waits_as_an_empty_one_does(byte[] bytes)
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        File.WriteAllBytes(Path.Combine(tmp.Path, "claim.txt"), bytes);
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.Equal(0, folder.Poll());
        Assert.True(File.Exists(Path.Combine(tmp.Path, "claim.txt")));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>The wait is for the file as it was last seen: one that is touched without a change of size (a host that
    /// stamps the time again, or has a coarse clock for it) starts the wait again by its time alone.</summary>
    [Fact]
    public void A_file_whose_time_changes_but_not_its_size_starts_the_wait_again()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, "claim.txt");
        File.WriteAllText(path, "");
        File.SetLastWriteTimeUtc(path, new DateTime(2026, 12, 10, 12, 0, 0, DateTimeKind.Utc));
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(25));
        File.SetLastWriteTimeUtc(path, new DateTime(2026, 12, 10, 12, 0, 1, DateTimeKind.Utc));   // still 0 bytes, a second later
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.Equal(0, folder.Poll());
        Assert.True(File.Exists(path));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>A file that is taken away while it waits is forgotten: nothing is answered for it, and a new file of the
    /// same name starts its own 30 seconds.</summary>
    [Fact]
    public void A_file_deleted_while_it_waits_is_forgotten_and_a_new_one_of_that_name_waits_from_the_start()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, "claim.txt");
        var stamp = new DateTime(2026, 12, 10, 12, 0, 0, DateTimeKind.Utc);   // the same time on both files: only the look tells them apart
        File.WriteAllText(path, "");
        File.SetLastWriteTimeUtc(path, stamp);
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(20));
        Assert.Equal(0, folder.Poll());
        File.Delete(path);                                // the host's editor removed it
        time.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal(0, folder.Poll());
        Assert.Empty(Directory.GetFiles(tmp.Path));        // no answer for a file that is gone
        time.Advance(TimeSpan.FromSeconds(5));
        File.WriteAllText(path, "");                      // 30 seconds after the first look, but a new file
        File.SetLastWriteTimeUtc(path, stamp);
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.Equal(0, folder.Poll());
        Assert.True(File.Exists(path));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>A file that is replaced by one with text is read as that one, after the usual wait from the replacement.</summary>
    [Fact]
    public void A_file_replaced_by_one_with_text_while_it_waits_runs_that_text()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, "claim.txt");
        File.WriteAllText(path, "\r\n");
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(10));
        Assert.Equal(0, folder.Poll());
        File.Delete(path);
        File.WriteAllText(path, "kilnwarden status");     // the editor saved by writing a new file
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(1, folder.Poll());
        Assert.Equal("status answer", Answer(tmp, "claim")["results"]![0]!["output"]![0]!.GetValue<string>());
    }

    /// <summary>The wait counts from the look, not from the file's own time (a host's clock and ours may differ), and a clock
    /// that is set back during the wait does not hold the file for as long as the step.</summary>
    [Fact]
    public void The_wait_does_not_depend_on_the_files_time_and_a_clock_set_back_does_not_stretch_it()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var path = Path.Combine(tmp.Path, "claim.txt");
        File.WriteAllText(path, "");
        File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-400));   // a file stamped long ago by another machine
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(15));
        Assert.Equal(0, folder.Poll());                  // not answered at once because it "looks old"
        time.Advance(TimeSpan.FromHours(-1));              // the clock is set back an hour
        Assert.Equal(0, folder.Poll());                  // the wait starts again from the new time
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.Equal(0, folder.Poll());
        Assert.True(File.Exists(path));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, folder.Poll());                  // not an hour later
        AssertAnsweredAsEmpty(tmp, log, "claim", "claim.txt");
    }

    /// <summary>Files that wait cost nothing of the per-look limit: a file with text beside them is answered at its own wait,
    /// and when they are due they are answered, at most <see cref="ConsoleFolder.MaxFiles"/> at a look.</summary>
    [Fact]
    public void Files_that_wait_do_not_hold_up_a_file_with_text_and_are_answered_in_turns_when_due()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        var empties = Enumerable.Range(0, ConsoleFolder.MaxFiles + 2).Select(i => $"a{i}.txt").ToList();   // sorted before z.txt
        foreach (var e in empties) File.WriteAllText(Path.Combine(tmp.Path, e), "");
        File.WriteAllText(Path.Combine(tmp.Path, "z.txt"), "kilnwarden status");
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(1, folder.Poll());                   // z.txt, the others still waiting
        Assert.True(Answer(tmp, "z")["ok"]!.GetValue<bool>());
        Assert.All(empties, e => Assert.True(File.Exists(Path.Combine(tmp.Path, e))));
        time.Advance(TimeSpan.FromSeconds(28));
        Assert.Equal(ConsoleFolder.MaxFiles, folder.Poll());
        Assert.Equal(2, folder.Poll());
        Assert.Equal(0, folder.Poll());
        foreach (var e in empties) Assert.False(Answer(tmp, Path.GetFileNameWithoutExtension(e))["ok"]!.GetValue<bool>());
    }

    /// <summary>Through the folder's own timer, as on a server: the file made empty is not answered at the first looks, and the
    /// text saved a moment later runs. (Before the fix its first look answered it, and the save found nothing to run.)</summary>
    [Fact]
    public async Task The_timer_leaves_an_empty_file_alone_until_its_text_is_saved()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        using var folder = new ConsoleFolder(tmp.Path, Stub, log, settle: TimeSpan.Zero, emptySettle: TimeSpan.FromSeconds(30));
        folder.Start(TimeSpan.FromMilliseconds(20));
        var path = Path.Combine(tmp.Path, "claim.txt");
        var answer = Path.Combine(tmp.Path, "claim.result.json");
        File.WriteAllText(path, "");
        await Task.Delay(500);                           // some twenty looks
        Assert.True(File.Exists(path));
        Assert.False(File.Exists(answer));
        File.WriteAllText(path, "kilnwarden status");
        await Eventually.True(() => File.Exists(answer), 5000, "the answer");
        var doc = Answer(tmp, "claim");
        Assert.True(doc["ok"]!.GetValue<bool>(), doc.ToJsonString());
        Assert.Equal("status answer", doc["results"]![0]!["output"]![0]!.GetValue<string>());
        Assert.False(log.Has("cannot read"), log.ToString());
    }

    /// <summary>A file too big to read has no text and never waits as an empty one; its plain answer has no empty "> " line.</summary>
    [Fact]
    public void A_file_that_is_too_big_is_answered_at_the_usual_wait_and_its_plain_answer_has_no_empty_line_marker()
    {
        using var tmp = new TempDir();
        var log = new TestLog();
        var time = new ManualTime(DateTimeOffset.UtcNow);
        using var folder = EmptyTestFolder(tmp, log, time);
        File.WriteAllText(Path.Combine(tmp.Path, "big.txt"), new string(' ', ConsoleFolder.MaxBytes + 1));   // spaces only, but too big to read
        Assert.Equal(0, folder.Poll());
        time.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(1, folder.Poll());
        var lines = File.ReadAllText(Path.Combine(tmp.Path, "big.result.txt")).Split('\n').Select(l => l.TrimEnd('\r')).ToList();
        Assert.Contains("Error: the file is larger than 64 KiB; nothing ran", lines);
        Assert.DoesNotContain(lines, l => l.StartsWith('>'));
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
