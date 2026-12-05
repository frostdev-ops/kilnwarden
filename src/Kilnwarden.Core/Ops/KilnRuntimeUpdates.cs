// SPDX-License-Identifier: MIT
using System.Numerics;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kilnwarden.Config;
using Kilnwarden.Http;
using Kilnwarden.Kap;
using Kilnwarden.Modules;
using Kilnwarden.Routing;

namespace Kilnwarden.Ops;

/// <summary>The panel's own runtime-channel preference, separate from mod package sources.</summary>
public sealed class KilnUpdateSettings
{
    public string? Channel { get; set; }
    public static IReadOnlyList<string> Validate(KilnUpdateSettings s) =>
        s.Channel is null or "stable" or "beta" or "dev" ? [] : ["channel: stable, beta or dev"];
}

internal static class KilnVersions
{
    public static string Release(string version) => version.Split('+')[0];
    public static string Channel(string version) => BetaBuild(version) is not null || Release(version).Contains("-beta.", StringComparison.Ordinal) ? "beta"
        : Release(version).Contains("-dev.", StringComparison.Ordinal) ? "dev" : "stable";

    private static BigInteger? BetaBuild(string version) => version.Split('+') is [_, var meta] && meta.StartsWith("beta.", StringComparison.Ordinal)
        && BigInteger.TryParse(meta.AsSpan(5), out var n) ? n : null;

    public static int Compare(string a, string b)
    {
        var left = Release(a).Split('-', 2);
        var right = Release(b).Split('-', 2);
        var result = Parts(left[0], right[0], pad: true);
        if (result == 0) result = right.Length.CompareTo(left.Length); // final above a prerelease of the same version
        if (result == 0 && left.Length == 2) result = Parts(left[1], right[1], pad: false);
        if (result != 0) return result;
        var ab = BetaBuild(a);
        var bb = BetaBuild(b);
        return ab is null ? (bb is null ? 0 : 1) : bb is null ? -1 : ab.Value.CompareTo(bb.Value);
    }

    private static int Parts(string left, string right, bool pad)
    {
        var a = left.Split('.');
        var b = right.Split('.');
        for (var i = 0; i < (pad ? Math.Max(a.Length, b.Length) : Math.Min(a.Length, b.Length)); i++)
        {
            var x = i < a.Length ? a[i] : "0";
            var y = i < b.Length ? b[i] : "0";
            var xn = BigInteger.TryParse(x, out var n);
            var yn = BigInteger.TryParse(y, out var m);
            var c = xn && yn ? n.CompareTo(m) : xn != yn ? (xn ? -1 : 1) : string.CompareOrdinal(x, y);
            if (c != 0) return c;
        }
        return pad ? 0 : a.Length.CompareTo(b.Length);
    }
}

#if !KILNWARDEN_NEXUS
internal sealed record KilnRelease(string ReleaseId, string Version, string Notes);
internal sealed class KilnUpdateRefusedException(string message) : Exception(message);

/// <summary>Official release metadata and checksum-only runtime downloads. Every request uses the panel's bounded,
/// public-address-only HTTPS downloader, including redirects. A mirror is tried only after a transport/HTTP failure,
/// never to work around a checksum, size or source-policy refusal.</summary>
internal sealed partial class KilnRuntimeUpdates(IPackageDownloader downloader, string scratch)
{
    internal static readonly string[] Origins =
        ["https://frostdev.io", "https://github.com", "https://objects.githubusercontent.com", "https://release-assets.githubusercontent.com"];
    internal const int MetadataLimit = 1 << 20;

    public async Task<KilnRelease?> LatestAsync(string channel, CancellationToken ct)
    {
        if (channel is not ("stable" or "beta" or "dev")) throw new KilnUpdateRefusedException("invalid channel");
        var dir = NewScratch();
        try
        {
            var file = Path.Combine(dir, "latest.json");
            Task Fetch(string url) => downloader.DownloadAsync(new Uri(url), file, MetadataLimit, Origins, ct);
            try { await Fetch($"https://frostdev.io/kiln/updates/{channel}/latest.json").ConfigureAwait(false); }
            catch (DownloadRefusedException primary) when (primary.StatusCode is not null || primary.TransportFailure)
            {
                File.Delete(file);
                var tag = channel == "stable" ? "latest/download" : $"download/updates-{channel}";
                try { await Fetch($"https://github.com/frostdev-ops/kiln/releases/{tag}/latest.json").ConfigureAwait(false); }
                catch (DownloadRefusedException mirror) when (mirror.StatusCode == 404)
                {
                    if (primary.StatusCode == 404) return null;
                    throw new KilnUpdateRefusedException(primary.Message);
                }
            }
            JsonObject json;
            try { json = JsonBody.Parse<JsonObject>(await File.ReadAllBytesAsync(file, ct).ConfigureAwait(false)); }
            catch (HttpError) { throw new KilnUpdateRefusedException("the release feed is not valid JSON"); }
            if (KapFrames.Str(json, "version") is not { } id || !ValidReleaseId(id)
                || json["kiln"] is not JsonObject kiln || KapFrames.Str(kiln, "runtime") is not { Length: <= 64 } runtime || !RuntimeVersion().IsMatch(runtime)
                || KapFrames.Str(json, "notes") is not { } notes)
                throw new KilnUpdateRefusedException("the release feed has no valid release, runtime version and notes");
            return new KilnRelease(id, runtime, notes);
        }
        finally { PlanStore.Delete(dir); }
    }

