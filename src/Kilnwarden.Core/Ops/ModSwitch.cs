// SPDX-License-Identifier: MIT
using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kilnwarden.Hosting;

namespace Kilnwarden.Ops;

/// <summary>A switch the panel refuses: <see cref="Status"/> and <see cref="Code"/> go to the answer.</summary>
public sealed class ModSwitchException(int status, string code, string message) : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}

/// <summary>Persistent mod switches (DESIGN §5 Mods: enable/disable). Kiln's loader skips a <c>kiln/mods/&lt;folder&gt;</c>
/// that holds a <c>.disabled</c> file ("disabled by a .disabled file"), and staged updates keep it, so switching a mod
/// off for the next start is writing that file and switching it on is removing it. Kiln.Admin has no op for this; the
/// panel runs in the server process and writes it itself. Only direct, real folders of kiln/mods (no links); never the
/// panel's own folder or Kiln.Admin's, which the panel needs to work at all.
/// (0.3.0) A <c>.kiln</c> package is one file in kiln/mods: it has no folder for a .disabled file, so it is switched off
/// by moving it to kiln/disabled/kiln/ (where the Kiln Launcher keeps a switched-off server package too) and on by moving
/// it back. Kiln loads only the packages in kiln/mods.</summary>
public static class ModSwitch
{
    public const string File = ".disabled";
    public const int MaxFolders = 500;

    public sealed record Result(string? Id, bool Changed);

    public static string ModsDirectory(WebAdminEnvironment env) => Path.Combine(Path.GetFullPath(env.ServerDirectory), "kiln", "mods");

