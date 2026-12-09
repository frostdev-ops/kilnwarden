// SPDX-License-Identifier: MIT
using System.Buffers.Binary;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Kilnwarden.Ops;

/// <summary>Size limits for one package (updates.json).</summary>
public sealed record ArchiveLimits(int MaxEntries, long MaxUnpackedBytes, long MaxEntryBytes, int MaxRatio = 200)
{
    public static ArchiveLimits Default { get; } = new(10_000, 512L << 20, 256L << 20);
}

/// <summary>A refused archive: the message says why (shown to the owner).</summary>
public sealed class ArchiveRefusedException(string message) : Exception(message);

/// <summary>What a checked package is.</summary>
/// <param name="Kind">mod (kiln.mod.json at its top) or kiln (kiln-runtime.json at its top: a Kiln runtime bundle).</param>
/// <param name="Prefix">The folders that are removed ("" when none): one wrapping folder, and kiln/mods/&lt;folder&gt;/ in a
/// package laid out from the server folder.</param>
/// <param name="Files">Each file's path after the prefix and its declared size.</param>
/// <param name="Detected">What it is and where it goes (<see cref="ModKinds"/>).</param>
/// <param name="LeftOut">Loose files next to the mod's folder (a readme, a picture) that are not part of it.</param>
/// <param name="Package">The .kiln package file name the archive held as its only file (a release zip), whose files
/// these are; null when the archive is the package itself or a zip of a mod folder.</param>
/// <param name="PackageEntry">The exact zip entry path of that .kiln inside the release zip, used to extract the .kiln
/// natively for staging; null when the archive is not a wrapper zip.</param>
/// <param name="PackageSha256">The SHA-256 of the wrapped .kiln entry computed while inspecting it; null when the
/// archive is not a wrapper zip.</param>
public sealed record ArchiveInfo(string Kind, string? Id, string? Name, string Version, string Prefix, IReadOnlyList<(string Path, long Size)> Files,
    ModDetection? Detected = null, IReadOnlyList<string>? LeftOut = null, string? Package = null, string? PackageEntry = null, string? PackageSha256 = null)
{
    public long Bytes => Files.Sum(f => f.Size);
}

/// <summary>Reads and unpacks mod and Kiln packages (zip) without trusting them (docs/step2-lane-b-ops.md "Archive rules";
/// the path rules are Kiln's staged-updates rules, so a package this accepts is one update_stage can take). Sizes are
/// counted on the bytes actually inflated, never on the headers. What a package is (a Kiln mod, Kiln itself, or a kind
/// the panel does not stage) is <see cref="ModKinds"/>'s.</summary>
public static partial class PackageArchive
{
    public const string ModManifest = "kiln.mod.json", KilnManifest = "kiln-runtime.json";
    public const int MaxManifestBytes = 64 << 10, MaxPathBytes = 240;

