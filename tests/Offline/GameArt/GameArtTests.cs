// SPDX-License-Identifier: MIT
using System.Net;
using System.Text;
using Kilnwarden.Auth;
using Kilnwarden.Config;
using Kilnwarden.GameArt;
using Kilnwarden.Hosting;
using Kilnwarden.Http;
using Kilnwarden.Offline.Modules;
using Kilnwarden.Offline.Support;
using Kilnwarden.Server;
using Kilnwarden.Storage;

namespace Kilnwarden.Offline.GameArt;

/// <summary>0.2.1's game art: the gameArt settings (on by default, the asset API's base checked strictly), the one
/// origin the Content-Security-Policy adds while it is on, the server's data build from its .kfc header, and
/// GET /api/core/gameart.</summary>
public sealed class GameArtTests
{
    private static byte[] Kfc(string version, string magic = "KFC4")
    {
        var v = Encoding.UTF8.GetBytes(version);
        var b = new byte[0x40 + v.Length];
        Encoding.ASCII.GetBytes(magic).CopyTo(b, 0);
        // the version string's offset counts from 0x10
        BitConverter.GetBytes((uint)0x30).CopyTo(b, 0x10);
        BitConverter.GetBytes((uint)v.Length).CopyTo(b, 0x14);
        v.CopyTo(b, 0x40);
        return b;
    }

    [Fact]
    public void On_by_default_with_frostdevs_asset_api()
    {
        using var tmp = new TempDir();
        using var store = ServerSettings.Open(new DataStore(tmp.Path), new TestLog());
        var s = store.Current;
        Assert.True(s.GameArt.Cdn);
        Assert.Equal("https://assets.kiln.nexus/v1/", s.GameArt.CdnBase);
        Assert.Empty(SettingsRules.Validate(s));
        Assert.Equal("https://assets.kiln.nexus", ServerPolicy.From(s, false).AssetOrigin);
    }

    [Theory]
    [InlineData("https://assets.kiln.nexus/v1/", "https://assets.kiln.nexus")]
    [InlineData("https://ASSETS.kiln.nexus:8443/mirror/v1/", "https://assets.kiln.nexus:8443")]
    [InlineData("http://127.0.0.1:18080/v1/", "http://127.0.0.1:18080")]
    [InlineData("http://localhost:18080/v1/", "http://localhost:18080")]
    [InlineData("http://[::1]:18080/v1/", "http://[::1]:18080")]
    public void A_base_gives_its_origin(string baseUrl, string origin) => Assert.Equal(origin, GameArtOrigin.Of(baseUrl));

    [Theory]
    [InlineData("http://assets.kiln.nexus/v1/")]
    [InlineData("https://assets.kiln.nexus/v1")]
    [InlineData("https://user:pw@assets.kiln.nexus/v1/")]
    [InlineData("https://assets.kiln.nexus/v1/?x=1/")]
    [InlineData("https://assets.kiln.nexus/v1/#/")]
    [InlineData("https://assets.kiln.nexus; script-src *;/")]
    [InlineData("https://assets.kiln.nexus/v1/'unsafe-inline'/")]
    [InlineData("https://*.kiln.nexus/v1/")]
    [InlineData("https://203.0.113.5/v1/")]
    [InlineData("https://nodot/v1/")]
    [InlineData("ftp://assets.kiln.nexus/v1/")]
    [InlineData("data:image/png;base64,AAAA/")]
    [InlineData("/v1/")]
    [InlineData("")]
    public void A_base_the_panel_refuses(string baseUrl)
    {
        Assert.Null(GameArtOrigin.Of(baseUrl));
        Assert.Contains(SettingsRules.Validate(new ServerSettings { GameArt = new GameArtSettings { CdnBase = baseUrl } }), p => p.StartsWith("gameArt.cdnBase", StringComparison.Ordinal));
    }

