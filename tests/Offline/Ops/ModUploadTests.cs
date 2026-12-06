// SPDX-License-Identifier: MIT
using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Events;
using Kilnwarden.Offline.Support;
using Kilnwarden.Ops;

namespace Kilnwarden.Offline.Ops;

/// <summary>Drag-and-drop mod install (0.1.5): who may install (owner accounts, or a role the owner names updates.install
/// in), the proof at the upload's start and at staging, the size caps, refusals with what the package is, staging through
/// update_stage, removal through update_remove (Kiln 0.2.0-dev.31.31), the audit and the mod.staged webhook event.</summary>
public class ModUploadTests
{
    private static JsonObject Res(JsonObject req, JsonNode? data) => new() { ["t"] = "res", ["ok"] = true, ["op"] = req["op"]!.GetValue<string>(), ["ms"] = 1, ["data"] = data };

    /// <summary>A fake Kiln.Admin with update_remove: update_list names the incoming folder (no unit installed), update_stage
    /// and update_remove answer like Kiln.Admin.</summary>
    private static Action<FakeKap> Kiln(Func<string> incoming, bool remove = true) => k =>
    {
        if (remove) k.Ops = [.. FakeKap.DefaultOps, "update_remove"];
        k.Answer = req =>
        {
            var args = req["args"] as JsonObject;
            return Res(req, req["op"]!.GetValue<string>() switch
            {
                "update_list" => new JsonObject { ["incoming"] = incoming(), ["units"] = new JsonArray() },
                "update_stage" => new JsonObject { ["unit"] = "mod." + args?["id"]?.GetValue<string>(), ["staged"] = new JsonObject { ["version"] = "1.2.0" } },
                "update_remove" => new JsonObject
                {
                    ["unit"] = "mod." + args!["folder"]!.GetValue<string>(),
                    ["staged"] = new JsonObject { ["version"] = "", ["from"] = "1.0.0", ["removal"] = true }, ["note"] = "removed at the next start",
                },
                _ => new JsonObject { ["args"] = args?.DeepClone() },
            });
        };
    };

    private static async Task<HttpResponseMessage> UploadAsync(OpsHarness.Client c, byte[] bytes, string name = "cool-mod.zip", int chunk = 700)
    {
        var open = await c.PostAsync("/api/updates/uploads", new { name, size = bytes.Length });
        Assert.True(open.StatusCode == HttpStatusCode.Created, await open.Content.ReadAsStringAsync());
        var id = (await OpsHarness.Client.JsonAsync(open))!["id"]!.GetValue<string>();
        for (var off = 0; off < bytes.Length; off += chunk)
        {
            var r = await c.PutBytesAsync($"/api/updates/uploads/{id}?offset={off}", bytes[off..Math.Min(bytes.Length, off + chunk)]);
            Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        }
        return await c.PostAsync($"/api/updates/uploads/{id}/finish", new { });
    }

    private static byte[] ModZip(string side = "both", string clients = "mod") =>
        Zips.Make(("cool-mod/kiln.mod.json", $"{{\"id\":\"cool-mod\",\"version\":\"1.2.0\",\"name\":\"Cool Mod\",\"side\":\"{side}\",\"clients\":\"{clients}\"}}"),
            ("cool-mod/Cool.dll", new string('M', 3000)));