    private static readonly HashSet<string> Devices = new(StringComparer.OrdinalIgnoreCase)
    {
        "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
        "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    };

    /// <summary>Why <paramref name="path"/> (an entry name) is not acceptable, or null.</summary>
    public static string? PathProblem(string path)
    {
        if (path.Length == 0) return "an empty name";
        if (path.Contains('\\')) return "a backslash";
        if (path.StartsWith('/')) return "an absolute path";
        if (path.Length >= 2 && path[1] == ':') return "a drive letter";
        if (Encoding.UTF8.GetByteCount(path) > MaxPathBytes) return $"longer than {MaxPathBytes} bytes";
        foreach (var seg in path.Split('/'))
        {
            if (seg is "" or "." or "..") return "an empty, '.' or '..' part";
            foreach (var ch in seg)
                if (char.IsControl(ch) || ch is ':' or '*' or '?' or '"' or '<' or '>' or '|') return $"the character {(char.IsControl(ch) ? "U+" + ((int)ch).ToString("X4") : ch.ToString())}";
            if (seg.EndsWith('.') || seg.EndsWith(' ')) return "a part that ends in '.' or a space";
            var stem = seg.Split('.')[0];
            if (Devices.Contains(stem)) return $"the Windows device name {stem}";
            if (ShortName().IsMatch(seg)) return "a Windows 8.3 short name (like ABCDEF~1)";
        }
        return null;
    }

    [GeneratedRegex(@"^[^.~]{1,6}~[0-9]+(\.[^.]{0,3})?$")]
    private static partial Regex ShortName();

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")]
    internal static partial Regex IdRe();

    /// <summary>Counts the central directory's records straight from the file, before ZipArchive makes an object of each
    /// (security review S4: a small package with millions of records would otherwise fill the server's memory first).
    /// Reads the end-of-central-directory record (and its ZIP64 form), then walks the records with a 46-byte buffer.</summary>
    internal static void PrecheckDirectory(string zipPath, int maxEntries)
    {
        try
        {
            Precheck(zipPath, maxEntries);
        }
        catch (EndOfStreamException)
        {
            throw new ArchiveRefusedException("not a readable zip archive (cut short)");
        }
    }

    private static void Precheck(string zipPath, int maxEntries)
    {
        using var f = new FileStream(zipPath, FileMode.Open, FileAccess.Read, FileShare.Read, 4096);
        var len = f.Length;
        if (len < 22) throw new ArchiveRefusedException("not a readable zip archive (too short)");
        var tailLen = (int)Math.Min(len, 22 + 65535);
        var tail = new byte[tailLen];
        f.Seek(len - tailLen, SeekOrigin.Begin);
        f.ReadExactly(tail);
        var eocd = -1;
        for (var i = tailLen - 22; i >= 0; i--)
            if (BinaryPrimitives.ReadUInt32LittleEndian(tail.AsSpan(i)) == 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new ArchiveRefusedException("not a readable zip archive (no end of central directory)");
        long cdOffset = BinaryPrimitives.ReadUInt32LittleEndian(tail.AsSpan(eocd + 16));
        long declared = BinaryPrimitives.ReadUInt16LittleEndian(tail.AsSpan(eocd + 10));
        if ((cdOffset == 0xFFFFFFFF || declared == 0xFFFF) && eocd >= 20 && BinaryPrimitives.ReadUInt32LittleEndian(tail.AsSpan(eocd - 20)) == 0x07064b50)
        {
            var z64 = (long)BinaryPrimitives.ReadUInt64LittleEndian(tail.AsSpan(eocd - 20 + 8));
            if (z64 < 0 || z64 > len - 56) throw new ArchiveRefusedException("not a readable zip archive (bad ZIP64 record)");
            var rec = new byte[56];
            f.Seek(z64, SeekOrigin.Begin);
            f.ReadExactly(rec);
            if (BinaryPrimitives.ReadUInt32LittleEndian(rec) != 0x06064b50) throw new ArchiveRefusedException("not a readable zip archive (bad ZIP64 record)");
            declared = (long)Math.Min(BinaryPrimitives.ReadUInt64LittleEndian(rec.AsSpan(32)), long.MaxValue);
            cdOffset = (long)Math.Min(BinaryPrimitives.ReadUInt64LittleEndian(rec.AsSpan(48)), long.MaxValue);
        }
        if (declared > maxEntries) throw new ArchiveRefusedException($"more than {maxEntries} entries");
        if (cdOffset < 0 || cdOffset > len) throw new ArchiveRefusedException("not a readable zip archive (bad central directory offset)");
        f.Seek(cdOffset, SeekOrigin.Begin);
        var head = new byte[46];
        var count = 0;
        while (f.Position + 46 <= len)
        {
            f.ReadExactly(head);
            if (BinaryPrimitives.ReadUInt32LittleEndian(head) != 0x02014b50) break;
            if (++count > maxEntries) throw new ArchiveRefusedException($"more than {maxEntries} entries");
            var skip = (long)BinaryPrimitives.ReadUInt16LittleEndian(head.AsSpan(28)) + BinaryPrimitives.ReadUInt16LittleEndian(head.AsSpan(30)) +
                       BinaryPrimitives.ReadUInt16LittleEndian(head.AsSpan(32));
            if (f.Position + skip > len) break;
            f.Seek(skip, SeekOrigin.Current);
        }
    }

    /// <summary>(0.3.0) A release zip that holds one <c>.kiln</c> package and nothing else (what Kiln.Sdk's KilnPack writes
    /// beside the package): that package, copied beside the zip (checked like any entry: its size counted on the bytes
    /// inflated), and deleted again on dispose. Null when the archive is anything else. A <c>.kiln</c> is a zip with
    /// kiln.mod.json at its top, so <see cref="Inspect"/> and <see cref="Extract"/> read it as a mod folder's zip.</summary>
    private sealed class Wrapped(string path, string name, string entryPath, string sha256) : IDisposable
    {
        public string Path { get; } = path;
        public string Name { get; } = name;
        public string EntryPath { get; } = entryPath;
        public string Sha256 { get; } = sha256;

        public void Dispose()
        {
            try
            {
                File.Delete(Path);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                // the plan's scratch folder goes with the plan
            }
        }
    }

    private static Wrapped? Unwrap(string zipPath, ArchiveLimits limits)
    {
        try
        {
            PrecheckDirectory(zipPath, limits.MaxEntries);
            using var zip = ZipFile.OpenRead(zipPath);
            var files = Checked(zip, limits).Where(i => !i.IsDir).ToList();
            if (files is not [{ } only] || !only.Path.EndsWith(".kiln", StringComparison.OrdinalIgnoreCase)) return null;
            var path = zipPath + ".kiln-" + Guid.NewGuid().ToString("N")[..8];
            var created = false;
            var done = false;
            try
            {
                using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                using (var src = only.Entry.Open())
                using (var dst = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    var buf = new byte[81920];
                    long size = 0;
                    int n;
                    while ((n = src.Read(buf, 0, buf.Length)) > 0)
                    {
                        size += n;
                        if (size > only.Entry.Length) throw new ArchiveRefusedException($"{Shown(only.Path)}: more bytes than its header says");
                        if (size > limits.MaxEntryBytes) throw new ArchiveRefusedException($"{Shown(only.Path)}: larger than {limits.MaxEntryBytes} bytes");
                        if (size > limits.MaxUnpackedBytes) throw new ArchiveRefusedException($"more than {limits.MaxUnpackedBytes} bytes unpacked");
                        if (size > 1 << 20 && size / Math.Max(1, only.Entry.CompressedLength) > limits.MaxRatio)
                            throw new ArchiveRefusedException($"{Shown(only.Path)}: compressed more than {limits.MaxRatio}:1");
                        hash.AppendData(buf, 0, n);
                        dst.Write(buf, 0, n);
                    }
                    if (size != only.Entry.Length) throw new ArchiveRefusedException($"{Shown(only.Path)}: fewer bytes than its header says");
                }
                done = true;
                return new Wrapped(path, System.IO.Path.GetFileName(only.Path), only.Path, Convert.ToHexStringLower(hash.GetHashAndReset()));
            }
            finally
            {
                if (created && !done) TryDeleteFile(path);
            }
        }
        catch (InvalidDataException e)
        {
            throw new ArchiveRefusedException($"not a readable zip archive ({e.Message})");
        }
    }

    /// <summary>Checks the archive's directory, reads its manifest and tells what it is (<see cref="ModKinds"/>). Throws
    /// <see cref="ArchiveRefusedException"/> for a bad archive and <see cref="PackageRefusedException"/> for a good one the
    /// panel will not stage (a client-only mod, another engine's mod, a modpack), with what it is. A release zip that
    /// holds only a .kiln package is read as that package (<see cref="ArchiveInfo.Package"/> and
    /// <see cref="ArchiveInfo.PackageEntry"/>).</summary>
    public static ArchiveInfo Inspect(string zipPath, ArchiveLimits limits)
    {
        using var wrapped = Unwrap(zipPath, limits);
        var info = InspectArchive(wrapped?.Path ?? zipPath, limits);
        return wrapped is null ? info : info with { Package = wrapped.Name, PackageEntry = wrapped.EntryPath, PackageSha256 = wrapped.Sha256 };
    }

    private static ArchiveInfo InspectArchive(string zipPath, ArchiveLimits limits)
    {
        try
        {
            PrecheckDirectory(zipPath, limits.MaxEntries);
            using var zip = ZipFile.OpenRead(zipPath);
            var entries = Checked(zip, limits);
            var prefix = Prefix(entries.Select(e => e.Path).ToList());
            var files = entries.Where(e => !e.IsDir && e.Path.StartsWith(prefix, StringComparison.Ordinal)).Select(e => (Path: e.Path[prefix.Length..], e.Entry)).ToList();
            var leftOut = entries.Where(e => !e.IsDir && !e.Path.StartsWith(prefix, StringComparison.Ordinal)).Select(e => e.Path).Order(StringComparer.Ordinal).ToList();
            if (files.Count == 0) throw new ArchiveRefusedException("the archive has no files");
            var byPath = files.ToDictionary(f => f.Path, f => f.Entry, StringComparer.OrdinalIgnoreCase);
            var list = files.Select(f => (f.Path, f.Entry.Length)).OrderBy(f => f.Path, StringComparer.Ordinal).ToList();
            var detected = ModKinds.Detect([.. files.Select(f => f.Path)],
                path =>
                {
                    if (!byPath.TryGetValue(path, out var e)) return null;
                    // Kiln's own manifests must be readable; another engine's that is not just says "not recognised"
                    if (path.Equals(KilnManifest, StringComparison.OrdinalIgnoreCase)) return Manifest(e, 1 << 20); // full runtime file inventory
                    if (path.Equals(ModManifest, StringComparison.OrdinalIgnoreCase)) return Manifest(e);
                    try
                    {
                        return Manifest(e);
                    }
                    catch (ArchiveRefusedException)
                    {
                        return null;
                    }
                },
                path => byPath.TryGetValue(path, out var e) ? Head(e, ModKinds.MaxPeBytes) : null);
            // nothing it could be (no manifest, not a DLL mod): a package problem, as before; a kind it is but the panel does
            // not stage: refused with what it is
            if (detected.Refusal == "unknown") throw new ArchiveRefusedException(detected.Message ?? "no mod the panel recognises");
            if (detected.Refusal is not null) throw new PackageRefusedException(detected);
            if (detected.Kind == "kiln")
                return new ArchiveInfo("kiln", null, "Kiln", detected.Version ?? throw new ArchiveRefusedException($"{KilnManifest} has no version"), prefix, list, detected, leftOut);
            return new ArchiveInfo("mod", detected.Id, detected.Name, detected.Version!, prefix, list, detected, leftOut);
        }
        catch (InvalidDataException e)
        {
            throw new ArchiveRefusedException($"not a readable zip archive ({e.Message})");
        }
    }

    /// <summary>An entry's bytes when it is at most <paramref name="max"/> bytes (null when larger), counted on what is
    /// inflated.</summary>
    private static byte[]? Head(ZipArchiveEntry e, int max)
    {
        if (e.Length > max) return null;
        using var s = e.Open();
        var buf = new byte[e.Length];
        var len = 0;
        int n;
        while (len < buf.Length && (n = s.Read(buf, len, buf.Length - len)) > 0) len += n;
        return len == buf.Length ? buf : buf[..len];
    }

    /// <summary>Unpacks the archive's files (after the prefix) into <paramref name="target"/>, which must not exist yet,
    /// and returns each file's path and SHA-256 as written (sorted by path). Throws <see cref="ArchiveRefusedException"/>;
    /// the caller removes the target on failure. (0.3.0) A release zip that holds only a .kiln package gives that
    /// package's files, as <see cref="Inspect"/> read them.</summary>
    public static IReadOnlyList<(string Path, string Sha256, long Size)> Extract(string zipPath, string target, ArchiveLimits limits)
    {
        using var wrapped = Unwrap(zipPath, limits);
        return ExtractArchive(wrapped?.Path ?? zipPath, target, limits);
    }

    private static IReadOnlyList<(string Path, string Sha256, long Size)> ExtractArchive(string zipPath, string target, ArchiveLimits limits)
    {
        var root = Path.GetFullPath(target);
        if (Directory.Exists(root) || File.Exists(root)) throw new ArchiveRefusedException("the target folder exists already");
        Directory.CreateDirectory(root);
        var result = new List<(string, string, long)>();
        long total = 0;
        try
        {
            PrecheckDirectory(zipPath, limits.MaxEntries);
            using var zip = ZipFile.OpenRead(zipPath);
            var entries = Checked(zip, limits);
            var prefix = Prefix(entries.Select(e => e.Path).ToList());
            var buf = new byte[81920];
            foreach (var e in entries)
            {
                if (e.IsDir || !e.Path.StartsWith(prefix, StringComparison.Ordinal)) continue;  // loose files next to the mod's folder stay out
                var rel = e.Path[prefix.Length..];
                var dest = Path.GetFullPath(Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar)));
                if (!dest.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal))
                    throw new ArchiveRefusedException($"{rel}: leaves the target folder");
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                long size = 0;
                using (var src = e.Entry.Open())
                using (var dst = new FileStream(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    int n;
                    while ((n = src.Read(buf, 0, buf.Length)) > 0)
                    {
                        size += n;
                        total += n;
                        if (size > e.Entry.Length) throw new ArchiveRefusedException($"{rel}: more bytes than its header says");
                        if (size > limits.MaxEntryBytes) throw new ArchiveRefusedException($"{rel}: larger than {limits.MaxEntryBytes} bytes");
                        if (total > limits.MaxUnpackedBytes) throw new ArchiveRefusedException($"more than {limits.MaxUnpackedBytes} bytes unpacked");
                        hash.AppendData(buf, 0, n);
                        dst.Write(buf, 0, n);
                    }
                }
                if (size != e.Entry.Length) throw new ArchiveRefusedException($"{rel}: fewer bytes than its header says");
                result.Add((rel, Convert.ToHexStringLower(hash.GetHashAndReset()), size));
            }
        }
        catch (InvalidDataException e)
        {
            throw new ArchiveRefusedException($"not a readable zip archive ({e.Message})");
        }
        return [.. result.OrderBy(r => r.Item1, StringComparer.Ordinal)];
    }

