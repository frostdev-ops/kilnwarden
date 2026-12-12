// SPDX-License-Identifier: MIT
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Kilnwarden.Hosting;

/// <summary>
/// Kilnwarden's own reader of Kiln's console folder, <c>kiln/control/console</c>, for <c>&lt;name&gt;.txt</c> files
/// (0.1.5, asked for by JaceTheGrayOne on Nexus Mods). Rented game servers (G-Portal, HostHavok, Apex, Bisect) give no
/// console and refuse uploads of executables, and a <c>.cmd</c> file counts as one there, so Kiln's own
/// <c>&lt;name&gt;.cmd</c> route fails. A <c>.txt</c> file holds the same lines as a <c>.cmd</c> file and gets the same
/// answer, <c>&lt;name&gt;.result.json</c> next to it, in Kiln's format, and since 0.1.6 the same answer as plain text in
/// <c>&lt;name&gt;.result.txt</c> (each link on a line of its own, to copy from a text editor); only Kilnwarden's commands run from it
/// (<see cref="ConsoleCommands.RunLine"/>), other lines are answered as not run (Kiln reads <c>.cmd</c> files only).
/// Uploading the file proves write access to the server folder: the same proof as a <c>.cmd</c> file.
/// </summary>
/// <remarks>A file is read once its size and time have stayed the same for <see cref="DefaultSettle"/> (an upload still
/// running is never read), then deleted, as Kiln does with a <c>.cmd</c> file. A file with nothing in it yet (0 bytes, or
/// only whitespace) waits longer, <see cref="DefaultEmptySettle"/>: a host's web file manager (G-Portal's, for one) makes
/// the file first and saves what was typed later, and the file may be picked up in between. One that stays empty that long
/// is answered with <see cref="EmptyFile"/>, as is one with only comments. kiln.log gets one line per file, with its
/// name and how many lines ran, never what they answered: a setup link is in the answer files only.</remarks>
public sealed class ConsoleFolder : IDisposable
{
    public const int MaxFiles = 8, MaxLines = 64, MaxBytes = 64 * 1024;
    public static readonly TimeSpan DefaultSettle = TimeSpan.FromSeconds(2);

    /// <summary>How long a file with nothing in it (0 bytes, or only whitespace) must stay unchanged before it is answered
    /// as empty (AcidReflux on G-Portal): longer than <see cref="DefaultSettle"/>, so a web editor's save lands first.</summary>
    public static readonly TimeSpan DefaultEmptySettle = TimeSpan.FromSeconds(30);

    /// <summary>What a file with no command in it (empty, whitespace or comments only) is answered with: plain words, as the
    /// error of its one entry (the answer's <c>.txt</c> shows it as <c>Error: ...</c>, like every other "nothing ran").</summary>
    public const string EmptyFile =
        "The file was empty, so nothing ran. Write the command in a text editor on your PC, then upload the finished file.";

    /// <summary>What a line that is not one of Kilnwarden's commands gets.</summary>
    public static readonly string NotOurs =
        $"only {Product.Name}'s commands (kilnwarden setup, kilnwarden status, kilnwarden claim, kilnwarden owner reset) run from a .txt file; Kiln runs other commands from <name>.cmd files";