    [Fact]
    public void A_settings_file_without_game_art_is_refused_not_crashed_on()
    {
        Assert.Contains("gameArt must be an object with cdnBase", SettingsRules.Validate(new ServerSettings { GameArt = null! }));
    }

    [Fact]
    public void Disabling_art_with_an_empty_mirror_survives_startup()
    {
        using var tmp = new TempDir();
        File.WriteAllText(tmp.File("settings.json"), """{"gameArt":{"cdn":false,"cdnBase":""}}""");
        using var settings = new SettingsStore<ServerSettings>(new DataStore(tmp.Path), "settings.json", new TestLog(), SettingsRules.Validate);
        Assert.False(settings.Current.GameArt.Cdn);
        Assert.Null(ServerPolicy.From(settings.Current, false).AssetOrigin);
        Assert.Empty(settings.Problems);
    }

    [Fact]
    public void Invalid_settings_do_not_reenable_the_default_cdn_on_startup()
    {
        using var tmp = new TempDir();
        File.WriteAllText(tmp.File("settings.json"), """{"port":65536,"gameArt":{"cdn":false}}""");
        using var store = ServerSettings.Open(new DataStore(tmp.Path), new TestLog());
        Assert.NotEmpty(store.Problems);
        Assert.False(store.Current.GameArt.Cdn);
        Assert.Null(ServerPolicy.From(store.Current, false).AssetOrigin);

        File.WriteAllText(tmp.File("settings.json"), """{"port":0,"gameArt":{"cdn":true}}""");
        Assert.True(store.Poll());
        Assert.True(store.Current.GameArt.Cdn);
    }

    [Fact]
    public void The_policy_adds_the_asset_origin_to_images_and_fetches_only_while_on()
    {
        var on = SecurityHeaders.PolicyFor("https://assets.kiln.nexus");
        Assert.Contains("img-src 'self' data: blob: https://assets.kiln.nexus;", on);
        Assert.Contains("connect-src 'self' https://assets.kiln.nexus;", on);
        Assert.Contains("script-src 'self';", on);
        Assert.Contains("style-src 'self';", on);
        Assert.Contains("default-src 'self';", on);
        Assert.Equal(2, on.Split("assets.kiln.nexus").Length - 1);
        Assert.Equal(SecurityHeaders.ContentSecurityPolicy, SecurityHeaders.PolicyFor(null));
        var off = new ServerSettings { GameArt = new GameArtSettings { Cdn = false } };
        Assert.Null(ServerPolicy.From(off, false).AssetOrigin);
        var r = HttpResponse.Text(200, "x");
        SecurityHeaders.Apply(r, https: true, host: "panel.example.com", hsts: true, assetOrigin: "https://assets.kiln.nexus");
        Assert.Contains("img-src 'self' data: blob: https://assets.kiln.nexus;", r.Headers["Content-Security-Policy"]);
    }

    [Fact]
    public void Page_policy_follows_a_saved_setting_before_the_listener_reapplies_it()
    {
        using var tmp = new TempDir();
        using var settings = new SettingsStore<ServerSettings>(new DataStore(tmp.Path), "settings.json", new TestLog(), SettingsRules.Validate);
        var services = new WebAdminServices();
        services.Add(settings);
        var ctx = ModuleRegistryTests.Ctx(services);
        var oldPolicy = ServerPolicy.From(settings.Current, false);

        settings.Save(new ServerSettings { GameArt = new GameArtSettings { Cdn = false } });
        var page = HttpResponse.Text(200, "page");
        SecurityHeaders.Apply(page, ctx, oldPolicy);
        Assert.Equal(SecurityHeaders.ContentSecurityPolicy, page.Headers["Content-Security-Policy"]);

        settings.Save(new ServerSettings { GameArt = new GameArtSettings { CdnBase = "https://mirror.example/v1/" } });
        page = HttpResponse.Text(200, "page");
        SecurityHeaders.Apply(page, ctx, oldPolicy);
        Assert.Equal(SecurityHeaders.PolicyFor("https://mirror.example"), page.Headers["Content-Security-Policy"]);
    }