    private static bool PathOccupied(string fullPath)
    {
        var fi = new FileInfo(fullPath);
        return fi.Exists || Directory.Exists(fullPath) || fi.LinkTarget is not null ||
            (fi.Attributes != (FileAttributes)(-1) && (fi.Attributes & FileAttributes.ReparsePoint) != 0);
    }

    /// <summary>Extracts the single .kiln entry <paramref name="entryName"/> from a wrapper zip into
    /// <paramref name="destFile"/> (which must not exist yet), checking archive limits on the bytes actually inflated,
    /// and returns the destination file name, its SHA-256 and its byte count.</summary>
    public static (string Path, string Sha256, long Size) ExtractSinglePackage(string zipPath, string entryName, string destFile, ArchiveLimits limits)
    {
        var dest = Path.GetFullPath(destFile);
        if (PathOccupied(dest))
            throw new ArchiveRefusedException("the target file exists already");
        Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
        var created = false;
        var done = false;
        try
        {
            PrecheckDirectory(zipPath, limits.MaxEntries);
            using var zip = ZipFile.OpenRead(zipPath);
            var files = Checked(zip, limits).Where(i => !i.IsDir).ToList();
            if (files is not [{ } only] || !string.Equals(only.Path, entryName, StringComparison.Ordinal) ||
                !only.Path.EndsWith(".kiln", StringComparison.OrdinalIgnoreCase))
                throw new ArchiveRefusedException($"the archive no longer holds only '{Shown(entryName)}'");
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            long size = 0;
            using (var src = only.Entry.Open())
            using (var dst = new FileStream(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                var buf = new byte[81920];
                int n;
                while ((n = src.Read(buf, 0, buf.Length)) > 0)
                {
                    size += n;
                    if (size > only.Entry.Length) throw new ArchiveRefusedException($"{Shown(only.Path)}: more bytes than its header says");
                    if (size > limits.MaxEntryBytes) throw new ArchiveRefusedException($"{Shown(only.Path)}: larger than {limits.MaxEntryBytes} bytes");
                    if (size > limits.MaxUnpackedBytes) throw new ArchiveRefusedException($"more than {limits.MaxUnpackedBytes} bytes unpacked");
                    if (size > 1 << 20 && size / Math.Max(1, only.Entry.CompressedLength) > limits.MaxRatio)
                        throw new ArchiveRefusedException($"{Shown(only.Path)}: compressed more than {limits.MaxRatio}:1");
                    hash.AppendData(buf, 0, n);
                    dst.Write(buf, 0, n);
                }
                if (size != only.Entry.Length) throw new ArchiveRefusedException($"{Shown(only.Path)}: fewer bytes than its header says");
                dst.Flush(flushToDisk: true);
            }
            done = true;
            return (Path.GetFileName(dest), Convert.ToHexStringLower(hash.GetHashAndReset()), size);
        }
        catch (InvalidDataException e)
        {
            throw new ArchiveRefusedException($"not a readable zip archive ({e.Message})");
        }
        finally
        {
            if (created && !done) TryDeleteFile(dest);
        }
    }

    /// <summary>Copies a bare .kiln package file to <paramref name="destFile"/> (which must not exist yet), hashing the
    /// copied bytes and flushing to disk, and returns the destination file name, its SHA-256 and its byte count.</summary>
    public static (string Path, string Sha256, long Size) CopyPackage(string srcFile, string destFile)
    {
        var srcInfo = new FileInfo(srcFile);
        if (!srcInfo.Exists || srcInfo.LinkTarget is not null || (srcInfo.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new ArchiveRefusedException("the package file is missing or is a link");
        var dest = Path.GetFullPath(destFile);
        if (PathOccupied(dest))
            throw new ArchiveRefusedException("the target file exists already");
        Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
        var created = false;
        var done = false;
        try
        {
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            long size = 0;
            using (var src = new FileStream(srcFile, FileMode.Open, FileAccess.Read, FileShare.Read, 81920))
            using (var dst = new FileStream(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920))
            {
                created = true;
                var buf = new byte[81920];
                int n;
                while ((n = src.Read(buf, 0, buf.Length)) > 0)
                {
                    hash.AppendData(buf, 0, n);
                    dst.Write(buf, 0, n);
                    size += n;
                }
                dst.Flush(flushToDisk: true);
            }
            done = true;
            return (Path.GetFileName(dest), Convert.ToHexStringLower(hash.GetHashAndReset()), size);
        }
        finally
        {
            if (created && !done) TryDeleteFile(dest);
        }
    }

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
        }
    }

    public static string Sha256File(string path)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        return Convert.ToHexStringLower(SHA256.HashData(fs));
    }