    public async Task<string> DownloadAsync(string releaseId, string zip, long maxBytes, CancellationToken ct)
    {
        if (!ValidReleaseId(releaseId)) throw new KilnUpdateRefusedException("invalid release version");
        var dir = NewScratch();
        var version = KilnVersions.Release(releaseId); // beta assets keep the base filename
        var directory = releaseId.Replace('+', '-');
        var sums = Path.Combine(dir, "SHA256SUMS");
        var name = $"kiln-runtime-{version}.zip";
        async Task<string> From(string root, string path)
        {
            await downloader.DownloadAsync(new Uri(root + "/SHA256SUMS"), sums, MetadataLimit, Origins, ct).ConfigureAwait(false);
            var sha = Checksum(await File.ReadAllTextAsync(sums, ct).ConfigureAwait(false), path);
            await downloader.DownloadAsync(new Uri(root + "/" + path), zip, maxBytes, Origins, ct).ConfigureAwait(false);
            if (new FileInfo(zip).Length > maxBytes) throw new KilnUpdateRefusedException($"larger than {maxBytes} bytes");
            if (PackageArchive.Sha256File(zip) != sha) throw new KilnUpdateRefusedException("the runtime ZIP's SHA-256 does not match SHA256SUMS");
            return sha;
        }
        try
        {
            try { return await From($"https://frostdev.io/kiln/downloads/{directory}", "runtime/" + name).ConfigureAwait(false); }
            catch (DownloadRefusedException e) when (e.StatusCode is not null || e.TransportFailure)
            {
                File.Delete(sums);
                File.Delete(zip); // a failed response may have left a partial body
                return await From($"https://github.com/frostdev-ops/kiln/releases/download/v{directory}", name).ConfigureAwait(false);
            }
        }
        finally { PlanStore.Delete(dir); }
    }

    internal static string Checksum(string text, string path)
    {
        string? sha = null;
        foreach (var line in text.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var m = SumLine().Match(line.TrimEnd('\r'));
            if (!m.Success) throw new KilnUpdateRefusedException("malformed SHA256SUMS line");
            if (m.Groups[2].Value != path) continue;
            if (sha is not null) throw new KilnUpdateRefusedException($"duplicate SHA256SUMS entry for {path}");
            sha = m.Groups[1].Value.ToLowerInvariant();
        }
        return sha ?? throw new KilnUpdateRefusedException($"SHA256SUMS has no entry for {path}");
    }

