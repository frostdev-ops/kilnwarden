// SPDX-License-Identifier: MIT
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Ops;
using Kilnwarden.Offline.Support;

namespace Kilnwarden.Offline.Ops;

public class KilnRuntimeUpdateTests
{
    [Theory]
    [InlineData("0.2.0-dev.32.20+20261205.e29e106", "dev")]
    [InlineData("0.2.0-beta.2", "beta")]
    [InlineData("0.2.0-dev.32.21+beta.1", "beta")]
    [InlineData("0.2.0", "stable")]
    public void Derives_channel_from_running_version(string version, string channel) => Assert.Equal(channel, KilnVersions.Channel(version));

    [Theory]
    [InlineData("0.2.0-dev.32.20", "0.2.0-dev.32.9", 1)]
    [InlineData("0.2.0-dev.32.20", "0.2.0-dev.32.20+20261205.e29e106", 0)]
    [InlineData("1.2", "1.2.0.0", 0)]
    [InlineData("1.2.0.1", "1.2", 1)]
    [InlineData("0.2.0", "0.2.0-dev.32.20", 1)]
    [InlineData("0.2.0-beta.3", "0.2.0-dev.32.20", -1)]
    [InlineData("0.3.0", "0.2.0-dev.999.999", 1)]
    [InlineData("1.999999999999999999999999999", "1.2", 1)]
    public void Compares_every_number_ignoring_build_metadata(string a, string b, int expected) =>
        Assert.Equal(expected, Math.Sign(KilnVersions.Compare(a, b)));

    private const string Version = "0.2.0-dev.32.20";
    private const string Feed = "https://frostdev.io/kiln/updates/dev/latest.json";
    private const string Primary = "https://frostdev.io/kiln/downloads/" + Version;
    private const string Mirror = "https://github.com/frostdev-ops/kiln/releases/download/v" + Version;
    private const string Name = "kiln-runtime-" + Version + ".zip";
    private static byte[] Runtime(string version = Version) => Zips.Make(("kiln-runtime.json", "{\"version\":\"" + version + "\"}"), ("dinput8.dll", "runtime"));
    private static byte[] Bytes(string s) => Encoding.UTF8.GetBytes(s);
    private static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

#if !KILNWARDEN_NEXUS
    private static void Populate(OpsHarness h, byte[] zip)
    {
        h.Downloader.Files[Feed] = Bytes(new JsonObject
        {
            ["version"] = Version, ["notes"] = "Runtime fixes\nMore notes", ["kiln"] = new JsonObject { ["runtime"] = Version },
        }.ToJsonString());
        h.Downloader.Files[Primary + "/SHA256SUMS"] = Bytes(Hash(zip) + "  runtime/" + Name + "\n");
        h.Downloader.Files[Primary + "/runtime/" + Name] = zip;
        h.Downloader.Files[Mirror + "/SHA256SUMS"] = Bytes(Hash(zip) + "  " + Name + "\n");
        h.Downloader.Files[Mirror + "/" + Name] = zip;
    }

