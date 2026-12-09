// SPDX-License-Identifier: MIT
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kilnwarden.Auth;
using Kilnwarden.Config;
using Kilnwarden.Hosting;
using Kilnwarden.Http;
using Kilnwarden.Kap;
using Kilnwarden.Modules;
using Kilnwarden.Routing;
using Kilnwarden.Storage;

namespace Kilnwarden.Ops;

/// <summary>A checked package waiting to be staged (or an upload still receiving bytes).</summary>
public sealed class PackagePlan
{
    public string Id { get; init; } = "";
    public string Kind { get; set; } = "";
    public string? ModId { get; set; }
    public string? Name { get; set; }
    public string Version { get; set; } = "";
    public string? Current { get; set; }
    public string? Folder { get; set; }
    public bool IsPackage { get; set; }
    public int Files { get; set; }
    public long Bytes { get; set; }
    public string Sha256 { get; set; } = "";
    public string SourceType { get; init; } = "";
    public string SourceName { get; init; } = "";
    public List<string> Warnings { get; } = [];
    public SignatureCheck Signature { get; set; } = SignatureCheck.Unsigned;

    /// <summary>What it is and where it goes (<see cref="ModKinds"/>): a plan is always one the panel can stage.</summary>
    public ModDetection? Detected { get; set; }

    /// <summary>install (a mod not on this server yet), update, or kiln (a Kiln update).</summary>
    public string Change => Kind == "kiln" ? "kiln" : Current is null ? "install" : "update";

    public DateTimeOffset Created { get; init; }
    public DateTimeOffset Expires { get; set; }

    internal string Dir { get; init; } = "";
    internal string Zip => Path.Combine(Dir, "package.zip");
    internal string? PackageEntry { get; set; }
    internal string? PackageSha256 { get; set; }

    // an upload in progress (not a plan yet)
    internal bool Receiving { get; set; }
    internal long Size { get; init; }
    internal long Received { get; set; }
    internal string? Expected { get; init; }

    /// <summary>The .minisig text given with the upload (or at its finish).</summary>
    internal string? SignatureText { get; set; }

    // Only the official updater sets this, after checking the published SHA256SUMS (checksum-only owner decision).
    internal volatile bool RuntimeChecksumVerified = false;
    internal bool VisibleTo(WebPrincipal p) => SourceType != "official" || (p.IsOwner && RuntimeChecksumVerified);
    internal string Owner { get; init; } = "";
    internal readonly SemaphoreSlim Lock = new(1, 1);

    public JsonObject Describe() => new()
    {
        ["id"] = Id, ["kind"] = Kind, ["modId"] = ModId, ["name"] = Name, ["version"] = Version, ["current"] = Current, ["folder"] = Folder,
        ["package"] = IsPackage, ["files"] = Files, ["bytes"] = Bytes, ["sha256"] = Sha256,
        ["source"] = new JsonObject { ["type"] = SourceType, [SourceType == "url" ? "url" : "name"] = SourceName },
        ["warnings"] = new JsonArray([.. Warnings.Select(w => (JsonNode)w)]),
        ["signature"] = new JsonObject
        {
            ["state"] = Signature.State, ["key"] = Signature.Key, ["keyId"] = Signature.KeyId, ["trustedComment"] = Signature.TrustedComment,
        },
        ["detected"] = Detected?.Describe(), ["change"] = Change,
        ["created"] = Created.ToString("O"), ["expiresAt"] = Expires.ToString("O"),
    };
}

/// <summary>Uploads and plans in memory, their bytes in updates/scratch/&lt;id&gt;; at most <see cref="MaxOpen"/> at a
/// time, gone after <see cref="Lifetime"/>. The scratch folder is emptied at start.</summary>
internal sealed class PlanStore(DataStore data, TimeProvider time)
{
    public const int MaxOpen = 4;
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);
    private readonly object _gate = new();
    private readonly Dictionary<string, PackagePlan> _plans = new(StringComparer.Ordinal);

    public string Scratch => data.PathOf("updates/scratch");

    public void Reset()
    {
        try
        {
            if (Directory.Exists(Scratch)) Directory.Delete(Scratch, true);
        }
        catch (IOException)
        {
        }
        Directory.CreateDirectory(Scratch);
    }

    public PackagePlan Open(string sourceType, string sourceName, string owner, long size = 0, string? expected = null, bool receiving = false)
    {
        lock (_gate)
        {
            Expire();
            if (_plans.Count >= MaxOpen) throw new InvalidOperationException($"at most {MaxOpen} uploads and plans at a time: stage or remove one");
            var id = "p-" + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8));
            var now = time.GetUtcNow();
            var plan = new PackagePlan
            {
                Id = id, SourceType = sourceType, SourceName = sourceName, Owner = owner, Size = size, Expected = expected, Receiving = receiving,
                Created = now, Expires = now + Lifetime, Dir = Path.Combine(Scratch, id),
            };
            Directory.CreateDirectory(plan.Dir);
            _plans[id] = plan;
            return plan;
        }
    }

    public PackagePlan? Find(string? id)
    {
        lock (_gate)
        {
            Expire();
            return id is not null && _plans.TryGetValue(id, out var p) ? p : null;
        }
    }

    public IReadOnlyList<PackagePlan> All
    {
        get
        {
            lock (_gate)
            {
                Expire();
                return [.. _plans.Values.Where(p => !p.Receiving).OrderBy(p => p.Created)];
            }
        }
    }

    public void Remove(string id)
    {
        PackagePlan? p;
        lock (_gate)
            if (_plans.Remove(id, out p)) Delete(p.Dir);
    }

    public void Expire()
    {
        lock (_gate)
        {
            var now = time.GetUtcNow();
            foreach (var p in _plans.Values.Where(p => p.Expires <= now).ToList())
            {
                _plans.Remove(p.Id);
                Delete(p.Dir);
            }
        }
    }

    internal static void Delete(string path)
    {
        try
        {
            var attr = File.GetAttributes(path);
            if ((attr & FileAttributes.ReparsePoint) != 0)
            {
                if ((attr & FileAttributes.Directory) != 0) Directory.Delete(path, recursive: false);
                else File.Delete(path);
                return;
            }
            if ((attr & FileAttributes.Directory) != 0) Directory.Delete(path, recursive: true);
            else File.Delete(path);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
        }
    }
}

/// <summary>The mod-updates module (docs/step2-lane-b-ops.md "Mod updates"): status, uploads, URL fetches, plans,
/// staging through Kiln.Admin's update_* ops, removal (update_remove, Kiln 0.2.0-dev.31.31), cancel, rollback, the
/// session's mod lifecycle ops, the source allowlist. Installing, updating and removing mods is code that runs in the
/// server: an owner account's, or a role's the owner gives <see cref="Install"/> by name (never by a wildcard), each time
/// with a recent proof (at the upload's start and at staging; the upload's chunks belong to the account that opened it).
/// A Kiln update stays an owner account's.</summary>
internal static partial class UpdateRoutes
{
    public const string ModuleId = "updates";
    public const string View = "updates.view", Install = "updates.install", Sources = "updates.sources";
    public const string Switch = "updates.switch";