    private static void PutMod(OpsHarness h, string folder, string id, string version = "1.0.0")
    {
        var dir = Path.Combine(h.Tmp.Path, "kiln", "mods", folder);
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "kiln.mod.json"), $"{{\"id\":\"{id}\",\"version\":\"{version}\"}}");
    }

    [Fact]
    public async Task A_dropped_mod_is_checked_previewed_and_staged_with_the_audit_and_the_webhook_event()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        var events = new List<PanelEvent>();
        PanelEvents.Of(h.Host.Services).Published += (e, _) => { lock (events) events.Add(e); };
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        var status = await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates"));
        Assert.True(status!["install"]!.GetValue<bool>());
        Assert.True(status["canRemove"]!.GetValue<bool>());
        await owner.ReauthAsync();
        var zip = ModZip();
        var fin = await UploadAsync(owner, zip);
        Assert.Equal(HttpStatusCode.Created, fin.StatusCode);
        var plan = (await OpsHarness.Client.JsonAsync(fin))!;
        // what it is and where it goes, before anything is staged
        var det = plan["detected"]!;
        Assert.Equal(("kiln-mod", "kiln/mods/cool-mod", "both", "mod", true),
            (det["kind"]!.GetValue<string>(), det["target"]!.GetValue<string>(), det["side"]!.GetValue<string>(), det["clients"]!.GetValue<string>(), det["installable"]!.GetValue<bool>()));
        Assert.Contains("Players need it too", det["notes"]![0]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Equal("install", plan["change"]!.GetValue<string>());
        Assert.False(Directory.Exists(Path.Combine(h.Tmp.Path, "kiln", "mods", "cool-mod")));  // nothing written to kiln/mods, ever
        var sha = Convert.ToHexStringLower(SHA256.HashData(zip));
        var r = await owner.PostAsync($"/api/updates/plans/{plan["id"]}/stage", new { sha256 = sha });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.Equal("cool-mod", Assert.Single(h.Kap.Requests("update_stage"))["args"]!["id"]!.GetValue<string>());
        Assert.False(Directory.Exists(Path.Combine(h.Tmp.Path, "kiln", "mods", "cool-mod")));
        await Eventually.True(() => h.Audit.Read(50).Any(e => e.GetProperty("op").GetString() == "updates.stage" && e.GetProperty("ok").GetBoolean()), 3000, "the audit entry");
        var entry = h.Audit.Read(50).First(e => e.GetProperty("op").GetString() == "updates.stage");
        var text = entry.ToString();
        foreach (var want in new[] { "olivia", sha, "cool-mod.zip", "kiln/mods/cool-mod", "\"install\"", "mod.cool-mod" })
            Assert.Contains(want, text, StringComparison.Ordinal);
        await Eventually.True(() => { lock (events) return events.Any(e => e.Topic == UpdateRoutes.StagedTopic); }, 3000, "the mod.staged event");
        PanelEvent staged;
        lock (events) staged = events.First(e => e.Topic == UpdateRoutes.StagedTopic);
        Assert.Equal(("olivia", "install", "cool-mod", "1.2.0", sha, "cool-mod.zip"), (staged.Payload["by"]!.GetValue<string>(), staged.Payload["change"]!.GetValue<string>(),
            staged.Payload["mod"]!.GetValue<string>(), staged.Payload["version"]!.GetValue<string>(), staged.Payload["sha256"]!.GetValue<string>(), staged.Payload["file"]!.GetValue<string>()));
        Assert.NotNull(PanelEvents.Of(h.Host.Services).Find(UpdateRoutes.StagedTopic));
    }

    [Fact]
    public async Task A_mod_already_in_kiln_mods_is_an_update_of_its_folder()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        PutMod(h, "Cool-Mod-by-hand", "cool-mod", "1.0.0");
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var plan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, ModZip())))!;
        Assert.Equal(("update", "1.0.0", "Cool-Mod-by-hand", "kiln/mods/Cool-Mod-by-hand"), (plan["change"]!.GetValue<string>(), plan["current"]!.GetValue<string>(),
            plan["folder"]!.GetValue<string>(), plan["detected"]!["target"]!.GetValue<string>()));
    }

    [Fact]
    public async Task The_proof_is_asked_at_the_start_and_at_staging_and_the_chunks_are_the_openers()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        var zip = ModZip();
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/uploads", new { name = "m.zip", size = zip.Length })));
        await owner.ReauthAsync();
        var open = await OpsHarness.Client.JsonAsync(await owner.PostAsync("/api/updates/uploads", new { name = "m.zip", size = zip.Length }));
        var id = open!["id"]!.GetValue<string>();
        // a slow upload outlasts the ten-minute proof: its chunks and its finish still belong to the account that opened it
        h.Time.Advance(TimeSpan.FromMinutes(12));
        Assert.Equal(HttpStatusCode.OK, (await owner.PutBytesAsync($"/api/updates/uploads/{id}?offset=0", zip)).StatusCode);
        // another owner can't write into it
        using var other = await h.UserAsync("oscar", BuiltinRoles.Owner);
        await other.ReauthAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsync($"/api/updates/uploads/{id}/finish", new { })).StatusCode);
        var fin = await owner.PostAsync($"/api/updates/uploads/{id}/finish", new { });
        Assert.Equal(HttpStatusCode.Created, fin.StatusCode);
        var plan = (await OpsHarness.Client.JsonAsync(fin))!;
        // staging asks again: the proof is over
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await owner.PostAsync($"/api/updates/plans/{plan["id"]}/stage", new { sha256 = plan["sha256"]!.GetValue<string>() })));
        Assert.Empty(h.Kap.Requests("update_stage"));
    }

    [Fact]
    public async Task Size_caps_and_chunks_are_checked()
    {
        await using var h = await OpsHarness.StartAsync();
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var status = (await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates")))!;
        var max = status["limits"]!["maxUploadBytes"]!.GetValue<long>();
        var chunk = status["limits"]!["chunkBytes"]!.GetValue<int>();
        Assert.Equal(256L << 20, max);  // 256 MiB unless updates.json says otherwise
        Assert.True(chunk <= 512 << 10);
        Assert.Equal("too_large", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/uploads", new { name = "big.zip", size = max + 1 })));
        Assert.Equal((HttpStatusCode)422, (await owner.PostAsync("/api/updates/uploads", new { name = "empty.zip", size = 0 })).StatusCode);
        var open = (await OpsHarness.Client.JsonAsync(await owner.PostAsync("/api/updates/uploads", new { name = "m.zip", size = 10 })))!;
        var id = open["id"]!.GetValue<string>();
        // more than declared, a chunk over the chunk size, an empty chunk
        Assert.Equal((HttpStatusCode)413, (await owner.PutBytesAsync($"/api/updates/uploads/{id}?offset=0", new byte[11])).StatusCode);
        Assert.Equal((HttpStatusCode)413, (await owner.PutBytesAsync($"/api/updates/uploads/{id}?offset=0", new byte[chunk + 1])).StatusCode);
        Assert.Equal((HttpStatusCode)413, (await owner.PutBytesAsync($"/api/updates/uploads/{id}?offset=0", [])).StatusCode);
        Assert.Equal("incomplete", await OpsHarness.Client.CodeAsync(await owner.PostAsync($"/api/updates/uploads/{id}/finish", new { })));
        // at most four uploads and plans at a time
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Created, (await owner.PostAsync("/api/updates/uploads", new { name = "m.zip", size = 10 })).StatusCode);
        Assert.Equal("limit", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/uploads", new { name = "m.zip", size = 10 })));
        // a cancelled upload is removed with the plan route
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await owner.PostAsync("/api/updates/uploads", new { name = "m.zip", size = 10 })).StatusCode);
    }

    [Fact]
    public async Task Packages_the_panel_does_not_stage_are_refused_with_what_they_are()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        async Task<JsonNode> Refused(byte[] bytes, string name, string code)
        {
            var r = await UploadAsync(owner, bytes, name);
            Assert.Equal((HttpStatusCode)422, r.StatusCode);
            var err = (await OpsHarness.Client.JsonAsync(r))!["error"]!;
            Assert.Equal(code, err["code"]!.GetValue<string>());
            return err;
        }
        var client = await Refused(ModZip(side: "client"), "hud.zip", "client_only");
        Assert.Equal(("kiln-mod", false), (client["detected"]!["kind"]!.GetValue<string>(), client["detected"]!["installable"]!.GetValue<bool>()));
        Assert.Contains("client-only", client["message"]!.GetValue<string>(), StringComparison.Ordinal);
        var emf = await Refused(Zips.Make(("mod.json", "{\"id\":\"beasts\",\"name\":\"Beasts\",\"version\":\"1\",\"emf\":1}"), ("beasts.dll", "x")), "beasts.zip", "not_stageable");
        Assert.Equal("emf/mods/beasts", emf["detected"]!["target"]!.GetValue<string>());
        var dll = await Refused(FakePe.Dll(["kiln_plugin_main"]), "CoolPlugin.dll", "not_stageable");
        Assert.Equal(("plugin", "kiln/plugins/CoolPlugin.dll"), (dll["detected"]!["kind"]!.GetValue<string>(), dll["detected"]!["target"]!.GetValue<string>()));
        await Refused("{\"id\":\"x\"}"u8.ToArray(), "kiln.mod.json", "unknown");
        // bad archives: traversal, a link, a bomb, and nothing recognisable
        Assert.Equal("archive", (await Refused(Zips.Make(("kiln.mod.json", Zips.Mod()), ("../evil.dll", "x")), "evil.zip", "archive"))["code"]!.GetValue<string>());
        await Refused(Zips.Make(("kiln.mod.json", System.Text.Encoding.UTF8.GetBytes(Zips.Mod()), 0), ("link", System.Text.Encoding.UTF8.GetBytes("/etc/passwd"), 0xA1FF)), "link.zip", "archive");
        await Refused(Zips.Make(("kiln.mod.json", System.Text.Encoding.UTF8.GetBytes(Zips.Mod()), 0), ("zeros.bin", new byte[8 << 20], 0)), "bomb.zip", "archive");
        await Refused(Zips.Make(("readme.txt", "hi")), "readme.zip", "archive");
        // no plan was kept, nothing was staged, and each refusal is in the audit log
        Assert.Empty((await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates")))!["plans"]!.AsArray());
        Assert.Empty(h.Kap.Requests("update_stage"));
        Assert.Empty(Directory.Exists(Path.Combine(h.DataDir, "updates", "scratch")) ? Directory.EnumerateDirectories(Path.Combine(h.DataDir, "updates", "scratch")) : []);
        await Eventually.True(() => h.Audit.Read(100).Count(e => e.GetProperty("op").GetString() == "updates.plan" && !e.GetProperty("ok").GetBoolean()) >= 8, 3000, "the refusals in the audit log");
        Assert.Contains(h.Audit.Read(100), e => e.GetProperty("op").GetString() == "updates.plan" && e.ToString().Contains("client_only", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Only_owners_and_roles_the_owner_names_updates_install_in_may_install()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        h.Auth.Roles.Put(new RoleDef { Id = "installer", Name = "Installer", Grants = ["updates.install"] });
        h.Auth.Roles.Put(new RoleDef { Id = "wild", Name = "Wildcard", Grants = ["updates.*", "mods.*"] });
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        using var wild = await h.UserAsync("walt", "wild");
        using var installer = await h.UserAsync("ivan", BuiltinRoles.Admin, "installer");
        foreach (var c in new[] { admin, wild })
        {
            await c.ReauthAsync();
            Assert.Equal("owner_only", await OpsHarness.Client.CodeAsync(await c.PostAsync("/api/updates/uploads", new { name = "m.zip", size = 10 })));
            Assert.Equal("owner_only", await OpsHarness.Client.CodeAsync(await c.PostAsync("/api/updates/mods/remove", new { folder = "hello" })));
            Assert.Equal("owner_only", await OpsHarness.Client.CodeAsync(await c.PostAsync("/api/updates/units/mod.hello/cancel")));
            Assert.False((await OpsHarness.Client.JsonAsync(await c.GetAsync("/api/updates")))!["install"]!.GetValue<bool>());
        }
        // the named role installs, with its own proof first
        Assert.True((await OpsHarness.Client.JsonAsync(await installer.GetAsync("/api/updates")))!["install"]!.GetValue<bool>());
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await installer.PostAsync("/api/updates/uploads", new { name = "m.zip", size = 10 })));
        await installer.ReauthAsync();
        var plan = (await OpsHarness.Client.JsonAsync(await UploadAsync(installer, ModZip())))!;
        var r = await installer.PostAsync($"/api/updates/plans/{plan["id"]}/stage", new { sha256 = plan["sha256"]!.GetValue<string>() });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.Equal("web:ivan", Assert.Single(h.Kap.Requests("update_stage"))["args"]!["by"]!.GetValue<string>());
        // a Kiln update stays an owner account's; so do the sources and the switches
        var kiln = (await OpsHarness.Client.JsonAsync(await UploadAsync(installer, Zips.Make(("kiln-runtime.json", "{\"version\":\"0.2.0-dev.31.31\"}"), ("dinput8.dll", "x")), "kiln.zip")))!;
        Assert.Equal("kiln", kiln["kind"]!.GetValue<string>());
        Assert.Equal("owner_only", await OpsHarness.Client.CodeAsync(await installer.PostAsync($"/api/updates/plans/{kiln["id"]}/stage", new { sha256 = kiln["sha256"]!.GetValue<string>() })));
        Assert.Equal("owner_only", await OpsHarness.Client.CodeAsync(await installer.PostAsync("/api/updates/units/kiln/rollback")));
        Assert.Equal(HttpStatusCode.Forbidden, (await installer.PutAsync("/api/updates/sources", new { allowedOrigins = Array.Empty<string>() })).StatusCode);
        Assert.Single(h.Kap.Requests("update_stage"));
    }

    [Fact]
    public async Task Only_an_owner_hands_out_updates_install()
    {
        await using var h = await OpsHarness.StartAsync();
        h.Auth.Roles.Put(new RoleDef { Id = "installer", Name = "Installer", Grants = ["updates.view", "updates.install"] });
        h.Auth.Roles.Put(new RoleDef { Id = "manager", Name = "Manager", Grants = ["users.view", "users.manage", "users.roles", "updates.view", "updates.install"] });
        using var manager = await h.UserAsync("mona", "manager");
        await manager.ReauthAsync();
        // a manager who installs can't give installing to anyone: not by a role, not by a new account, not by a new role
        Assert.Equal(HttpStatusCode.Forbidden, (await manager.PostAsync("/api/users", new { name = "newbie", password = OpsHarness.Password + " 2", roles = new[] { "installer" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await manager.PostAsync("/api/users/roles", new { id = "inst2", name = "Inst2", grants = new[] { "updates.install" } })).StatusCode);
        // a role without it is the manager's to give
        Assert.Equal(HttpStatusCode.Created, (await manager.PostAsync("/api/users/roles", new { id = "viewer2", name = "Viewer2", grants = new[] { "updates.view" } })).StatusCode);
        // the owner can
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        Assert.Equal(HttpStatusCode.Created, (await owner.PostAsync("/api/users", new { name = "ivan", password = OpsHarness.Password + " 3", roles = new[] { "installer" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await owner.PostAsync("/api/users/roles", new { id = "inst3", name = "Inst3", grants = new[] { "updates.install" } })).StatusCode);
    }

    [Fact]
    public async Task A_mod_is_removed_at_the_next_start_through_update_remove()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        var events = new List<PanelEvent>();
        PanelEvents.Of(h.Host.Services).Published += (e, _) => { lock (events) events.Add(e); };
        PutMod(h, "hello", "hello");
        PutMod(h, "kiln-admin", "kiln-admin");
        PutMod(h, Product.ModId, Product.ModId);
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/mods/remove", new { folder = "hello" })));
        await owner.ReauthAsync();
        var r = await owner.PostAsync("/api/updates/mods/remove", new { folder = "hello", id = "hello" });
        Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        Assert.True((await OpsHarness.Client.JsonAsync(r))!["staged"]!["removal"]!.GetValue<bool>());
        var args = Assert.Single(h.Kap.Requests("update_remove"))["args"]!;
        Assert.Equal(("hello", "hello", "web:olivia"), (args["folder"]!.GetValue<string>(), args["id"]!.GetValue<string>(), args["by"]!.GetValue<string>()));
        Assert.True(File.Exists(Path.Combine(h.Tmp.Path, "kiln", "mods", "hello", "kiln.mod.json")));  // nothing removed now
        await Eventually.True(() => h.Audit.Read(50).Any(e => e.GetProperty("op").GetString() == "updates.remove" && e.GetProperty("ok").GetBoolean()), 3000, "the audit entry");
        await Eventually.True(() => { lock (events) return events.Any(e => e.Topic == UpdateRoutes.StagedTopic && e.Payload["change"]?.GetValue<string>() == "remove"); }, 3000, "the event");
        // never the panel's own folder or Kiln.Admin's; never a folder that is not there; never a path
        Assert.Equal("needed_by_the_panel", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/mods/remove", new { folder = "kiln-admin" })));
        Assert.Equal("needed_by_the_panel", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/mods/remove", new { folder = Product.ModId })));
        Assert.Equal(HttpStatusCode.NotFound, (await owner.PostAsync("/api/updates/mods/remove", new { folder = "gone" })).StatusCode);
        Assert.Equal((HttpStatusCode)422, (await owner.PostAsync("/api/updates/mods/remove", new { folder = "../data" })).StatusCode);
        Assert.Single(h.Kap.Requests("update_remove"));
    }

    [Fact]
    public async Task Removal_on_an_older_kiln_says_what_it_needs()
    {
        await using var h = await OpsHarness.StartAsync(Kiln(() => "", remove: false));
        PutMod(h, "hello", "hello");
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        Assert.False((await OpsHarness.Client.JsonAsync(await owner.GetAsync("/api/updates")))!["canRemove"]!.GetValue<bool>());
        await owner.ReauthAsync();
        var r = await owner.PostAsync("/api/updates/mods/remove", new { folder = "hello" });
        Assert.Equal("kiln_too_old", await OpsHarness.Client.CodeAsync(r));
        Assert.Empty(h.Kap.Requests("update_remove"));
    }
    /// <summary>0.3.0: a .kiln package (kiln.mod.json at its top), or the release zip that holds only one, is checked and
    /// staged as the mod's folder through update_stage (the only kind of mod Kiln.Admin's staging places), with a note that
    /// says so.</summary>
    [Fact]
    public async Task A_kiln_package_or_its_release_zip_is_staged_as_the_mods_folder()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var kiln = Zips.Make(("kiln.mod.json", "{\"id\":\"cool-mod\",\"version\":\"1.2.0\",\"name\":\"Cool Mod\",\"side\":\"server\"}"), ("Cool.dll", new string('M', 3000)));
        foreach (var (bytes, name) in new[] { (kiln, "cool-mod-1.2.0.kiln"), (Zips.Make(("cool-mod-1.2.0.kiln", kiln, 0)), "cool-mod-1.2.0.zip") })
        {
            var fin = await UploadAsync(owner, bytes, name);
            Assert.True(fin.StatusCode == HttpStatusCode.Created, await fin.Content.ReadAsStringAsync());
            var plan = (await OpsHarness.Client.JsonAsync(fin))!;
            Assert.Equal(("install", "cool-mod", "kiln/mods/cool-mod"), (plan["change"]!.GetValue<string>(), plan["modId"]!.GetValue<string>(),
                plan["detected"]!["target"]!.GetValue<string>()));
            Assert.Contains(plan["warnings"]!.AsArray(), w => w!.GetValue<string>().StartsWith("cool-mod-1.2.0.kiln is a .kiln package", StringComparison.Ordinal));
            var r = await owner.PostAsync($"/api/updates/plans/{plan["id"]}/stage", new { sha256 = Convert.ToHexStringLower(SHA256.HashData(bytes)) });
            Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync());
        }
        foreach (var stage in h.Kap.Requests("update_stage"))
            Assert.Equal(["Cool.dll", "kiln.mod.json"], stage["args"]!["files"]!.AsArray().Select(f => f!["path"]!.GetValue<string>()));
        Assert.Equal(2, h.Kap.Requests("update_stage").Count());
        Assert.False(Directory.Exists(Path.Combine(h.Tmp.Path, "kiln", "mods", "cool-mod")));  // nothing written to kiln/mods
    }

    /// <summary>0.3.0: a mod installed as a .kiln package is not updated with a folder (the folder would load instead and
    /// leave two versions); the refusal says where the package is and how to update it.</summary>
    [Fact]
    public async Task A_mod_installed_as_a_kiln_package_is_not_staged_as_a_folder_beside_it()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        var mods = Path.Combine(h.Tmp.Path, "kiln", "mods");
        Directory.CreateDirectory(mods);
        File.WriteAllBytes(Path.Combine(mods, "cool-mod-1.0.0.kiln"), Zips.Make(("kiln.mod.json", Zips.Mod(version: "1.0.0"))));
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var r = await UploadAsync(owner, ModZip());
        Assert.Equal((HttpStatusCode)422, r.StatusCode);
        var err = (await OpsHarness.Client.JsonAsync(r))!["error"]!;
        Assert.Equal(("package_installed", "kiln/mods/cool-mod-1.0.0.kiln", false), (err["code"]!.GetValue<string>(),
            err["detected"]!["target"]!.GetValue<string>(), err["detected"]!["installable"]!.GetValue<bool>()));
        Assert.Contains("replace that file with the new .kiln", err["message"]!.GetValue<string>(), StringComparison.Ordinal);
        // switched off (kiln/disabled/kiln) counts too
        var off = Path.Combine(h.Tmp.Path, "kiln", "disabled", "kiln");
        Directory.CreateDirectory(off);
        File.Move(Path.Combine(mods, "cool-mod-1.0.0.kiln"), Path.Combine(off, "cool-mod-1.0.0.kiln"));
        err = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, ModZip())))!["error"]!;
        Assert.Equal("kiln/disabled/kiln/cool-mod-1.0.0.kiln", err["detected"]!["target"]!.GetValue<string>());
        Assert.Empty(h.Kap.Requests("update_stage"));
    }

    /// <summary>0.3.0: Kiln.Admin's update_remove takes folders: a .kiln package is not sent to it.</summary>
    [Fact]
    public async Task A_kiln_package_is_not_removed_through_update_remove()
    {
        await using var h = await OpsHarness.StartAsync(Kiln(() => ""));
        var mods = Path.Combine(h.Tmp.Path, "kiln", "mods");
        Directory.CreateDirectory(mods);
        File.WriteAllBytes(Path.Combine(mods, "cool-mod.kiln"), Zips.Make(("kiln.mod.json", Zips.Mod())));
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        Assert.Equal("package", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/mods/remove", new { folder = "cool-mod.kiln" })));
        Assert.Empty(h.Kap.Requests("update_remove"));
        Assert.True(File.Exists(Path.Combine(mods, "cool-mod.kiln")));
    }
}