    private sealed record Item(string Path, bool IsDir, ZipArchiveEntry Entry);

    /// <summary>Every entry checked against the rules and the declared limits.</summary>
    private static List<Item> Checked(ZipArchive zip, ArchiveLimits limits)
    {
        if (zip.Entries.Count > limits.MaxEntries) throw new ArchiveRefusedException($"more than {limits.MaxEntries} entries");
        var items = new List<Item>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        long total = 0;
        foreach (var e in zip.Entries)
        {
            var name = e.FullName;
            var isDir = name.EndsWith('/');
            var path = isDir ? name[..^1] : name;
            if (PathProblem(path) is { } why) throw new ArchiveRefusedException($"'{Shown(name)}': {why}");
            var unixType = (e.ExternalAttributes >> 16) & 0xF000;
            if (unixType is not (0 or 0x8000 or 0x4000)) throw new ArchiveRefusedException($"'{Shown(name)}': a link or special file");
            if ((e.ExternalAttributes & 0x400) != 0) throw new ArchiveRefusedException($"'{Shown(name)}': a Windows reparse point (link)");
            if (isDir || unixType == 0x4000)
            {
                if (e.Length != 0) throw new ArchiveRefusedException($"'{Shown(name)}': a folder with content");
                if (!seen.Add(path) && !dirs.Contains(path)) throw new ArchiveRefusedException($"'{Shown(name)}': twice (letter case ignored)");
                dirs.Add(path);
                items.Add(new Item(path, true, e));
                continue;
            }
            if (!seen.Add(path)) throw new ArchiveRefusedException($"'{Shown(name)}': twice (letter case ignored)");
            if (e.Length < 0 || e.CompressedLength < 0) throw new ArchiveRefusedException($"'{Shown(name)}': invalid entry size");
            if (e.Length > limits.MaxEntryBytes) throw new ArchiveRefusedException($"'{Shown(name)}': larger than {limits.MaxEntryBytes} bytes");
            if (e.Length > 1 << 20 && e.Length / Math.Max(1, e.CompressedLength) > limits.MaxRatio)
                throw new ArchiveRefusedException($"'{Shown(name)}': compressed more than {limits.MaxRatio}:1");
            total += e.Length;
            if (total > limits.MaxUnpackedBytes) throw new ArchiveRefusedException($"more than {limits.MaxUnpackedBytes} bytes unpacked");
            items.Add(new Item(path, false, e));
        }
        // a file and a folder of one name ("a" and "a/b")
        foreach (var f in items.Where(i => !i.IsDir))
        {
            var parts = f.Path.Split('/');
            for (var k = 1; k < parts.Length; k++)
            {
                var parent = string.Join('/', parts[..k]);
                if (items.Any(i => !i.IsDir && i.Path.Equals(parent, StringComparison.OrdinalIgnoreCase)))
                    throw new ArchiveRefusedException($"'{Shown(parent)}': both a file and a folder");
            }
        }
        return items;
    }