    /// <summary>The webhook event of a change staged for the next start (install, update, removal, rollback).</summary>
    public const string StagedTopic = "mod.staged";
    public const int ChunkBytes = 512 << 10;
    public static readonly string IncomingPrefix = Product.ModId + "-";

    public static ModuleSpec Spec() => new()
    {
        Id = ModuleId, Title = "Mod updates", Icon = "package-check",
        Description = "Installed mods, installs, updates and removals staged for the next start, rollbacks; packages dropped or uploaded, or from an allowed URL, checked first",
        Permissions =
        [
            new PermissionSpec(View, "See mods, staged changes and rollbacks") { DefaultRole = BuiltinRole.Admin },
            new PermissionSpec(Install, "Install, update and remove mods: code that runs in the server (owner accounts; another role only when the owner names this permission in it)")
            {
                DefaultRole = BuiltinRole.Owner, Sensitive = true,
            },
            new PermissionSpec(Sources, "Change where packages may come from (owner accounts only)") { DefaultRole = BuiltinRole.Owner, Sensitive = true },
            new PermissionSpec(Switch, "Switch mods on or off for the next start (owner accounts only)") { DefaultRole = BuiltinRole.Owner, Sensitive = true },
        ],
        // page id "updates" (the KAP mods module owns the page id "mods"); both open the web app's /mods page
        Pages = [new PageSpec("updates", "Mods", PageKind.Builtin, "updates") { Icon = "puzzle", Permission = View, Order = 80 }],
    };

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")]
    private static partial Regex FolderRe();

    [GeneratedRegex("^[0-9a-f]{64}$")]
    private static partial Regex ShaRe();

    [GeneratedRegex("^(kiln|mod\\.[A-Za-z0-9][A-Za-z0-9._-]{0,63})$")]
    private static partial Regex UnitRe();

    public sealed record Deps(PlanStore Plans, SettingsStore<UpdateSettings> Settings, SettingsStore<ServerSettings> Server, AuthService Auth, KapClient Kap,
        IPackageDownloader Downloader, WebAdminEnvironment Env, TimeProvider Time, IWebAdminLog Log, Func<string>? Incoming = null,
        Events.PanelEvents? Events = null);

    /// <summary>May install, update and remove mods: an owner account, or a role that names <see cref="Install"/> itself
    /// in its grants (a wildcard such as updates.* does not count: the owner gives this on purpose) and does not revoke it.
    /// Never a restricted session.</summary>
    internal static bool CanInstall(WebPrincipal p) =>
        p.Restriction == Restriction.None &&
        (p.IsOwner || p.Roles.Any(r => r.Grants.Contains(Install, StringComparer.Ordinal) && !PermissionPattern.Any(r.Revokes, Install)));

    /// <summary>Why <paramref name="p"/> may not install now, or null: not an installer (owner_only), the mods module
    /// switched off, or (<paramref name="recent"/>) no recent proof (reauth_required).</summary>
    private static HttpResponse? InstallRefused(WebPrincipal p, Deps d, bool recent = true)
    {
        if (!CanInstall(p)) return OwnerOnly();
        if (!d.Auth.Registry.IsEnabled("mods")) return OpsHttp.Fail(403, "forbidden", "the mods module is switched off");
        if (recent && !d.Auth.RecentlyAuthenticated(p)) return OpsHttp.Reauth();
        return null;
    }