    [Fact]
    public void The_data_build_comes_from_the_kfc_header()
    {
        using var tmp = new TempDir();
        var kfc = Path.Combine(tmp.Path, "enshrouded_server.kfc");
        var b = new GameDataBuild(tmp.Path);
        Assert.Null(b.Current);
        File.WriteAllBytes(kfc, Kfc("1287369|^/game38/branches/release_1.0|2026-11-04T11:17:54.051725Z"));
        Assert.Equal("1287369", b.Current);
        Assert.Equal("1287369", GameDataBuild.Read(kfc));
        File.WriteAllBytes(kfc, Kfc("1290001|^/game38/branches/release_1.0|2026-12-01T00:00:00Z"));
        File.SetLastWriteTimeUtc(kfc, DateTime.UtcNow.AddMinutes(1));
        Assert.Equal("1290001", b.Current);
        File.WriteAllBytes(kfc, Kfc("1287369|x", "KFC3"));
        Assert.Null(GameDataBuild.Read(kfc));
        File.WriteAllBytes(kfc, Kfc("12a7369|x"));
        Assert.Null(GameDataBuild.Read(kfc));
        File.WriteAllBytes(kfc, [.. "KFC4"u8]);
        Assert.Null(GameDataBuild.Read(kfc));
    }

    [Fact]
    public void A_temporarily_locked_kfc_is_read_after_the_lock_is_released()
    {
        using var tmp = new TempDir();
        var kfc = tmp.File("enshrouded_server.kfc");
        File.WriteAllBytes(kfc, Kfc("1287369|test"));
        var build = new GameDataBuild(tmp.Path);
        using (File.Open(kfc, FileMode.Open, FileAccess.Read, FileShare.None))
            Assert.Null(build.Current);
        Assert.Equal("1287369", build.Current);
    }

    [Fact]
    public async Task The_endpoint_and_the_page_policy_follow_the_setting()
    {
        await using var h = await LaneHost.StartAsync(() => [new GameArtComponent()], (lh, s) =>
            File.WriteAllBytes(Path.Combine(lh.Tmp.Path, "enshrouded_server.kfc"), Kfc("1287369|^/game38/branches/release_1.0|x")));
        await h.AccountAsync("ada", BuiltinRoles.Viewer);
        using var b = h.NewBrowser();
        Assert.Equal(HttpStatusCode.Unauthorized, (await b.GetAsync("/api/core/gameart")).StatusCode);
        await b.SignInAsync("ada");
        var r = await b.GetAsync("/api/core/gameart");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await LaneHost.Browser.JsonAsync(r);
        Assert.True(j!["cdn"]!.GetValue<bool>());
        Assert.Equal("https://assets.kiln.nexus/v1/", j["base"]!.GetValue<string>());
        Assert.Equal("1287369", j["build"]!.GetValue<string>());
        Assert.Contains("img-src 'self' data: blob: https://assets.kiln.nexus;", r.Headers.GetValues("Content-Security-Policy").Single());

        var file = Path.Combine(h.DataDir, "settings.json");
        var node = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(file))!.AsObject();
        node["gameArt"] = new System.Text.Json.Nodes.JsonObject { ["cdn"] = false, ["cdnBase"] = GameArtSettings.DefaultBase };
        File.WriteAllText(file, node.ToJsonString());
        h.Host.Settings.Poll();
        await Eventually.True(() => !h.Host.Settings.Current.GameArt.Cdn, 5000, "the reload");
        var off = await b.GetAsync("/api/core/gameart");
        var jo = await LaneHost.Browser.JsonAsync(off);
        Assert.False(jo!["cdn"]!.GetValue<bool>());
        Assert.Null(jo["base"]);
        Assert.Equal(SecurityHeaders.ContentSecurityPolicy, off.Headers.GetValues("Content-Security-Policy").Single());
    }
}