    /// <summary>The folders every entry is in that are removed: the one top folder ("name/"), when no file sits at the top;
    /// then, in a package laid out from the server folder, kiln/mods/&lt;folder&gt;/ (at its top or in that one folder).
    /// "" when none.</summary>
    internal static string Prefix(List<string> paths)
    {
        var at = Single(paths, "") ?? "";
        foreach (var start in at.Length > 0 ? new[] { at, "" } : [""])
            if (Single(paths, start) is { } k && k[start.Length..^1].Equals("kiln", StringComparison.OrdinalIgnoreCase) &&
                Single(paths, k) is { } m && m[k.Length..^1].Equals("mods", StringComparison.OrdinalIgnoreCase) && Single(paths, m) is { } f)
                return f;
        // one mod folder next to loose files (a readme, a picture), and no manifest at the top: that folder
        var rest = paths.Where(p => p.StartsWith(at, StringComparison.Ordinal) && p.Length > at.Length).Select(p => p[at.Length..]).ToList();
        if (rest.Any(r => !r.Contains('/') && ModKinds.IsMarker(r))) return at;
        var folders = rest.Where(r => r.Contains('/')).Select(r => r[..r.IndexOf('/')]).Distinct(StringComparer.Ordinal).ToList();
        if (folders.Count == 1 && rest.Any(r => r.StartsWith(folders[0] + "/", StringComparison.Ordinal) && r[(folders[0].Length + 1)..] is var inner &&
                                               !inner.Contains('/') && ModKinds.IsMarker(inner)))
            return at + folders[0] + "/";
        return at;
    }