    /// <summary>The answer file's JSON (0.1.6, AlphaNovaLight and GTXGaming): indented, and only what JSON itself needs is
    /// escaped. The default encoder wrote a link's <c>&amp;</c> as <c>\u0026</c> (and <c>'</c>, <c>+</c>, <c>&lt;</c>,
    /// <c>&gt;</c> alike), so a claim link copied out of the file in a text editor was not a claim link. A person reads this
    /// file; no browser renders it.</summary>
    internal static readonly JsonSerializerOptions Indented = new() { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static readonly Regex Link = new(@"https?://\S+", RegexOptions.CultureInvariant);

    private readonly string _dir, _extension;
    private readonly Func<string, ConsoleAnswer?> _run;
    private readonly IWebAdminLog _log;
    private readonly TimeProvider _time;
    private readonly TimeSpan _settle, _emptySettle;
    private readonly Dictionary<string, (long Length, DateTime Written, DateTimeOffset Since)> _seen = new(StringComparer.Ordinal);
    private readonly HashSet<string> _warned = new(StringComparer.Ordinal);
    private readonly object _lock = new();
    private ITimer? _timer;
    private bool _disposed;

    /// <param name="directory">Kiln's console folder (<see cref="WebAdminEnvironment.ConsoleDirectory"/>).</param>
    /// <param name="run">One line's answer, null for a line that is not one of Kilnwarden's commands.</param>
    /// <param name="log">kiln.log.</param>
    /// <param name="time">The clock (tests).</param>
    /// <param name="settle">How long a file must stay unchanged before it is read (<see cref="DefaultSettle"/>).</param>
    /// <param name="extension">The files it reads: <c>.txt</c> (the dev host also answers <c>.cmd</c> this way).</param>
    /// <param name="emptySettle">How long a file with nothing in it must stay unchanged before it is answered as empty
    /// (<see cref="DefaultEmptySettle"/>); never shorter than <paramref name="settle"/>.</param>
    public ConsoleFolder(string directory, Func<string, ConsoleAnswer?> run, IWebAdminLog log, TimeProvider? time = null, TimeSpan? settle = null,
        string extension = ".txt", TimeSpan? emptySettle = null)
    {
        _dir = directory;
        _run = run;
        _log = log;
        _time = time ?? TimeProvider.System;
        _settle = settle ?? DefaultSettle;
        _extension = extension;
        _emptySettle = emptySettle ?? DefaultEmptySettle;
    }

    /// <summary>Looks at the folder every <paramref name="every"/> on a pool thread, never on the game's tick thread.</summary>
    public void Start(TimeSpan every)
    {
        lock (_lock)
        {
            if (_disposed || _timer is not null) return;
            _timer = _time.CreateTimer(_ => Tick(), null, every, every);
        }
    }

    // a timer's callback must never throw (it would end the server's process)
    private void Tick()
    {
        try
        {
            Poll();
        }
        catch (Exception e)
        {
            try { _log.Error($"{Product.Name}: the console folder's look failed", e); }
            catch (Exception) { /* nothing more to do */ }
        }
    }

    /// <summary>Answers the files that have stopped changing (at most <see cref="MaxFiles"/>); returns how many. A look
    /// that overlaps one still running does nothing.</summary>
    public int Poll()
    {
        if (!Monitor.TryEnter(_lock)) return 0;
        try
        {
            return _disposed ? 0 : PollLocked();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return 0;  // the folder itself went away or is unreadable: the next look tries again
        }
        finally
        {
            Monitor.Exit(_lock);
        }
    }

    private int PollLocked()
    {
        if (!Directory.Exists(_dir)) return 0;  // Kiln makes it at its first look
        var now = _time.GetUtcNow();
        var files = Directory.EnumerateFiles(_dir)
            .Where(f => Path.GetExtension(f).Equals(_extension, StringComparison.OrdinalIgnoreCase) && !IsAnswer(f))
            .Order(StringComparer.Ordinal).ToList();
        var present = files.ToHashSet(StringComparer.Ordinal);
        foreach (var gone in _seen.Keys.Where(k => !present.Contains(k)).ToList()) _seen.Remove(gone);   // deleted while it waited: forgotten
        _warned.IntersectWith(present);
        var done = 0;
        foreach (var file in files)
        {
            if (done >= MaxFiles) break;
            FileInfo info;
            try
            {
                info = new FileInfo(file);
                if (!info.Exists) continue;
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                continue;
            }
            var stamp = (info.Length, info.LastWriteTimeUtc);
            // any change (size or time) starts the wait over; so does a clock that went back, or the wait would last as long as the step
            if (!_seen.TryGetValue(file, out var seen) || seen.Length != stamp.Length || seen.Written != stamp.LastWriteTimeUtc || now < seen.Since)
            {
                seen = (stamp.Length, stamp.LastWriteTimeUtc, now);
                _seen[file] = seen;
            }
            if (now - seen.Since < _settle) continue;  // still being uploaded, or just finished: the next look
            if (Answer(file, info.Length, now - seen.Since)) done++;
        }
        return done;
    }

    /// <summary>No character in it but whitespace (and a byte order mark, which Notepad may save alone).</summary>
    private static bool IsBlank(string text) => text.All(c => char.IsWhiteSpace(c) || c == '\uFEFF');

    /// <summary>An answer file of its own (0.1.6: &lt;name&gt;.result.txt is a .txt file too): never read as commands.</summary>
    private static bool IsAnswer(string file) => file.EndsWith(".result.txt", StringComparison.OrdinalIgnoreCase);

    /// <param name="unchanged">How long the file has stayed as it is.</param>
    /// <returns>True when it was answered; false when nothing was (not readable, or still empty and waiting).</returns>
    private bool Answer(string file, long length, TimeSpan unchanged)
    {
        var name = Path.GetFileName(file);
        string? text = null;
        // nothing in it yet: a web file manager makes the file first and saves the text later, so it is left alone (and
        // looked at again) until it has stayed that way for the longer wait; any change starts the wait over
        var waiting = unchanged < _emptySettle;
        if (length == 0 && waiting) return false;   // nothing to read, and no need to open a file the uploader may still hold
        try
        {
            if (length <= MaxBytes) text = File.ReadAllText(file);  // a byte order mark (UTF-8 or UTF-16, as Notepad saves) is read as such
            if (text is not null && waiting && IsBlank(text)) return false;
            File.Delete(file);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // still open in the uploader, or not ours to delete: nothing runs (a file that stays would run at every look)
            if (_warned.Add(file)) _log.Warn($"{Product.Name}: cannot read and remove the console file {name} ({e.GetType().Name}); it does not run until it can be removed");
            return false;
        }
        _seen.Remove(file);
        var ran = 0;
        var doc = text is null
            ? Doc(name, false, new JsonArray(new JsonObject { ["line"] = "", ["ok"] = false, ["error"] = $"the file is larger than {MaxBytes / 1024} KiB; nothing ran" }))
            : Run(name, text, out ran);
        // the plain text first: whoever waits for the .json (Kiln's format) then finds the .txt there too
        var plain = Path.ChangeExtension(file, ".result.txt");
        var target = Path.ChangeExtension(file, ".result.json");
        var wroteText = Write(plain, PlainText(doc));
        if (!Write(target, doc.ToJsonString(Indented))) return true;
        _log.Info($"{Product.Name}: answered the console file {name} ({ran} line{(ran == 1 ? "" : "s")}) in {Path.GetFileName(target)}" +
                  (wroteText ? $" and {Path.GetFileName(plain)}" : ""));
        return true;
    }

    // atomic: a temp file next to it, then moved over the old answer (an FTP download never sees half a file)
    private bool Write(string path, string content)
    {
        try
        {
            File.WriteAllText(path + ".tmp", content);
            File.Move(path + ".tmp", path, overwrite: true);
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _log.Warn($"{Product.Name}: cannot write {Path.GetFileName(path)} in the console folder: {e.Message}");
            return false;
        }
    }

    /// <summary>&lt;name&gt;.result.txt (0.1.6): the answer document as plain text, for a player who downloads it over FTP
    /// and opens it in a text editor. Each line of the file is shown after <c>&gt; </c>, then its answer; every link
    /// stands on a line of its own, nothing escaped, so it copies whole. Windows line ends (Notepad).</summary>
    internal static string PlainText(JsonObject doc)
    {
        var s = new StringBuilder();
        s.Append($"{Product.Name}'s answer to {doc["file"]?.GetValue<string>()}. Copy a link whole: each one is on a line of its own.").Append("\r\n");
        foreach (var r in doc["results"]?.AsArray() ?? [])
        {
            if (r is null) continue;
            s.Append("\r\n");
            if (r["line"]?.GetValue<string>() is { Length: > 0 } shown) s.Append("> ").Append(shown).Append("\r\n");
            foreach (var o in r["output"]?.AsArray() ?? [])
                foreach (var line in (o?.GetValue<string>() ?? "").Replace("\r\n", "\n").Split('\n'))
                    AppendLinksApart(s, line);
            if (r["error"]?.GetValue<string>() is { Length: > 0 } error) AppendLinksApart(s, "Error: " + error);
        }
        return s.ToString();
    }

    // a line with links becomes the text before each link, the link, and the rest, each on a line of its own
    private static void AppendLinksApart(StringBuilder s, string line)
    {
        var at = 0;
        foreach (Match m in Link.Matches(line))
        {
            var url = m.Value.TrimEnd('.', ',', ';', ':', '!', '?', ')', '"', '\'');
            if (line[at..m.Index].TrimEnd() is { Length: > 0 } before) s.Append(before).Append("\r\n");
            s.Append(url).Append("\r\n");
            at = m.Index + url.Length;
        }
        var rest = line[at..].Trim();
        if (at == 0) s.Append(line.TrimEnd()).Append("\r\n");
        else if (rest.Any(char.IsLetterOrDigit)) s.Append(rest).Append("\r\n");
    }

    /// <summary>The answer document for one file's lines: Kiln's &lt;name&gt;.result.json (file, ok, time, results with
    /// line, source, ok, found, denied, canceled, parseError, error and output). Empty lines and lines starting with
    /// <c>//</c> are skipped, and a file with no other line is answered with <see cref="EmptyFile"/>; Kiln's <c>#</c>
    /// directives work in <c>.cmd</c> files only.</summary>
    internal JsonObject Run(string name, string text, out int ran)
    {
        var results = new JsonArray();
        var ok = true;
        ran = 0;
        foreach (var raw in text.Replace("\r\n", "\n").Split('\n'))
        {
            var line = raw.Trim().TrimStart('﻿').Trim();
            if (line.Length == 0 || line.StartsWith("//", StringComparison.Ordinal)) continue;
            if (++ran > MaxLines)
            {
                results.Add(new JsonObject { ["line"] = line, ["ok"] = false, ["error"] = $"more than {MaxLines} lines; the rest was skipped" });
                ok = false;
                break;
            }
            if (line.StartsWith('#'))
            {
                results.Add(new JsonObject { ["line"] = line, ["ok"] = false, ["error"] = "directives (#as, #complete) work in .cmd files only (Kiln's console folder)" });
                ok = false;
                continue;
            }
            ConsoleAnswer? answer;
            try
            {
                answer = _run(line);
            }
            catch (Exception e)
            {
                _log.Error($"{Product.Name}: a console file's line failed", e);
                results.Add(Entry(line, new ConsoleAnswer(false, [], $"{Product.Name} failed on this line (see kiln.log)"), found: true));
                ok = false;
                continue;
            }
            results.Add(answer is null ? Entry(line, new ConsoleAnswer(false, [], NotOurs), found: false) : Entry(line, answer, found: true));
            ok &= answer?.Ok == true;
        }
        // no command in it (empty, whitespace or comments only): an answer saying so, in the entry's error like every other
        // "nothing ran" answer (output is what a command printed), so a file picked up before its text was saved is not
        // mistaken for one that ran and found nothing to say
        if (ran == 0) return Doc(name, false, new JsonArray(Entry("", new ConsoleAnswer(false, [], EmptyFile), found: false)));
        return Doc(name, ok, results);
    }

    private JsonObject Doc(string name, bool ok, JsonArray results) => new()
    {
        ["file"] = name, ["ok"] = ok, ["time"] = _time.GetUtcNow().UtcDateTime.ToString("O"), ["results"] = results,
    };

    private static JsonObject Entry(string line, ConsoleAnswer a, bool found) => new()
    {
        ["line"] = line, ["source"] = "console", ["ok"] = a.Ok, ["found"] = found, ["denied"] = false, ["canceled"] = false,
        ["parseError"] = a.ParseError, ["error"] = a.Error, ["output"] = new JsonArray([.. a.Output.Select(o => (JsonNode)o)]),
    };

    /// <summary>Stops the timer and waits for a look still running.</summary>
    public void Dispose()
    {
        ITimer? timer;
        lock (_lock)
        {
            _disposed = true;
            timer = _timer;
            _timer = null;
        }
        timer?.Dispose();
    }
}