    public static void Map(ModuleRegistration m, Deps d, SettingsStore<KilnUpdateSettings>? kilnSettings = null)
    {
        // one download at a time per panel, including official runtime downloads
        var downloads = new SemaphoreSlim(1, 1);
#if !KILNWARDEN_NEXUS
        if (kilnSettings is not null) MapKiln(m, d, kilnSettings, downloads);
#endif
        m.MapGet("", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            var o = new JsonObject
            {
                ["plans"] = new JsonArray([.. d.Plans.All.Where(x => x.VisibleTo(p)).Select(x => (JsonNode)x.Describe())]),
                ["restart"] = d.Kap.Session?.Restart?.DeepClone(),
                ["limits"] = new JsonObject
                {
                    ["maxUploadBytes"] = d.Settings.Current.MaxUploadBytes, ["maxDownloadBytes"] = d.Settings.Current.MaxDownloadBytes, ["chunkBytes"] = Chunk(d),
                },
                ["allowedOrigins"] = new JsonArray([.. d.Settings.Current.AllowedOrigins.Select(x => (JsonNode)x)]),
                ["owner"] = p.IsOwner,
                ["install"] = CanInstall(p),
                // removal needs Kiln.Admin's update_remove (Kiln 0.2.0-dev.31.31)
                ["canRemove"] = d.Kap.Session?.Ops.Contains("update_remove") == true,
                ["folders"] = ModSwitch.Folders(ModSwitch.ModsDirectory(d.Env), d.Env),
            };
            foreach (var (key, op) in new[] { ("mods", "mods"), ("updates", "update_list") })
            {
                var g = KapGate.CheckOp(p, op, null, d.Auth.Registry, d.Auth.Now);
                if (!g.Allowed)
                {
                    o[key] = new JsonObject { ["error"] = new JsonObject { ["code"] = g.Code, ["message"] = g.Message } };
                    continue;
                }
                var r = await d.Kap.CallAsync(p.Caller(), op, null, ctx.Aborted).ConfigureAwait(false);
                o[key] = r.Ok ? r.Data?.DeepClone() : new JsonObject { ["error"] = new JsonObject { ["code"] = r.Code, ["message"] = r.Error } };
            }
            return HttpResponse.Json(o);
        });
        m.MapGet("/plans/{id}", RouteAccess.Requires(View), ctx =>
            ValueTask.FromResult(d.Plans.Find(ctx.RouteValue("id")) is { Receiving: false } plan && plan.VisibleTo(OpsHttp.User(ctx)) ? HttpResponse.Json(plan.Describe()) : HttpResponse.NotFound()));
        m.MapDelete("/plans/{id}", RouteAccess.Requires(View), ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (!CanInstall(p)) return ValueTask.FromResult(OwnerOnly());
            var plan = d.Plans.Find(ctx.RouteValue("id"));
            if (plan is null || !plan.VisibleTo(p)) return ValueTask.FromResult(HttpResponse.NotFound());
            d.Plans.Remove(plan.Id);
            OpsHttp.Audit(d.Auth.Audit, "updates.plan_remove", p, ctx.ClientAddress, true, null, new JsonObject { ["plan"] = plan.Id });
            return ValueTask.FromResult(HttpResponse.Empty());
        });

        // ---- uploads: open, chunks, finish
        // the start of an upload asks for the proof (before any bytes); its chunks and its finish are the opener's
        m.MapPost("/uploads", RouteAccess.Requires(View), ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (InstallRefused(p, d) is { } refused) return ValueTask.FromResult(refused);
            var b = OpsHttp.Body(ctx);
            var name = Path.GetFileName(OpsHttp.Str(b, "name") ?? "");
            var size = OpsHttp.Long(b, "size") ?? -1;
            var sha = OpsHttp.Str(b, "sha256")?.ToLowerInvariant();
            if (!OpsHttp.IsOneLine(name, 128) || name.Length == 0) return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", "name: the file's name (1 to 128 characters)"));
            if (size < 1 || size > d.Settings.Current.MaxUploadBytes)
                return ValueTask.FromResult(OpsHttp.Fail(422, "too_large", $"size: 1 to {d.Settings.Current.MaxUploadBytes} bytes (updates.json maxUploadBytes)"));
            if (sha is not null && sha.Length > 0 && !ShaRe().IsMatch(sha)) return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", "sha256: 64 hex digits"));
            var sig = OpsHttp.Str(b, "signature");
            if (sig is { Length: > Minisign.MaxSignatureText }) return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", "signature: a .minisig file's text (at most 4 KiB)"));
            PackagePlan plan;
            try
            {
                plan = d.Plans.Open("upload", name, p.Id, size, string.IsNullOrEmpty(sha) ? null : sha, receiving: true);
            }
            catch (InvalidOperationException e)
            {
                return ValueTask.FromResult(OpsHttp.Fail(409, "limit", e.Message));
            }
            plan.SignatureText = string.IsNullOrWhiteSpace(sig) ? null : sig;
            File.Create(plan.Zip).Dispose();
            return ValueTask.FromResult(HttpResponse.Json(new JsonObject
            {
                ["id"] = plan.Id, ["chunkBytes"] = Chunk(d), ["expiresAt"] = plan.Expires.ToString("O"),
            }, 201));
        });
        m.MapPut("/uploads/{id}", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (!CanInstall(p)) return OwnerOnly();
            var plan = d.Plans.Find(ctx.RouteValue("id"));
            if (plan is not { Receiving: true } || plan.Owner != p.Id) return HttpResponse.NotFound();
            if (!ctx.Request.QueryValues.TryGetValue("offset", out var off) || !long.TryParse(off, out var offset)) throw new HttpError(400, "?offset=<bytes received so far>");
            var body = ctx.Request.Body;
            if (body.Length == 0 || body.Length > Chunk(d)) return OpsHttp.Fail(413, "too_large", $"a chunk is 1 to {Chunk(d)} bytes");
            await plan.Lock.WaitAsync(ctx.Aborted).ConfigureAwait(false);
            try
            {
                if (offset != plan.Received) return OpsHttp.Fail(409, "offset", $"expected offset {plan.Received}");
                if (plan.Received + body.Length > plan.Size) return OpsHttp.Fail(413, "too_large", "more bytes than the upload declared");
                await using (var fs = new FileStream(plan.Zip, FileMode.Append, FileAccess.Write, FileShare.None))
                    await fs.WriteAsync(body, ctx.Aborted).ConfigureAwait(false);
                plan.Received += body.Length;
                return HttpResponse.Json(new JsonObject { ["received"] = plan.Received });
            }
            finally
            {
                plan.Lock.Release();
            }
        });
        m.MapPost("/uploads/{id}/finish", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (!CanInstall(p)) return OwnerOnly();
            var plan = d.Plans.Find(ctx.RouteValue("id"));
            if (plan is not { Receiving: true } || plan.Owner != p.Id) return HttpResponse.NotFound();
            var fb = OpsHttp.Body(ctx);
            var expectId = OpsHttp.Str(fb, "expectId");
            if (OpsHttp.Str(fb, "signature") is { } fsig)
            {
                if (fsig.Length > Minisign.MaxSignatureText) return OpsHttp.Fail(422, "invalid", "signature: a .minisig file's text (at most 4 KiB)");
                if (!string.IsNullOrWhiteSpace(fsig)) plan.SignatureText = fsig;
            }
            await plan.Lock.WaitAsync(ctx.Aborted).ConfigureAwait(false);
            try
            {
                if (plan.Received != plan.Size) return OpsHttp.Fail(409, "incomplete", $"{plan.Received} of {plan.Size} bytes received");
                plan.Receiving = false;
            }
            finally
            {
                plan.Lock.Release();
            }
            return await MakePlanAsync(ctx, p, plan, plan.Expected, expectId, d).ConfigureAwait(false);
        });

        // ---- a URL
        m.MapPost("/fetch", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (InstallRefused(p, d) is { } refused) return refused;
            var b = OpsHttp.Body(ctx);
            var sha = OpsHttp.Str(b, "sha256")?.ToLowerInvariant();
            if (!Uri.TryCreate(OpsHttp.Str(b, "url"), UriKind.Absolute, out var url)) return OpsHttp.Fail(422, "invalid", "url: an https URL");
            if (sha is null || !ShaRe().IsMatch(sha)) return OpsHttp.Fail(422, "invalid", "sha256: the package's SHA-256 (64 hex digits) is required for a URL");
            var sigText = OpsHttp.Str(b, "signature");
            if (sigText is { Length: > Minisign.MaxSignatureText }) return OpsHttp.Fail(422, "invalid", "signature: a .minisig file's text (at most 4 KiB)");
            Uri? sigUrl = null;
            if (OpsHttp.Str(b, "signatureUrl") is { Length: > 0 } su && !Uri.TryCreate(su, UriKind.Absolute, out sigUrl))
                return OpsHttp.Fail(422, "invalid", "signatureUrl: an https URL (the package's .minisig)");
            var settings = d.Settings.Current;
            if (sigUrl is not null && UrlPolicy.Problem(sigUrl, settings.AllowedOrigins) is { } sigWhy) return OpsHttp.Fail(422, "source_refused", "signatureUrl: " + sigWhy);
            var shown = OpsHttp.SafeUrl(url);
            if (UrlPolicy.Problem(url, settings.AllowedOrigins) is { } why)
            {
                OpsHttp.Audit(d.Auth.Audit, "updates.fetch", p, ctx.ClientAddress, false, "source_refused", new JsonObject { ["url"] = shown });
#if KILNWARDEN_NEXUS
                if (why == UrlPolicy.NexusManual) return OpsHttp.Fail(422, "nexus_manual", why);
#endif
                return OpsHttp.Fail(422, "source_refused", why);
            }
            PackagePlan plan;
            try
            {
                plan = d.Plans.Open("url", shown, p.Id);
            }
            catch (InvalidOperationException e)
            {
                return OpsHttp.Fail(409, "limit", e.Message);
            }
            if (!await downloads.WaitAsync(0, ctx.Aborted).ConfigureAwait(false))
            {
                d.Plans.Remove(plan.Id);
                return OpsHttp.Fail(409, "busy", "another download is running");
            }
            try
            {
                var final = await d.Downloader.DownloadAsync(url, plan.Zip, settings.MaxDownloadBytes, settings.AllowedOrigins, ctx.Aborted).ConfigureAwait(false);
                if (final != url) plan.Warnings.Add($"redirected to {OpsHttp.SafeUrl(final)}");
                if (sigUrl is not null)
                {
                    var sigFile = Path.Combine(Path.GetDirectoryName(plan.Zip)!, "package.minisig");
                    await d.Downloader.DownloadAsync(sigUrl, sigFile, Minisign.MaxSignatureText, settings.AllowedOrigins, ctx.Aborted).ConfigureAwait(false);
                    sigText = await File.ReadAllTextAsync(sigFile, ctx.Aborted).ConfigureAwait(false);
                }
                plan.SignatureText = string.IsNullOrWhiteSpace(sigText) ? null : sigText;
            }
            catch (DownloadRefusedException e)
            {
                d.Plans.Remove(plan.Id);
                OpsHttp.Audit(d.Auth.Audit, "updates.fetch", p, ctx.ClientAddress, false, "download_failed", new JsonObject { ["url"] = shown });
                d.Log.Warn($"updates: fetching {shown} for {p.Name} failed: {e.Message}");
                return OpsHttp.Fail(502, "download_failed", e.Message);
            }
            finally
            {
                downloads.Release();
            }
            return await MakePlanAsync(ctx, p, plan, sha, OpsHttp.Str(b, "expectId"), d).ConfigureAwait(false);
        });

        // ---- stage, cancel, rollback
        m.MapPost("/plans/{id}/stage", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (InstallRefused(p, d) is { } refused) return refused;
            var plan = d.Plans.Find(ctx.RouteValue("id"));
            if (plan is not { Receiving: false } || !plan.VisibleTo(p)) return HttpResponse.NotFound();
            if (plan.Kind == "kiln" && !p.IsOwner) return OpsHttp.Fail(403, "owner_only", "only an owner account may stage a Kiln update");
            if (plan.Detected is { Installable: false } no) return OpsHttp.Fail(422, no.Refusal!, no.Message ?? "the panel does not stage this package");
            var b = OpsHttp.Body(ctx);
            if (OpsHttp.Str(b, "sha256")?.ToLowerInvariant() != plan.Sha256)
                return OpsHttp.Fail(422, "checksum", "sha256: send the plan's SHA-256 to confirm what you checked");
            var label = OpsHttp.Str(b, "label");
            if (label is not null && !OpsHttp.IsOneLine(label, 120)) return OpsHttp.Fail(422, "invalid", "label: at most 120 characters, one line");
            if (d.Settings.Current.RequireSignature && plan.Signature.State != "verified" && !plan.RuntimeChecksumVerified)
                return OpsHttp.Fail(409, "signature_required", "this server stages only packages a trusted key signed (updates.json requireSignature)");
            var args = new JsonObject { ["kind"] = plan.Kind };
            if (!await plan.Lock.WaitAsync(0, ctx.Aborted).ConfigureAwait(false)) return OpsHttp.Fail(409, "busy", "this plan is being staged");
            var sw = Stopwatch.StartNew();
            string? target = null;
            KapResult? r = null;
            var audit = new JsonObject
            {
                ["plan"] = plan.Id, ["kind"] = plan.Kind, ["modId"] = plan.ModId, ["version"] = plan.Version, ["sha256"] = plan.Sha256,
                ["source"] = plan.SourceType, ["from"] = plan.SourceName, ["signature"] = plan.Signature.State, ["signedBy"] = plan.Signature.Key,
                ["change"] = plan.Change, ["installed"] = plan.Current, ["target"] = plan.Detected?.Target, ["files"] = plan.Files, ["bytes"] = plan.Bytes,
            };
            try
            {
                // the scratch copy is what was checked; refuse when it changed since
                if (PackageArchive.Sha256File(plan.Zip) != plan.Sha256) return OpsHttp.Fail(409, "checksum", "the package changed since it was checked: upload it again");
                var incoming = await IncomingAsync(p, d, ctx.Aborted).ConfigureAwait(false);
                if (incoming.Problem is { } bad) return OpsHttp.Fail(409, "incoming", bad);
                if (plan.IsPackage)
                {
                    var sourceName = IncomingPrefix + plan.Id + ".kiln";
                    var dest = Path.Combine(incoming.Path!, sourceName);
                    (string Path, string Sha256, long Size) pkg;
                    try
                    {
                        pkg = plan.PackageEntry is { } entry
                            ? PackageArchive.ExtractSinglePackage(plan.Zip, entry, dest, d.Settings.Current.Limits)
                            : PackageArchive.CopyPackage(plan.Zip, dest);
                    }
                    catch (ArchiveRefusedException e)
                    {
                        return OpsHttp.Fail(422, "archive", e.Message);
                    }
                    target = dest;
                    var expectedPkgSha = plan.PackageSha256 ?? plan.Sha256;
                    if (!string.Equals(pkg.Sha256, expectedPkgSha, StringComparison.Ordinal))
                        return OpsHttp.Fail(409, "checksum", "the package changed since it was checked: upload it again");
                    args["source"] = sourceName;
                    args["files"] = new JsonArray(new JsonObject { ["path"] = sourceName, ["sha256"] = pkg.Sha256 });
                }
                else
                {
                    var dest = Path.Combine(incoming.Path!, IncomingPrefix + plan.Id);
                    var existed = Directory.Exists(dest) || File.Exists(dest) || new FileInfo(dest).LinkTarget is not null;
                    if (!existed) target = dest;
                    IReadOnlyList<(string Path, string Sha256, long Size)> files;
                    try
                    {
                        files = PackageArchive.Extract(plan.Zip, dest, d.Settings.Current.Limits);
                    }
                    catch (ArchiveRefusedException e)
                    {
                        return OpsHttp.Fail(422, "archive", e.Message);
                    }
                    args["source"] = IncomingPrefix + plan.Id;
                    args["files"] = new JsonArray([.. files.Select(f => (JsonNode)new JsonObject { ["path"] = f.Path, ["sha256"] = f.Sha256 })]);
                }
                args["label"] = label ?? $"{Product.ModId}: {plan.SourceType} {Path.GetFileName(plan.SourceName)}";
                if (plan.Kind == "mod") args["id"] = plan.ModId;
                else args["sha256"] = plan.Sha256;
                r = await d.Kap.CallAsync(p.Caller(), "update_stage", args, ctx.Aborted).ConfigureAwait(false);
                if (r.Ok)
                {
                    d.Plans.Remove(plan.Id);
                    var unit = r.Data is JsonObject ro ? KapFrames.Str(ro, "unit") : null;
                    audit["unit"] = unit;
                    Staged(d, p, plan.Change, plan.Kind == "kiln" ? "kiln" : plan.ModId, plan.Version, plan.Current, plan.Sha256, plan.SourceName);
                }
                return r.Ok ? HttpResponse.Json(r.Data?.DeepClone() ?? new JsonObject()) : OpsHttp.KapFailed(r);
            }
            finally
            {
                plan.Lock.Release();
                // Kiln.Admin copies from incoming, never moves: the temp folder or .kiln goes, unless a timed-out staging may still be copying
                if (target is not null && r?.Code != "timeout") PlanStore.Delete(target);
                OpsHttp.Audit(d.Auth.Audit, "updates.stage", p, ctx.ClientAddress, r?.Ok == true, r is null ? "not_sent" : r.Ok ? null : r.Code, audit,
                    sw.Elapsed.TotalMilliseconds);
            }
        });
        foreach (var (verb, op) in new[] { ("cancel", "update_cancel"), ("rollback", "update_rollback") })
            m.MapPost($"/units/{{unit}}/{verb}", RouteAccess.Requires(View), async ctx =>
            {
                var p = OpsHttp.User(ctx);
                if (InstallRefused(p, d) is { } refused) return refused;
                var unit = ctx.RouteValue("unit");
                if (!UnitRe().IsMatch(unit)) return OpsHttp.Fail(422, "invalid", "unit: kiln or mod.<folder or package.kiln>");
                if (unit == "kiln" && !p.IsOwner) return OpsHttp.Fail(403, "owner_only", "only an owner account may change a Kiln update");
                var res = await InstallKapAsync(ctx, p, d, op, new JsonObject { ["unit"] = unit }, "updates." + verb).ConfigureAwait(false);
                if (verb == "rollback" && res.Ok)
                    Staged(d, p, "rollback", unit == "kiln" ? "kiln" : unit["mod.".Length..], res.Data is JsonObject o ? KapFrames.Str(o, "to") : null,
                        res.Data is JsonObject f ? KapFrames.Str(f, "from") : null, null, null);
                return res.Response;
            });

        // ---- removal: the mod folder or .kiln package goes at the next start, kept for one rollback (Kiln.Admin's update_remove)
        m.MapPost("/mods/remove", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (InstallRefused(p, d) is { } refused) return refused;
            var b = OpsHttp.Body(ctx);
            var folder = OpsHttp.Str(b, "folder");
            var id = OpsHttp.Str(b, "id");
            if (folder is null || !FolderRe().IsMatch(folder)) return OpsHttp.Fail(422, "invalid", "folder: a mod folder or .kiln file name under kiln/mods");
            if (id is not null && !PackageArchive.IdRe().IsMatch(id)) return OpsHttp.Fail(422, "invalid", "id: a mod id");
            var mods = ModSwitch.ModsDirectory(d.Env);
            var info = ModSwitch.Folders(mods, d.Env).OfType<JsonObject>().FirstOrDefault(f => KapFrames.Str(f, "folder") == folder);
            if (info is null) return OpsHttp.Fail(404, "not_found", $"there is no mod {folder} in kiln/mods");
            if (KapFrames.Str(info, "locked") is not null)
                return OpsHttp.Fail(409, "needed_by_the_panel", "the panel needs this mod to work: it cannot remove it (use the Kiln Launcher, or remove it by hand while the server is stopped)");
            if (ModSwitch.IsPackage(folder))
            {
                var onPath = Path.Combine(mods, folder);
                var offPath = Path.Combine(ModSwitch.DisabledPackages(mods), folder);
                if (File.Exists(onPath) && File.Exists(offPath))
                {
                    var (offId, _, _) = ModSwitch.PackageManifest(offPath);
                    if (ModSwitch.Needed(offPath, offId, d.Env))
                        return OpsHttp.Fail(409, "needed_by_the_panel", "the panel needs this mod to work: it cannot remove it (use the Kiln Launcher, or remove it by hand while the server is stopped)");
                    return OpsHttp.Fail(409, "both", $"kiln/mods/{folder} and kiln/disabled/kiln/{folder} are both there (one mod switched on and off): remove one by hand");
                }
            }
            if (d.Kap.Session is { } s && !s.Ops.Contains("update_remove"))
                return OpsHttp.Fail(409, "kiln_too_old", "removing a mod needs Kiln 0.2.0-dev.31.31 or later on this server (Kiln.Admin's update_remove): update Kiln first, or remove the mod by hand while the server is stopped");
            var target = OpsHttp.Bool(info, "package") == true && OpsHttp.Bool(info, "disabled") == true ? $"kiln/disabled/kiln/{folder}" : $"kiln/mods/{folder}";
            var args = new JsonObject { ["folder"] = folder, ["id"] = id, ["label"] = $"{Product.ModId}: removed in the panel" };
            if (id is null) args.Remove("id");
            var res = await InstallKapAsync(ctx, p, d, "update_remove", args, "updates.remove",
                new JsonObject { ["folder"] = folder, ["id"] = id ?? KapFrames.Str(info, "id"), ["version"] = KapFrames.Str(info, "version"), ["target"] = target })
                .ConfigureAwait(false);
            if (res.Ok) Staged(d, p, "remove", id ?? KapFrames.Str(info, "id") ?? folder, null, KapFrames.Str(info, "version"), null, null);
            return res.Response;
        });

        // ---- this session's mod lifecycle (Kiln.Admin's own ops and permissions)
        foreach (var (verb, op, field) in new[] { ("load", "mod_load", "folder"), ("unload", "mod_unload", "id"), ("reload", "mod_reload", "id") })
            m.MapPost($"/mods/{verb}", RouteAccess.Requires(View), async ctx =>
            {
                var p = OpsHttp.User(ctx);
                var v = OpsHttp.Str(OpsHttp.Body(ctx), field);
                if (v is null || !FolderRe().IsMatch(v)) return OpsHttp.Fail(422, "invalid", $"{field}: a mod {(field == "id" ? "id" : "folder name")}");
                return await KapAsync(ctx, p, d, op, new JsonObject { [field] = v }, "updates.mod_" + verb).ConfigureAwait(false);
            });

        // ---- persistent switches: a .disabled file in the mod's folder (Kiln skips that folder at the next start)
        m.MapPost("/mods/switch", RouteAccess.Requires(Switch), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (!p.IsOwner) return OwnerOnly();
            var b = OpsHttp.Body(ctx);
            var folder = OpsHttp.Str(b, "folder");
            if (b["enabled"] is not JsonValue ev || !ev.TryGetValue<bool>(out var enabled)) return OpsHttp.Fail(422, "invalid", "enabled: true or false");
            var now = b["now"] is JsonValue nv && nv.TryGetValue<bool>(out var n) && n;
            if (folder is null || !FolderRe().IsMatch(folder)) return OpsHttp.Fail(422, "invalid", "folder: a folder name under kiln/mods");
            var audit = new JsonObject { ["folder"] = folder, ["enabled"] = enabled, ["now"] = now };
            ModSwitch.Result result;
            try
            {
                result = ModSwitch.Set(ModSwitch.ModsDirectory(d.Env), d.Env, folder, !enabled, $"{Product.ModId} (web:{p.Name})", d.Time.GetUtcNow());
            }
            catch (ModSwitchException e)
            {
                OpsHttp.Audit(d.Auth.Audit, "updates.mod_switch", p, ctx.ClientAddress, false, e.Code, audit);
                return OpsHttp.Fail(e.Status, e.Code, e.Message);
            }
            OpsHttp.Audit(d.Auth.Audit, "updates.mod_switch", p, ctx.ClientAddress, true, null, audit);
            var o = new JsonObject { ["folder"] = folder, ["id"] = result.Id, ["enabled"] = enabled, ["changed"] = result.Changed, ["now"] = null };
            if (now)
            {
                // this session too, through Kiln.Admin's own ops and permissions (mod_load takes the folder, mod_unload the id)
                var (op, field, value) = enabled ? ("mod_load", "folder", folder) : ("mod_unload", "id", result.Id ?? folder);
                var r = await KapAsync(ctx, p, d, op, new JsonObject { [field] = value }, "updates.mod_" + (enabled ? "load" : "unload")).ConfigureAwait(false);
                o["now"] = r.Status == 200 ? new JsonObject { ["ok"] = true } : new JsonObject { ["ok"] = false, ["status"] = r.Status };
            }
            return HttpResponse.Json(o);
        });

        // ---- sources
        m.MapGet("/sources", RouteAccess.Requires(View), _ =>
            ValueTask.FromResult(HttpResponse.Json(new { settings = d.Settings.Current, problems = d.Settings.Problems })));
        m.MapPut("/sources", RouteAccess.Requires(Sources), ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (!p.IsOwner) return ValueTask.FromResult(OwnerOnly());
            var next = ctx.ReadJson<UpdateSettings>();
            try
            {
                d.Settings.Save(next);
            }
            catch (ArgumentException e)
            {
                return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", e.Message));
            }
            OpsHttp.Audit(d.Auth.Audit, "updates.sources", p, ctx.ClientAddress, true, null,
                new JsonObject
                {
                    ["allowedOrigins"] = new JsonArray([.. next.AllowedOrigins.Select(o => (JsonNode)o)]),
                    ["trustedKeys"] = new JsonArray([.. next.Keys().Select(k => (JsonNode)$"{k.Name} ({k.KeyIdText})")]), ["requireSignature"] = next.RequireSignature,
                });
            return ValueTask.FromResult(HttpResponse.Json(new { ok = true }));
        });
    }

    private static HttpResponse OwnerOnly() =>
        OpsHttp.Fail(403, "owner_only", "only an owner account, or a role the owner gave updates.install by name, may install, update or remove mods");

    /// <summary>A staging op for an installer (<see cref="InstallRefused"/> passed): Kiln.Admin's op as this user, audited
    /// (<paramref name="audit"/>: what to record, default the args).</summary>
    private static async Task<(bool Ok, JsonNode? Data, HttpResponse Response)> InstallKapAsync(RequestContext ctx, WebPrincipal p, Deps d, string op,
        JsonObject args, string auditOp, JsonObject? audit = null)
    {
        var r = await d.Kap.CallAsync(p.Caller(), op, args, ctx.Aborted).ConfigureAwait(false);
        OpsHttp.Audit(d.Auth.Audit, auditOp, p, ctx.ClientAddress, r.Ok, r.Ok ? null : r.Code, audit ?? (JsonObject)args.DeepClone());
        return (r.Ok, r.Data, r.Ok ? HttpResponse.Json(r.Data?.DeepClone() ?? new JsonObject()) : OpsHttp.KapFailed(r));
    }

    /// <summary>The <see cref="StagedTopic"/> webhook event: who staged what for the next start.</summary>
    private static void Staged(Deps d, WebPrincipal p, string change, string? mod, string? version, string? from, string? sha256, string? file) =>
        d.Events?.Publish(StagedTopic, new JsonObject
        {
            ["by"] = p.Name, ["change"] = change, ["mod"] = mod, ["version"] = version, ["from"] = from, ["sha256"] = sha256,
            ["file"] = file is null ? null : Path.GetFileName(file),
        }, d.Time.GetUtcNow());

    private static int Chunk(Deps d) => (int)Math.Max(4096, Math.Min(ChunkBytes, d.Server.Current.Limits.MaxBodyBytes - 1024));

    private static async Task<HttpResponse> KapAsync(RequestContext ctx, WebPrincipal p, Deps d, string op, JsonObject args, string auditOp)
    {
        var g = KapGate.CheckOp(p, op, args, d.Auth.Registry, d.Auth.Now);
        if (!g.Allowed)
        {
            OpsHttp.Audit(d.Auth.Audit, auditOp, p, ctx.ClientAddress, false, g.Code, (JsonObject)args.DeepClone());
            return OpsHttp.Refused(g);
        }
        var r = await d.Kap.CallAsync(p.Caller(), op, args, ctx.Aborted).ConfigureAwait(false);
        OpsHttp.Audit(d.Auth.Audit, auditOp, p, ctx.ClientAddress, r.Ok, r.Ok ? null : r.Code, (JsonObject)args.DeepClone());
        return r.Ok ? HttpResponse.Json(r.Data?.DeepClone() ?? new JsonObject()) : OpsHttp.KapFailed(r);
    }

    /// <summary>Checks the received bytes (digest, archive, manifest, what kind of mod it is) and turns the upload or
    /// download into a plan. A package the panel does not stage (a client-only mod, another engine's mod, a DLL) is refused
    /// with 422, its code (client_only, not_stageable, ...) and what it is (<c>error.detected</c>).</summary>
    private static async Task<HttpResponse> MakePlanAsync(RequestContext ctx, WebPrincipal p, PackagePlan plan, string? expected, string? expectId, Deps d)
    {
        var audit = new JsonObject { ["plan"] = plan.Id, ["source"] = plan.SourceType, ["from"] = plan.SourceName };
        HttpResponse Refuse(int status, string code, string message, ModDetection? detected = null)
        {
            d.Plans.Remove(plan.Id);
            if (detected is not null) audit["detected"] = detected.Kind;
            OpsHttp.Audit(d.Auth.Audit, "updates.plan", p, ctx.ClientAddress, false, code, audit);
            if (detected is null) return OpsHttp.Fail(status, code, message);
            return HttpResponse.Json(new JsonObject
            {
                ["error"] = new JsonObject { ["code"] = code, ["message"] = message, ["detected"] = detected.Describe() },
            }, status);
        }

        var sha = PackageArchive.Sha256File(plan.Zip);
        audit["sha256"] = sha;
        if (expected is not null && sha != expected) return Refuse(422, "checksum", $"the SHA-256 is {sha}, not the expected {expected}");
        // a zip is a package; a DLL or another file on its own is told apart (what it is, where it would go) and refused
        var magic = new byte[4];
        await using (var head = new FileStream(plan.Zip, FileMode.Open, FileAccess.Read, FileShare.Read))
            _ = await head.ReadAtLeastAsync(magic, 4, throwOnEndOfStream: false, ctx.Aborted).ConfigureAwait(false);
        if (!(magic[0] == 'P' && magic[1] == 'K' && magic[2] is 3 or 5 && magic[3] is 4 or 6))
        {
            ModDetection other;
            if (magic[0] == 'M' && magic[1] == 'Z')
            {
                var len = new FileInfo(plan.Zip).Length;
                other = ModKinds.Dll(plan.SourceName, len <= ModKinds.MaxPeBytes ? await File.ReadAllBytesAsync(plan.Zip, ctx.Aborted).ConfigureAwait(false) : null);
            }
            else other = ModKinds.Other(plan.SourceName);
            return Refuse(422, other.Refusal ?? "unknown", other.Message ?? "not a mod package", other);
        }
        ArchiveInfo info;
        try
        {
            info = PackageArchive.Inspect(plan.Zip, d.Settings.Current.Limits);
        }
        catch (PackageRefusedException e)
        {
            return Refuse(422, e.Code, e.Message, e.Detected);
        }
        catch (ArchiveRefusedException e)
        {
            return Refuse(422, "archive", e.Message);
        }
#if KILNWARDEN_NEXUS
        if (info.Kind == "kiln" && plan.SourceType == "url") return Refuse(422, "nexus_manual", "Update Kiln from Nexus Mods");
#endif
        if (expectId is not null && info.Id != expectId) return Refuse(422, "wrong_package", $"the package is '{info.Id ?? info.Kind}', not '{expectId}'");
        var isPackage = info.Kind == "mod" && (info.Package is not null || ModSwitch.IsPackage(plan.SourceName));
        if (isPackage && info.Prefix.Length > 0)
            return Refuse(422, "archive", "a .kiln package must have kiln.mod.json at its top, not inside a folder");
        if (isPackage && (info.Id is null || !FolderRe().IsMatch(info.Id + ".kiln") || Encoding.UTF8.GetByteCount(info.Id + ".kiln") > 64 || PackageArchive.PathProblem(info.Id + ".kiln") is not null))
            return Refuse(422, "archive", $"mod id '{info.Id}' cannot name a .kiln package file in kiln/mods (at most 64 bytes including .kiln)");
        // a signature that does not match is never accepted; unsigned or an unknown key is the owner's call (or refused
        // at staging while updates.json requireSignature is on)
        var check = Minisign.VerifyFile(plan.SignatureText, plan.Zip, d.Settings.Current.Keys());
        audit["signature"] = check.State;
        if (check.Key is not null) audit["signedBy"] = check.Key;
        if (check.State == "invalid") return Refuse(422, "bad_signature", "the signature does not match this package: " + check.Problem);
        plan.Signature = check;
        if (check.State == "unsigned" && plan.SourceType != "official")
            plan.Warnings.Add(d.Settings.Current.RequireSignature ? "not signed: this server stages signed packages only (updates.json requireSignature)" : "not signed");
        if (check.State == "unknown_key")
            plan.Warnings.Add($"signed by key {check.KeyId}, which is not one of the trusted keys (Mods > Sources)");
        plan.Sha256 = sha;
        plan.Kind = info.Kind;
        plan.IsPackage = isPackage;
        plan.PackageEntry = isPackage ? info.PackageEntry : null;
        plan.PackageSha256 = isPackage ? info.PackageSha256 : null;
        plan.Detected = info.Detected;
        plan.ModId = info.Id;
        plan.Name = info.Name;
        plan.Version = info.Version;
        plan.Files = info.Files.Count;
        plan.Bytes = info.Bytes;
        if (expected is null) plan.Warnings.Add("no expected SHA-256 was given: compare the one shown with the publisher's before you stage it");
        if (info.Prefix.Length > 0) plan.Warnings.Add($"the archive's top folder '{info.Prefix.TrimEnd('/')}' is left out");
        if (info.LeftOut is { Count: > 0 } loose)
            plan.Warnings.Add($"left out, next to the mod's folder: {string.Join(", ", loose.Take(6))}{(loose.Count > 6 ? $" and {loose.Count - 6} more" : "")}");
        // what is installed now (update_list, which staging reads anyway: an installer may see it); unknown when Kiln.Admin
        // cannot say
        var updateList = await d.Kap.CallAsync(p.Caller(), "update_list", null, ctx.Aborted).ConfigureAwait(false);
        var units = updateList is { Ok: true, Data: JsonObject list } && list["units"] is JsonArray ua ? ua.OfType<JsonObject>().ToList() : null;
        if (info.Kind == "kiln")
        {
            if (units is not null)
            {
                var unit = units.FirstOrDefault(u => KapFrames.Str(u, "kind") == "kiln");
                plan.Folder = null;
                plan.Current = unit?["current"] is JsonObject cur ? KapFrames.Str(cur, "version") : null;
                if (unit?["staged"] is JsonObject) plan.Warnings.Add("an update of this unit is already staged: cancel it before you stage this one");
                if (unit?["rollback"] is JsonObject) plan.Warnings.Add("a rollback of this unit is waiting: cancel it before you stage this one");
                if (plan.Current == info.Version) plan.Warnings.Add($"version {info.Version} is the one installed");
            }
            else
            {
                plan.Folder = null;
                plan.Warnings.Add("Kiln.Admin did not say what is installed now");
            }
        }
        else
        {
            var modsDir = ModSwitch.ModsDirectory(d.Env);
            var offDir = ModSwitch.DisabledPackages(modsDir);
            var folders = ModSwitch.Folders(modsDir, d.Env).OfType<JsonObject>().ToList();
            var byFolder = new Dictionary<string, InstalledCopy>(StringComparer.OrdinalIgnoreCase);
            foreach (var f in folders)
            {
                if (!string.Equals(KapFrames.Str(f, "id"), info.Id, StringComparison.OrdinalIgnoreCase)) continue;
                if (KapFrames.Str(f, "folder") is not { } fName) continue;
                var pkg = OpsHttp.Bool(f, "package") == true;
                var disabled = OpsHttp.Bool(f, "disabled") == true;
                var path = pkg && disabled ? $"kiln/disabled/kiln/{fName}" : $"kiln/mods/{fName}";
                byFolder[fName] = new InstalledCopy(fName, pkg, disabled, KapFrames.Str(f, "version"), path);
            }
            List<JsonObject> matchingUnits = [];
            if (units is not null)
            {
                matchingUnits = units.Where(u => KapFrames.Str(u, "kind") == "mod" &&
                    string.Equals(KapFrames.Str(u, "id"), info.Id, StringComparison.OrdinalIgnoreCase)).ToList();
                foreach (var u in matchingUnits)
                {
                    var uFolder = KapFrames.Str(u, "folder");
                    var uVer = u["current"] is JsonObject cur ? KapFrames.Str(cur, "version") : null;
                    var uEnabled = OpsHttp.Bool(u, "enabled");
                    if (uFolder is null || (uVer is null && uEnabled is null)) continue;
                    var uPkg = OpsHttp.Bool(u, "package") == true || ModSwitch.IsPackage(uFolder);
                    var uDisabled = uEnabled == false;
                    var uPath = uPkg && uDisabled ? $"kiln/disabled/kiln/{uFolder}" : $"kiln/mods/{uFolder}";
                    if (!byFolder.TryGetValue(uFolder, out var existing))
                        byFolder[uFolder] = new InstalledCopy(uFolder, uPkg, uDisabled, uVer, uPath);
                    else if (existing.Version is null && uVer is not null)
                        byFolder[uFolder] = existing with { Version = uVer };
                }
            }
            else
            {
                plan.Warnings.Add("Kiln.Admin did not say what is installed now");
            }
            // folder-wins rule: an installed folder's version first, else an enabled .kiln package, else a switched-off one
            var copies = byFolder.Values
                .OrderBy(c => c.Package)
                .ThenBy(c => c.Disabled)
                .ThenBy(c => c.Path, StringComparer.Ordinal)
                .ToList();
            plan.Current = copies.FirstOrDefault(c => c.Version is not null)?.Version;
            if (isPackage)
            {
                plan.Folder = $"{info.Id}.kiln";
            }
            else
            {
                var existingFolder = copies.FirstOrDefault(c => !c.Package)?.Folder
                    ?? matchingUnits.Where(u => OpsHttp.Bool(u, "package") != true)
                        .Select(u => KapFrames.Str(u, "folder"))
                        .FirstOrDefault(f => f is not null && !ModSwitch.IsPackage(f));
                plan.Folder = existingFolder ?? info.Id;
            }
            if (plan.Detected is { } found)
            {
                // Kiln's folder-wins on/off rule (staged.cpp): any folder copy decides (on if any folder lacks .disabled),
                // otherwise switched off only when all installed package copies are in kiln/disabled/kiln.
                var hasFolder = copies.Any(c => !c.Package);
                var willBeOff = hasFolder
                    ? copies.Where(c => !c.Package).All(c => c.Disabled)
                    : copies.Count > 0 && copies.All(c => c.Disabled);
                found.Target = isPackage && willBeOff ? $"kiln/disabled/kiln/{plan.Folder}" : $"kiln/mods/{plan.Folder}";
            }
            var checkedPkgNames = new HashSet<string>(copies.Where(c => c.Package).Select(c => c.Folder), StringComparer.OrdinalIgnoreCase);
            if (isPackage && plan.Folder is not null) checkedPkgNames.Add(plan.Folder);
            foreach (var pkgName in checkedPkgNames.Order(StringComparer.Ordinal))
            {
                if (File.Exists(Path.Combine(modsDir, pkgName)) && File.Exists(Path.Combine(offDir, pkgName)))
                    plan.Warnings.Add($"kiln/mods/{pkgName} and kiln/disabled/kiln/{pkgName} are both there (one mod switched on and off): remove one by hand before staging");
            }
            if (units is not null)
            {
                var targetUnit = $"mod.{plan.Folder}";
                var copyUnits = new HashSet<string>(copies.Select(c => $"mod.{c.Folder}"), StringComparer.OrdinalIgnoreCase) { targetUnit };
                var relatedUnits = units.Where(u => KapFrames.Str(u, "kind") == "mod" &&
                    (string.Equals(KapFrames.Str(u, "id"), info.Id, StringComparison.OrdinalIgnoreCase) ||
                     copyUnits.Contains(KapFrames.Str(u, "unit") ?? ""))).ToList();
                if (relatedUnits.Any(u => u["staged"] is JsonObject))
                    plan.Warnings.Add("an update of this unit is already staged: cancel it before you stage this one");
                if (relatedUnits.Any(u => u["rollback"] is JsonObject))
                    plan.Warnings.Add("a rollback of this unit is waiting: cancel it before you stage this one");
                if (relatedUnits.Any(u => OpsHttp.Bool(u, "open") == true))
                    plan.Warnings.Add("a change of this unit is still open from an earlier start: restart the server first");
                var copyPaths = new HashSet<string>(copies.Select(c => c.Path), StringComparer.OrdinalIgnoreCase) { $"kiln/mods/{plan.Folder}" };
                if (isPackage) copyPaths.Add($"kiln/disabled/kiln/{plan.Folder}");
                foreach (var u in units)
                {
                    if (relatedUnits.Contains(u) || u["staged"] is not JsonObject st) continue;
                    foreach (var rPath in ReplacesPaths(st))
                    {
                        if (!copyPaths.Contains(rPath)) continue;
                        var otherUnit = KapFrames.Str(u, "unit") ?? "another unit";
                        plan.Warnings.Add($"another staged change ({otherUnit}) replaces {rPath}: cancel it before you stage this one");
                        break;
                    }
                }
            }
            if (plan.Current == info.Version) plan.Warnings.Add($"version {info.Version} is the one installed");
            var replacedCopies = isPackage
                ? copies.Where(c => !string.Equals(c.Folder, plan.Folder, StringComparison.OrdinalIgnoreCase)).ToList()
                : copies.Where(c => c.Package || !string.Equals(c.Folder, plan.Folder, StringComparison.OrdinalIgnoreCase)).ToList();
            if (replacedCopies.Count > 0)
                plan.Warnings.Add($"replaces {string.Join(", ", replacedCopies.Select(c => c.Path))} at the next start (kept for one rollback)");
        }
        audit["kind"] = info.Kind;
        audit["modId"] = info.Id;
        audit["version"] = info.Version;
        audit["target"] = plan.Detected?.Target;
        OpsHttp.Audit(d.Auth.Audit, "updates.plan", p, ctx.ClientAddress, true, null, audit);
        return HttpResponse.Json(plan.Describe(), 201);
    }

    private sealed record InstalledCopy(string Folder, bool Package, bool Disabled, string? Version, string Path);

    private static IEnumerable<string> ReplacesPaths(JsonObject staged)
    {
        if (staged["replaces"] is not JsonArray arr) yield break;
        foreach (var item in arr)
        {
            if (item is JsonValue v && v.TryGetValue<string>(out var s) && !string.IsNullOrEmpty(s)) yield return s;
            else if (item is JsonObject o && KapFrames.Str(o, "path") is { Length: > 0 } p) yield return p;
        }
    }

    /// <summary>kiln/staged/incoming: the folder update_list names, which must be the one in this server folder, a plain
    /// folder (no link or junction on the way from the server folder).</summary>
    private static async Task<(string? Path, string? Problem)> IncomingAsync(WebPrincipal p, Deps d, CancellationToken ct)
    {
        var server = Path.GetFullPath(d.Env.ServerDirectory);
        var expected = d.Incoming?.Invoke() ?? Path.Combine(server, "kiln", "staged", "incoming");
        var r = await d.Kap.CallAsync(p.Caller(), "update_list", null, ct).ConfigureAwait(false);
        if (r is { Ok: true, Data: JsonObject o } && KapFrames.Str(o, "incoming") is { } named)
        {
            var cmp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
            if (!string.Equals(Path.GetFullPath(named).TrimEnd(Path.DirectorySeparatorChar), Path.GetFullPath(expected).TrimEnd(Path.DirectorySeparatorChar), cmp))
                return (null, "Kiln.Admin's incoming folder is not this server's kiln/staged/incoming");
        }
        Directory.CreateDirectory(expected);
        for (var dir = new DirectoryInfo(expected); dir is not null && dir.FullName.Length > server.Length; dir = dir.Parent)
            if (dir.Attributes.HasFlag(FileAttributes.ReparsePoint)) return (null, $"{dir.Name} is a link or junction: Kiln does not stage there");
        return (expected, null);
    }

    /// <summary>Removes this panel's leftovers in incoming (a staging that timed out) older than an hour.</summary>
    public static void SweepIncoming(string incoming, TimeProvider time)
    {
        try
        {
            var dir = new DirectoryInfo(incoming);
            if (!dir.Exists || dir.LinkTarget is not null || dir.Attributes.HasFlag(FileAttributes.ReparsePoint)) return;
            foreach (var entry in dir.EnumerateFileSystemInfos(IncomingPrefix + "*"))
            {
                if (!entry.Name.StartsWith(IncomingPrefix, StringComparison.Ordinal)) continue;
                if (entry.LinkTarget is not null || entry.Attributes.HasFlag(FileAttributes.ReparsePoint)) continue;
                if (time.GetUtcNow() - entry.CreationTimeUtc > TimeSpan.FromHours(1)) PlanStore.Delete(entry.FullName);
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
        }
    }
}