    /// <summary>The one folder under <paramref name="at"/> that every entry is in ("at/name/"), or null: entries outside
    /// <paramref name="at"/>, more than one name under it, or a file of that name.</summary>
    private static string? Single(List<string> paths, string at)
    {
        var rest = new List<string>();
        foreach (var p in paths)
        {
            if (at.Length > 0 && (at.StartsWith(p + "/", StringComparison.Ordinal) || p.Length == 0)) continue;  // the entries of the folders on the way
            if (!p.StartsWith(at, StringComparison.Ordinal)) return null;
            rest.Add(p[at.Length..]);
        }
        var tops = rest.Select(r => r.Split('/')[0]).Distinct(StringComparer.Ordinal).ToList();
        if (tops.Count != 1 || !rest.Any(r => r.StartsWith(tops[0] + "/", StringComparison.Ordinal))) return null;
        return at + tops[0] + "/";
    }

    private static JsonObject Manifest(ZipArchiveEntry e, int limit = MaxManifestBytes)
    {
        if (e.Length > limit) throw new ArchiveRefusedException($"{e.Name}: larger than {limit} bytes");
        using var s = e.Open();
        var buf = new byte[(int)e.Length + 1];
        var len = 0;
        int n;
        while (len < buf.Length && (n = s.Read(buf, len, buf.Length - len)) > 0) len += n;
        if (len > e.Length) throw new ArchiveRefusedException($"{e.Name}: larger than the declared size");
        try
        {
            return JsonNode.Parse(buf.AsSpan(0, len), documentOptions: new JsonDocumentOptions { MaxDepth = 32, CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true })
                as JsonObject ?? throw new ArchiveRefusedException($"{e.Name}: not a JSON object");
        }
        catch (JsonException x)
        {
            throw new ArchiveRefusedException($"{e.Name}: not valid JSON ({x.Message})");
        }
    }

    private static string? Text(JsonObject o, string name, int max) =>
        o[name] is JsonValue v && v.TryGetValue<string>(out var s) && s.Length is > 0 && s.Length <= max && !s.Any(char.IsControl) ? s : null;

    /// <summary>An entry name as it may be shown (control characters escaped, at most 120 characters).</summary>
    private static string Shown(string name)
    {
        var sb = new StringBuilder();
        foreach (var ch in name.Length > 120 ? name[..120] + "..." : name) sb.Append(char.IsControl(ch) ? $"\\u{(int)ch:x4}" : ch);
        return sb.ToString();
    }
}
