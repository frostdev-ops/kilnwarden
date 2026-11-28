// SPDX-License-Identifier: MIT
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Kilnwarden.Hosting;

/// <summary>
/// Kilnwarden's own reader of Kiln's console folder, <c>kiln/control/console</c>, for <c>&lt;name&gt;.txt</c> files
/// (0.1.5, asked for by JaceTheGrayOne on Nexus Mods). Rented game servers (G-Portal, HostHavok, Apex, Bisect) give no
/// console and refuse uploads of executables, and a <c>.cmd</c> file counts as one there, so Kiln's own
/// <c>&lt;name&gt;.cmd</c> route fails. A <c>.txt</c> file holds the same lines as a <c>.cmd</c> file and gets the same
/// answer, <c>&lt;name&gt;.result.json</c> next to it, in Kiln's format; only Kilnwarden's commands run from it
/// (<see cref="ConsoleCommands.RunLine"/>), other lines are answered as not run (Kiln reads <c>.cmd</c> files only).
/// Uploading the file proves write access to the server folder: the same proof as a <c>.cmd</c> file.
/// </summary>
/// <remarks>A file is read once its size and time have stayed the same for <see cref="DefaultSettle"/> (an upload still
/// running is never read), then deleted, as Kiln does with a <c>.cmd</c> file. kiln.log gets one line per file, with its
/// name and how many lines ran, never what they answered: a setup link is in the answer file only.</remarks>
public sealed class ConsoleFolder : IDisposable
{
    public const int MaxFiles = 8, MaxLines = 64, MaxBytes = 64 * 1024;
    public static readonly TimeSpan DefaultSettle = TimeSpan.FromSeconds(2);

    /// <summary>What a line that is not one of Kilnwarden's commands gets.</summary>
    public static readonly string NotOurs =
        $"only {Product.Name}'s commands (kilnwarden setup, kilnwarden status, kilnwarden claim) run from a .txt file; Kiln runs other commands from <name>.cmd files";

    private static readonly JsonSerializerOptions Indented = new() { WriteIndented = true };

    private readonly string _dir, _extension;
    private readonly Func<string, ConsoleAnswer?> _run;
    private readonly IWebAdminLog _log;
    private readonly TimeProvider _time;
    private readonly TimeSpan _settle;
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
    public ConsoleFolder(string directory, Func<string, ConsoleAnswer?> run, IWebAdminLog log, TimeProvider? time = null, TimeSpan? settle = null,
        string extension = ".txt")
    {
        _dir = directory;
        _run = run;
        _log = log;
        _time = time ?? TimeProvider.System;
        _settle = settle ?? DefaultSettle;
        _extension = extension;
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
            .Where(f => Path.GetExtension(f).Equals(_extension, StringComparison.OrdinalIgnoreCase))
            .Order(StringComparer.Ordinal).ToList();
        foreach (var gone in _seen.Keys.Where(k => !files.Contains(k, StringComparer.Ordinal)).ToList()) _seen.Remove(gone);
        _warned.IntersectWith(files);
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
            if (!_seen.TryGetValue(file, out var seen) || seen.Length != stamp.Length || seen.Written != stamp.LastWriteTimeUtc)
            {
                seen = (stamp.Length, stamp.LastWriteTimeUtc, now);
                _seen[file] = seen;
            }
            if (now - seen.Since < _settle) continue;  // still being uploaded, or just finished: the next look
            if (Answer(file, info.Length)) done++;
        }
        return done;
    }

    private bool Answer(string file, long length)
    {
        var name = Path.GetFileName(file);
        string? text = null;
        try
        {
            if (length <= MaxBytes) text = File.ReadAllText(file);  // a byte order mark (UTF-8 or UTF-16, as Notepad saves) is read as such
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
        var target = Path.ChangeExtension(file, ".result.json");
        try
        {
            File.WriteAllText(target + ".tmp", doc.ToJsonString(Indented));
            File.Move(target + ".tmp", target, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _log.Warn($"{Product.Name}: cannot write {Path.GetFileName(target)} in the console folder: {e.Message}");
            return true;
        }
        _log.Info($"{Product.Name}: answered the console file {name} ({ran} line{(ran == 1 ? "" : "s")}) in {Path.GetFileName(target)}");
        return true;
    }

    /// <summary>The answer document for one file's lines: Kiln's &lt;name&gt;.result.json (file, ok, time, results with
    /// line, source, ok, found, denied, canceled, parseError, error and output). Empty lines and lines starting with
    /// <c>//</c> are skipped; Kiln's <c>#</c> directives work in <c>.cmd</c> files only.</summary>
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
