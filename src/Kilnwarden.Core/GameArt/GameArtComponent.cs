// SPDX-License-Identifier: MIT
using System.Buffers.Binary;
using System.Text;
using System.Text.Json.Nodes;
using Kilnwarden.Config;
using Kilnwarden.Hosting;
using Kilnwarden.Http;
using Kilnwarden.Modules;
using Kilnwarden.Routing;

namespace Kilnwarden.GameArt;

/// <summary>Where the admin pages get the game's pictures and names (0.2.1, DESIGN.md "Game art"):
/// GET /api/core/gameart (signed in) answers {cdn, base, build}. cdn: settings.json gameArt.cdn; base: the asset API
/// (gameArt.cdnBase) while cdn is on, else null; build: the game's data build this server runs (the first part of
/// enshrouded_server.kfc's version string, the same number the client's data has), or null where it cannot be read.
/// The web app asks the API for that build's packs; the API sends a build it has no pack for to its latest one.</summary>
public sealed class GameArtComponent : IWebAdminComponent
{
    public string Name => "gameart";

    public void Configure(WebAdminBuilder b)
    {
        var build = new GameDataBuild(b.Environment.ServerDirectory);
        var core = new ModuleRegistration(b.Modules, CoreComponent.ModuleId);
        core.MapGet("/gameart", RouteAccess.SignedIn, _ =>
        {
            var g = b.Settings.Current.GameArt ?? new GameArtSettings();
            var on = g.Cdn && GameArtOrigin.Of(g.CdnBase) is not null;
            var r = HttpResponse.Json(new JsonObject { ["cdn"] = on, ["base"] = on ? g.CdnBase : null, ["build"] = build.Current });
            r.Headers.Set("Cache-Control", "no-cache");
            return ValueTask.FromResult(r);
        });
    }
}

/// <summary>The data build of the game in a server folder: the `.kfc` header's version string
/// (`1287369|^/game38/branches/release_1.0|2026-11-04T...`), its first part. Read again when the file changes.</summary>
public sealed class GameDataBuild(string serverDirectory)
{
    private sealed record Seen(string Path, long Length, DateTime Written, string Build);

    // one reference, replaced whole: requests read it at the same time, and a tuple of four fields could be seen half
    // written (one file's size with another's build)
    private volatile Seen? _seen;

    public string? Current
    {
        get
        {
            foreach (var name in new[] { "enshrouded_server.kfc", "enshrouded.kfc" })
            {
                var path = Path.Combine(serverDirectory, name);
                FileInfo f;
                try
                {
                    f = new FileInfo(path);
                    if (!f.Exists) continue;
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
                {
                    continue;
                }
                var seen = _seen;
                if (seen is not null && seen.Path == path && seen.Length == f.Length && seen.Written == f.LastWriteTimeUtc) return seen.Build;
                var b = Read(path);
                // A temporary file lock can clear without changing the file's length or write time.
                if (b is not null) _seen = new Seen(path, f.Length, f.LastWriteTimeUtc, b);
                return b;
            }
            return null;
        }
    }

    /// <summary>The data build in a KFC4 file's header, or null (not KFC4, a bad version string, unreadable).</summary>
    public static string? Read(string path)
    {
        try
        {
            using var s = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            Span<byte> head = stackalloc byte[0x18];
            if (s.ReadAtLeast(head, head.Length, throwOnEndOfStream: false) < head.Length || !head[..4].SequenceEqual("KFC4"u8)) return null;
            var rel = BinaryPrimitives.ReadUInt32LittleEndian(head[0x10..0x14]);
            var len = BinaryPrimitives.ReadUInt32LittleEndian(head[0x14..0x18]);
            if (len is 0 or > 4096 || 0x10L + rel + len > s.Length) return null;
            var text = new byte[len];
            s.Seek(0x10 + rel, SeekOrigin.Begin);
            if (s.ReadAtLeast(text, text.Length, throwOnEndOfStream: false) < text.Length) return null;
            var first = Encoding.UTF8.GetString(text).Split('|')[0];
            return first.Length is > 0 and <= 12 && first.All(char.IsAsciiDigit) ? first : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