    /// <summary>kiln/disabled/kiln: switched-off .kiln packages (the kiln folder's disabled/kiln, beside kiln/mods).</summary>
    public static string DisabledPackages(string modsDir) =>
        Path.Combine(Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(modsDir)))!, "disabled", "kiln");

    /// <summary>A .kiln package's file name (Kiln tells a package by this extension).</summary>
    public static bool IsPackage(string name) => name.EndsWith(".kiln", StringComparison.OrdinalIgnoreCase);

    /// <summary>Every folder of kiln/mods with its manifest's id, name and version and whether it is switched off; and
    /// (0.3.0) every .kiln package there (on) or in kiln/disabled/kiln (off), marked package.</summary>
    public static JsonArray Folders(string modsDir, WebAdminEnvironment env)
    {
        var arr = new JsonArray();
        if (!Directory.Exists(modsDir)) return arr;
        List<string> dirs;
        List<(string File, bool Off)> packages;
        try
        {
            dirs = Directory.EnumerateDirectories(modsDir).Take(MaxFolders).ToList();
            packages = Directory.EnumerateFiles(modsDir).Where(f => IsPackage(f)).Take(MaxFolders).Select(f => (f, false)).ToList();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return arr;
        }
        var off = DisabledPackages(modsDir);
        try
        {
            if (Directory.Exists(off) && !new DirectoryInfo(off).Attributes.HasFlag(FileAttributes.ReparsePoint))
                packages.AddRange(Directory.EnumerateFiles(off).Where(f => IsPackage(f)).Take(MaxFolders)
                    .Where(f => !System.IO.File.Exists(Path.Combine(modsDir, Path.GetFileName(f))))  // both copies: the one Kiln loads
                    .Select(f => (f, true)));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // the switched-off ones are left out
        }
        var rows = new List<(string Name, JsonObject Row)>();
        foreach (var dir in dirs)
        {
            var folder = Path.GetFileName(dir);
            if (folder.StartsWith('.')) continue;
            var (id, name, version) = Manifest(dir);
            var flag = Path.Combine(dir, File);
            rows.Add((folder, new JsonObject
            {
                ["folder"] = folder, ["id"] = id, ["name"] = name, ["version"] = version,
                ["disabled"] = System.IO.File.Exists(flag) || Directory.Exists(flag),
                ["locked"] = Needed(dir, id, env) ? "needed by the panel" : null,
            }));
        }
        foreach (var (file, isOff) in packages)
        {
            var folder = Path.GetFileName(file);
            if (folder.StartsWith('.')) continue;
            var (id, name, version) = PackageManifest(file);
            rows.Add((folder, new JsonObject
            {
                ["folder"] = folder, ["id"] = id, ["name"] = name, ["version"] = version,
                ["disabled"] = isOff,
                ["locked"] = Needed(file, id, env) ? "needed by the panel" : null,
                ["package"] = true,
            }));
        }
        foreach (var (_, row) in rows.OrderBy(r => r.Name, StringComparer.OrdinalIgnoreCase).Take(MaxFolders)) arr.Add(row);
        return arr;
    }

    private static (string? Id, string? Name, string? Version) Manifest(string dir)
    {
        try
        {
            var f = new FileInfo(Path.Combine(dir, "kiln.mod.json"));
            if (!f.Exists || f.Length > 64 << 10) return (null, null, null);
            return Parse(System.IO.File.ReadAllBytes(f.FullName));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
        {
            return (null, null, null);
        }
    }

    /// <summary>A .kiln package's kiln.mod.json (at the zip's top), read without unpacking it.</summary>
    internal static (string? Id, string? Name, string? Version) PackageManifest(string file)
    {
        try
        {
            if (new FileInfo(file).LinkTarget is not null) return (null, null, null);
            PackageArchive.PrecheckDirectory(file, ArchiveLimits.Default.MaxEntries);
            using var zip = ZipFile.OpenRead(file);
            var e = zip.GetEntry("kiln.mod.json");
            if (e is null || e.Length > 64 << 10) return (null, null, null);
            using var s = e.Open();
            var buf = new byte[e.Length];
            s.ReadAtLeast(buf, buf.Length, throwOnEndOfStream: true);
            return Parse(buf);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidDataException or ArchiveRefusedException)
        {
            return (null, null, null);
        }
    }

    private static (string? Id, string? Name, string? Version) Parse(byte[] json)
    {
        using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 32, CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
        string? S(string k) => doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString() is { Length: <= 120 } x ? x : null : null;
        return (S("id"), S("name"), S("version"));
    }

    // The panel's own folder or package (by path, id or file stem) and Kiln.Admin's (by id, folder name or package stem).
    internal static bool Needed(string dir, string? id, WebAdminEnvironment env)
    {
        var name = Path.GetFileName(dir);
        var stem = IsPackage(name) ? Path.GetFileNameWithoutExtension(name) : name;
        static bool PackageStemMatches(string s, string modId)
        {
            if (string.Equals(s, modId, StringComparison.OrdinalIgnoreCase)) return true;
            if (s.Length <= modId.Length + 1 || !s.StartsWith(modId + "-", StringComparison.OrdinalIgnoreCase)) return false;
            var next = s[modId.Length + 1];
            return char.IsAsciiDigit(next) || (next is 'v' or 'V' && s.Length > modId.Length + 2 && char.IsAsciiDigit(s[modId.Length + 2]));
        }
        return string.Equals(Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar), Path.GetFullPath(env.ModDirectory).TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase) ||
            string.Equals(id, Product.ModId, StringComparison.OrdinalIgnoreCase) || string.Equals(id, "kiln-admin", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(name, "kiln-admin", StringComparison.OrdinalIgnoreCase) ||
            (IsPackage(name) && (PackageStemMatches(stem, "kiln-admin") || PackageStemMatches(stem, Product.ModId)));
    }

    /// <summary>Switches <paramref name="folder"/> off (<paramref name="disable"/>) or on for the next start.</summary>
    public static Result Set(string modsDir, WebAdminEnvironment env, string folder, bool disable, string by, DateTimeOffset at)
    {
        if (folder.Length == 0 || folder.StartsWith('.') || folder.Contains('/') || folder.Contains('\\') || folder.Contains(':'))
            throw new ModSwitchException(422, "invalid", "folder: a folder name under kiln/mods");
        var root = Path.GetFullPath(modsDir);
        var dir = Path.GetFullPath(Path.Combine(root, folder));
        if (!string.Equals(Path.GetDirectoryName(dir), root.TrimEnd(Path.DirectorySeparatorChar), StringComparison.Ordinal))
            throw new ModSwitchException(422, "invalid", "folder: a folder name under kiln/mods");
        var info = new DirectoryInfo(dir);
        if (!info.Exists && IsPackage(folder)) return SetPackage(root, env, folder, disable);
        if (!info.Exists) throw new ModSwitchException(404, "not_found", $"there is no folder kiln/mods/{folder}");
        if (info.Attributes.HasFlag(FileAttributes.ReparsePoint) || new DirectoryInfo(root).Attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new ModSwitchException(409, "link", "that folder is a link: switch it by hand");
        var (id, _, _) = Manifest(dir);
        if (Needed(dir, id, env)) throw new ModSwitchException(409, "needed_by_the_panel", "the panel needs this mod to work: it cannot switch it off");
        // Kiln Web Admin, this panel's old name: two copies would fight for the port and the data, and the panel stays off
        // while the old one is switched on (LegacyInstall). Switching it off stays possible.
        if (!disable && (string.Equals(id, LegacyInstall.OldModId, StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(folder, LegacyInstall.OldModId, StringComparison.OrdinalIgnoreCase)))
            throw new ModSwitchException(409, "old_name", $"this is Kiln Web Admin, {Product.Name}'s old name: it cannot run next to {Product.Name}. Delete the folder instead");
        var flag = Path.Combine(dir, File);
        if (Directory.Exists(flag) || (System.IO.File.Exists(flag) && System.IO.File.GetAttributes(flag).HasFlag(FileAttributes.ReparsePoint)))
            throw new ModSwitchException(409, "not_a_file", $"kiln/mods/{folder}/{File} is not a plain file: fix it by hand");
        try
        {
            if (disable)
            {
                if (System.IO.File.Exists(flag)) return new Result(id, false);
                using var f = new FileStream(flag, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                f.Write(System.Text.Encoding.UTF8.GetBytes($"Switched off by {by} at {at.UtcDateTime:yyyy-MM-dd HH:mm} UTC. Kiln skips this folder while this file is here.\n"));
                return new Result(id, true);
            }
            if (!System.IO.File.Exists(flag)) return new Result(id, false);
            System.IO.File.Delete(flag);
            return new Result(id, true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new ModSwitchException(500, "io", $"kiln/mods/{folder}/{File}: {e.Message}");
        }
    }

    /// <summary>(0.3.0) A .kiln package: off moves kiln/mods/&lt;file&gt; to kiln/disabled/kiln/&lt;file&gt;, on moves it back
    /// (one rename; never over another file). A running mod keeps running: Kiln holds its package in memory.</summary>
    private static Result SetPackage(string root, WebAdminEnvironment env, string file, bool disable)
    {
        var offDir = DisabledPackages(root);
        var on = new FileInfo(Path.Combine(root, file));
        var off = new FileInfo(Path.Combine(offDir, file));
        if (!on.Exists && !off.Exists) throw new ModSwitchException(404, "not_found", $"there is no kiln/mods/{file}");
        if (on.Exists && off.Exists)
            throw new ModSwitchException(409, "both", $"kiln/mods/{file} and kiln/disabled/kiln/{file} are both there: delete the one you don't want by hand");
        var from = on.Exists ? on : off;
        static bool Link(FileSystemInfo i) => i.LinkTarget is not null || (i.Exists && i.Attributes.HasFlag(FileAttributes.ReparsePoint));
        if (Link(from) || Link(new DirectoryInfo(root)) || Link(new DirectoryInfo(offDir)) || Link(new DirectoryInfo(Path.GetDirectoryName(offDir)!)))
            throw new ModSwitchException(409, "link", "that package or its folder is a link: switch it by hand");
        var (id, _, _) = PackageManifest(from.FullName);
        if (Needed(from.FullName, id, env)) throw new ModSwitchException(409, "needed_by_the_panel", "the panel needs this mod to work: it cannot switch it off");
        if (!disable && (string.Equals(id, LegacyInstall.OldModId, StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(Path.GetFileNameWithoutExtension(file), LegacyInstall.OldModId, StringComparison.OrdinalIgnoreCase)))
            throw new ModSwitchException(409, "old_name", $"this is Kiln Web Admin, {Product.Name}'s old name: it cannot run next to {Product.Name}. Delete the file instead");
        if (disable != on.Exists) return new Result(id, false);
        try
        {
            if (disable)
            {
                Directory.CreateDirectory(offDir);
                System.IO.File.Move(on.FullName, off.FullName);
            }
            else System.IO.File.Move(off.FullName, on.FullName);
            return new Result(id, true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new ModSwitchException(500, "io", $"{(disable ? "kiln/mods/" : "kiln/disabled/kiln/")}{file}: {e.Message}");
        }
    }
}