    [Theory]
    [InlineData("0.2.0-dev.32.21\n")]
    [InlineData("9not-a-version")]
    public async Task Invalid_release_id_is_not_offered(string version)
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        h.Downloader.Files[Feed] = Bytes(new JsonObject { ["version"] = version, ["notes"] = "", ["kiln"] = new JsonObject { ["runtime"] = Version } }.ToJsonString());
        Assert.Equal("error", (await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln")))!["state"]!.GetValue<string>());
    }

    [Fact]
    public async Task Malformed_request_does_not_lock_out_the_next_download()
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        Populate(h, Runtime());
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.PostAsync("/api/updates/kiln/download", new[] { Version })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await owner.PostAsync("/api/updates/kiln/download", new { version = Version })).StatusCode);
    }

    [Fact]
    public async Task Overlapping_confirmations_fetch_only_one_bundle()
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        Populate(h, Runtime());
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var release = new ManualResetEventSlim();
        var answer = h.Kap.Answer;
        h.Kap.Answer = req =>
        {
            if ((string?)req["op"] == "update_list") { entered.TrySetResult(); release.Wait(TimeSpan.FromSeconds(10)); }
            return answer(req);
        };
        var first = owner.PostAsync("/api/updates/kiln/download", new { version = Version });
        try
        {
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(8));
            var second = await owner.PostAsync("/api/updates/kiln/download", new { version = Version });
            Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
            Assert.Equal("busy", await OpsHarness.Client.CodeAsync(second));
        }
        finally { release.Set(); }
        Assert.Equal(HttpStatusCode.Created, (await first).StatusCode);
        Assert.Equal(3, h.Downloader.Asked.Count); // feed, sums, archive
    }

    [Fact]
    public async Task Beta_feed_uses_release_directory_base_asset_name_and_exact_runtime_identity()
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        await owner.PutAsync("/api/updates/kiln/channel", new { channel = "beta" });
        const string runtime = "0.2.0-dev.32.18+20261205.abc", root = Primary + "-beta.2";
        h.Downloader.Files["https://github.com/frostdev-ops/kiln/releases/download/updates-beta/latest.json"] = Bytes(new JsonObject
        {
            ["version"] = Version + "+beta.2", ["notes"] = "", ["kiln"] = new JsonObject { ["runtime"] = runtime, ["beta"] = 2 },
        }.ToJsonString());
        var latest = (await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln")))!;
        Assert.Equal(runtime, latest["version"]?.GetValue<string>());
        foreach (var manifestVersion in new[] { runtime.Replace("abc", "def"), runtime })
        {
            var zip = Runtime(manifestVersion);
            h.Downloader.Files[root + "/SHA256SUMS"] = Bytes(Hash(zip) + "  runtime/" + Name);
            h.Downloader.Files[root + "/runtime/" + Name] = zip;
            Assert.Equal(manifestVersion == runtime ? HttpStatusCode.Created : (HttpStatusCode)422,
                (await owner.PostAsync("/api/updates/kiln/download", new { version = runtime })).StatusCode);
        }
    }

    [Fact]
    public async Task Delegated_mod_installer_cannot_see_or_discard_official_runtime_plan()
    {
        await using var h = await OpsHarness.StartAsync();
        Populate(h, Runtime());
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        h.Auth.Roles.Put(new RoleDef { Id = "installer", Name = "Installer", Grants = ["updates.view", "updates.install"] });
        using var installer = await h.UserAsync("other", "installer");
        var plan = (await OpsHarness.Client.JsonAsync(await owner.PostAsync("/api/updates/kiln/download", new { version = Version })))!;
        var path = "/api/updates/plans/" + plan["id"]!.GetValue<string>();
        Assert.Empty((await OpsHarness.Client.JsonAsync(await installer.GetAsync("/api/updates")))!["plans"]!.AsArray());
        Assert.Equal(HttpStatusCode.NotFound, (await installer.GetAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await installer.DeleteAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync(path)).StatusCode);
    }

    [Theory]
    [InlineData("runtime/" + Name)]
    [InlineData(Name)]
    public void Reads_exact_checksum_path_in_both_release_formats(string path)
    {
        var sha = new string('A', 64);
        Assert.Equal(sha.ToLowerInvariant(), KilnRuntimeUpdates.Checksum(new string('b', 64) + "  other.zip\n" + sha + "  " + path + "\r\n", path));
        Assert.Throws<KilnUpdateRefusedException>(() => KilnRuntimeUpdates.Checksum("bad  " + path + "\n" + sha + "  " + path, path));
        Assert.Throws<KilnUpdateRefusedException>(() => KilnRuntimeUpdates.Checksum(sha + "  wrong.zip\n", path));
        Assert.Throws<KilnUpdateRefusedException>(() => KilnRuntimeUpdates.Checksum(sha + "  " + path + "\n" + sha + "  " + path, path));
    }

    [Fact]
    public async Task Owners_only_and_recent_proof_before_any_download_or_channel_change()
    {
        await using var h = await OpsHarness.StartAsync();
        using var admin = await h.UserAsync("admin", BuiltinRoles.Admin);
        foreach (var r in new[] { await admin.GetAsync("/api/updates/kiln"), await admin.PutAsync("/api/updates/kiln/channel", new { channel = "beta" }),
                     await admin.PostAsync("/api/updates/kiln/download", new { version = Version }) }) Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Empty(h.Downloader.Asked);
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/kiln/download", new { version = Version })));
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await owner.PutAsync("/api/updates/kiln/channel", new { channel = "beta" })));
        Assert.Empty(h.Downloader.Asked);
        await owner.ReauthAsync();
        Assert.Equal(HttpStatusCode.OK, (await owner.PutAsync("/api/updates/kiln/channel", new { channel = "beta" })).StatusCode);
        Assert.Contains("beta", File.ReadAllText(Path.Combine(h.DataDir, "updates", "kiln.json")));
        var selected = (await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln")))!;
        Assert.Equal("beta", selected["channel"]!.GetValue<string>());
        Assert.Contains(h.Downloader.Asked, u => u.ToString() == "https://frostdev.io/kiln/updates/beta/latest.json");
        Assert.Equal((HttpStatusCode)422, (await owner.PutAsync("/api/updates/kiln/channel", new { channel = "../dev" })).StatusCode);
    }

    [Fact]
    public async Task Feed_shows_version_notes_newer_only_and_404_is_no_release()
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        var empty = await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln"));
        Assert.Equal("no_release", empty!["state"]!.GetValue<string>());
        Populate(h, Runtime());
        var latest = await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln"));
        Assert.Equal("available", latest!["state"]!.GetValue<string>());
        Assert.Equal(Version, latest["version"]!.GetValue<string>());
        Assert.Equal("Runtime fixes\nMore notes", latest["notes"]!.GetValue<string>());
        h.Downloader.Files[Feed] = Bytes("{\"version\":\"0.3.0\",\"kiln\":{\"runtime\":\"0.2.0-dev.30.9\"},\"notes\":\"same\"}");
        var current = await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln"));
        Assert.Equal("current", current!["state"]!.GetValue<string>());
        h.Downloader.Files[Feed] = Bytes("bad JSON");
        var bad = await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln"));
        Assert.Equal("error", bad!["state"]!.GetValue<string>());
        Assert.NotEmpty(bad["reason"]!.GetValue<string>());
        h.Downloader.Failures[Feed] = new DownloadRefusedException("answered 503", statusCode: 503);
        var unavailable = (await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates/kiln")))!;
        Assert.Equal("error", unavailable["state"]!.GetValue<string>());
        Assert.Equal("answered 503", unavailable["reason"]!.GetValue<string>());
        Assert.Empty(Directory.EnumerateDirectories(Path.Combine(h.DataDir, "updates", "scratch")));
    }

    [Fact]
    public async Task Downloads_a_verified_runtime_and_uses_existing_staging_and_audit()
    {
        string? incoming = null;
        var sawRuntime = false;
        await using var h = await OpsHarness.StartAsync(k => k.Answer = req =>
        {
            var op = req["op"]!.GetValue<string>();
            JsonObject data = new();
            if (op == "update_list") data = new JsonObject { ["incoming"] = incoming, ["units"] = new JsonArray() };
            if (op == "update_stage")
            {
                var args = req["args"]!;
                Assert.Equal("kiln", args["kind"]!.GetValue<string>());
                sawRuntime = File.Exists(Path.Combine(incoming!, args["source"]!.GetValue<string>(), "kiln-runtime.json"));
                data = new JsonObject { ["unit"] = "kiln", ["staged"] = new JsonObject { ["version"] = Version } };
            }
            return new JsonObject { ["t"] = "res", ["ok"] = true, ["op"] = op, ["data"] = data };
        });
        incoming = h.Incoming;
        Populate(h, Runtime());
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var response = await owner.PostAsync("/api/updates/kiln/download", new { version = Version });
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        var plan = (await OpsHarness.Client.JsonAsync(response))!;
        Assert.Equal("kiln", plan["kind"]!.GetValue<string>());
        Assert.DoesNotContain(h.Downloader.Asked, u => u.Host == "github.com");
        var stage = await owner.PostAsync($"/api/updates/plans/{plan["id"]!.GetValue<string>()}/stage", new { sha256 = plan["sha256"]!.GetValue<string>() });
        Assert.True(stage.IsSuccessStatusCode, await stage.Content.ReadAsStringAsync());
        Assert.True(sawRuntime);
        Assert.Single(h.Kap.Requests("update_stage"));
        Assert.Empty(Directory.EnumerateDirectories(h.Incoming));
        await Eventually.True(() => h.Audit.Read(50).Any(e => e.GetProperty("op").GetString() == "updates.stage" && e.GetProperty("ok").GetBoolean()), 3000, "stage audit");
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task Only_a_primary_HTTP_failure_uses_the_GitHub_release_and_its_own_sums(bool failZip, bool interrupted)
    {
        await using var h = await OpsHarness.StartAsync();
        Populate(h, Runtime());
        h.Downloader.Files.Remove(Primary + (failZip ? "/runtime/" + Name : "/SHA256SUMS"));
        if (interrupted) h.Downloader.Failures[Primary + "/runtime/" + Name] = new DownloadRefusedException("interrupted", transportFailure: true);
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var r = await owner.PostAsync("/api/updates/kiln/download", new { version = Version });
        Assert.True(r.StatusCode == HttpStatusCode.Created, await r.Content.ReadAsStringAsync());
        Assert.Contains(h.Downloader.Asked, u => u.ToString() == Mirror + "/SHA256SUMS");
        Assert.Contains(h.Downloader.Asked, u => u.ToString() == Mirror + "/" + Name);
    }

    [Theory]
    [InlineData("mismatch")]
    [InlineData("missing")]
    [InlineData("too_large")]
    public async Task Bad_checksum_missing_line_and_size_limit_are_refused_without_mirroring(string failure)
    {
        await using var h = await OpsHarness.StartAsync();
        Populate(h, Runtime());
        if (failure == "mismatch") h.Downloader.Files[Primary + "/runtime/" + Name] = Runtime().Concat(new byte[] { 1 }).ToArray();
        if (failure == "missing") h.Downloader.Files[Primary + "/SHA256SUMS"] = Bytes(new string('a', 64) + "  other.zip\n");
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        if (failure == "too_large")
        {
            var large = new byte[(1 << 20) + 1];
            h.Downloader.Files[Primary + "/runtime/" + Name] = large;
            h.Downloader.Files[Primary + "/SHA256SUMS"] = Bytes(Hash(large) + "  runtime/" + Name + "\n");
            Assert.Equal(HttpStatusCode.OK, (await owner.PutAsync("/api/updates/sources", new { maxDownloadBytes = 1 << 20 })).StatusCode);
        }
        var r = await owner.PostAsync("/api/updates/kiln/download", new { version = Version });
        Assert.Equal((HttpStatusCode)422, r.StatusCode);
        Assert.Equal("download_refused", await OpsHarness.Client.CodeAsync(r));
        Assert.DoesNotContain(h.Downloader.Asked, u => u.Host == "github.com");
        Assert.Empty(h.Kap.Requests("update_stage"));
        Assert.Empty(Directory.EnumerateDirectories(Path.Combine(h.DataDir, "updates", "scratch")));
    }
#else
    [Fact]
    public async Task Nexus_has_no_updater_routes_and_refuses_runtime_links_but_keeps_owner_uploads()
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("owner", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await owner.GetAsync("/api/updates/kiln")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await owner.PutAsync("/api/updates/kiln/channel", new { channel = "dev" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await owner.PostAsync("/api/updates/kiln/download", new { version = Version })).StatusCode);
        Assert.Empty(h.Downloader.Asked);
        var zip = Runtime();
        var url = Mirror + "/" + Name;
        h.Downloader.Files[url] = zip;
        var refused = await owner.PostAsync("/api/updates/fetch", new { url, sha256 = Hash(zip) });
        Assert.Equal((HttpStatusCode)422, refused.StatusCode);
        var body = (await OpsHarness.Client.JsonAsync(refused))!;
        Assert.Equal("nexus_manual", body["error"]!["code"]!.GetValue<string>());
        Assert.Equal("Update Kiln from Nexus Mods", body["error"]!["message"]!.GetValue<string>());
        Assert.Empty(h.Downloader.Asked);
        var opaque = "https://github.com/packages/content.zip";
        h.Downloader.Files[opaque] = zip;
        Assert.Equal("nexus_manual", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/fetch", new { url = opaque, sha256 = Hash(zip) })));
        var open = (await OpsHarness.Client.JsonAsync(await owner.PostAsync("/api/updates/uploads", new { name = Name, size = zip.Length })))!;
        var id = open["id"]!.GetValue<string>();
        Assert.Equal(HttpStatusCode.OK, (await owner.PutBytesAsync($"/api/updates/uploads/{id}?offset=0", zip)).StatusCode);
        var finished = await owner.PostAsync($"/api/updates/uploads/{id}/finish", new { });
        Assert.True(finished.StatusCode == HttpStatusCode.Created, await finished.Content.ReadAsStringAsync());
        var plan = (await OpsHarness.Client.JsonAsync(finished))!;
        Assert.Equal("kiln", plan["kind"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync($"/api/updates/plans/{id}/stage", new { sha256 = plan["sha256"]!.GetValue<string>() })).StatusCode);
    }
#endif
}