    private string NewScratch()
    {
        var dir = Path.Combine(scratch, "k-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }

    private const string BaseVersion = @"[0-9]+\.[0-9]+\.[0-9]+(?:-(?:dev|beta)(?:\.[0-9]+)+)?";
    private static bool ValidReleaseId(string id) => id.Length <= 96 && ReleaseIdPattern().IsMatch(id);
    [GeneratedRegex(@"\A" + BaseVersion + @"(?:\+beta\.[1-9][0-9]{0,8})?\z", RegexOptions.CultureInvariant)]
    private static partial Regex ReleaseIdPattern();
    [GeneratedRegex(@"\A" + BaseVersion + @"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?\z", RegexOptions.CultureInvariant)]
    private static partial Regex RuntimeVersion();
    [GeneratedRegex("^([0-9a-fA-F]{64})  (.+)$", RegexOptions.CultureInvariant)]
    private static partial Regex SumLine();
}

internal static partial class UpdateRoutes
{
    public static void MapKiln(ModuleRegistration m, Deps d, SettingsStore<KilnUpdateSettings> settings, SemaphoreSlim downloads)
    {
        var releases = new KilnRuntimeUpdates(d.Downloader, d.Plans.Scratch);
        string Channel() => settings.Current.Channel ?? KilnVersions.Channel(d.Kap.Session?.Kiln ?? "");
        HttpResponse? Owner(Kilnwarden.Auth.WebPrincipal p, bool recent = false) => !p.IsOwner
            ? OpsHttp.Fail(403, "owner_only", "only an owner account may update Kiln") : InstallRefused(p, d, recent);

        m.MapGet("/kiln", RouteAccess.Requires(View), async ctx =>
        {
            if (Owner(OpsHttp.User(ctx)) is { } refused) return refused;
            var running = d.Kap.Session?.Kiln;
            var channel = Channel();
            var result = new JsonObject { ["running"] = running, ["channel"] = channel };
            try
            {
                if (running is null) throw new KilnUpdateRefusedException("Kiln.Admin is not connected");
                var latest = await releases.LatestAsync(channel, ctx.Aborted).ConfigureAwait(false);
                result["state"] = latest is null ? "no_release" : KilnVersions.Compare(latest.Version, running) > 0 ? "available" : "current";
                result["version"] = latest?.Version;
                result["notes"] = latest?.Notes;
            }
            catch (Exception e) when (e is DownloadRefusedException or KilnUpdateRefusedException or System.Text.Json.JsonException or IOException)
            {
                result["state"] = "error";
                result["reason"] = e.Message;
            }
            return HttpResponse.Json(result);
        });
        m.MapPut("/kiln/channel", RouteAccess.Requires(View), ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (Owner(p, recent: true) is { } refused) return ValueTask.FromResult(refused);
            var next = new KilnUpdateSettings { Channel = OpsHttp.Str(OpsHttp.Body(ctx), "channel") };
            if (next.Channel is null || KilnUpdateSettings.Validate(next).Count > 0)
                return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", "channel: stable, beta or dev"));
            settings.Save(next);
            OpsHttp.Audit(d.Auth.Audit, "updates.kiln_channel", p, ctx.ClientAddress, true, null, new JsonObject { ["channel"] = next.Channel });
            return ValueTask.FromResult(HttpResponse.Json(new JsonObject { ["channel"] = next.Channel }));
        });
        m.MapPost("/kiln/download", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (Owner(p, recent: true) is { } refused) return refused;
            PackagePlan? plan = null;
            var version = OpsHttp.Str(OpsHttp.Body(ctx), "version");
            var channel = Channel();
            var audit = new JsonObject { ["version"] = version, ["channel"] = channel };
            if (!await downloads.WaitAsync(0, ctx.Aborted).ConfigureAwait(false)) return OpsHttp.Fail(409, "busy", "another download is running");
            try
            {
                var running = d.Kap.Session?.Kiln;
                if (running is null) return OpsHttp.Fail(409, "disconnected", "Kiln.Admin is not connected");
                var latest = await releases.LatestAsync(channel, ctx.Aborted).ConfigureAwait(false);
                if (latest is null || latest.Version != version || KilnVersions.Compare(latest.Version, running) <= 0)
                    return OpsHttp.Fail(409, "release_changed", "check for updates again: this is not a newer release on the selected channel");
                plan = d.Plans.Open("official", $"kiln-runtime-{KilnVersions.Release(latest.ReleaseId)}.zip", p.Id);
                var sha = await releases.DownloadAsync(latest.ReleaseId, plan.Zip, d.Settings.Current.MaxDownloadBytes, ctx.Aborted).ConfigureAwait(false);
                var response = await MakePlanAsync(ctx, p, plan, sha, null, d).ConfigureAwait(false);
                if (response.Status != 201) return response;
                if (plan.Kind != "kiln" || plan.Version != latest.Version)
                {
                    d.Plans.Remove(plan.Id);
                    return OpsHttp.Fail(422, "wrong_package", "the release is not the expected Kiln runtime bundle");
                }
                plan.RuntimeChecksumVerified = true;
                OpsHttp.Audit(d.Auth.Audit, "updates.kiln_download", p, ctx.ClientAddress, true, null, audit);
                return response;
            }
            catch (OperationCanceledException)
            {
                if (plan is not null) d.Plans.Remove(plan.Id);
                throw;
            }
            catch (Exception e) when (e is DownloadRefusedException or KilnUpdateRefusedException or System.Text.Json.JsonException or IOException or InvalidOperationException)
            {
                if (plan is not null) d.Plans.Remove(plan.Id);
                OpsHttp.Audit(d.Auth.Audit, "updates.kiln_download", p, ctx.ClientAddress, false, "download_refused", audit);
                return OpsHttp.Fail(422, "download_refused", e.Message);
            }
            finally { downloads.Release(); }
        });
    }
}
#endif
