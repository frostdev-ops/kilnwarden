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
    private static byte[] KilnPackage(string id = "cool-mod", string version = "1.2.0", string name = "Cool Mod", string side = "server") =>
        Zips.Make(("kiln.mod.json", $"{{\"id\":\"{id}\",\"version\":\"{version}\",\"name\":\"{name}\",\"side\":\"{side}\"}}"), ("Cool.dll", new string('M', 3000)));

    private static void PutPackage(OpsHarness h, string file, string id = "cool-mod", string version = "1.0.0", bool off = false)
    {
        var dir = off ? Path.Combine(h.Tmp.Path, "kiln", "disabled", "kiln") : Path.Combine(h.Tmp.Path, "kiln", "mods");
        Directory.CreateDirectory(dir);
        File.WriteAllBytes(Path.Combine(dir, file), KilnPackage(id, version));
    }

    /// <summary>0.3.1 (Kiln 32.25+): a bare .kiln package or a release zip holding a single .kiln is staged natively as
    /// a single .kiln file in incoming, with the .kiln file's own SHA-256 (not the outer zip's), and cleaned up after.</summary>
    [Fact]
    public async Task A_kiln_package_or_its_release_zip_is_staged_natively_as_a_kiln_file()
    {
        string? incoming = null;
        var seenIncoming = new List<(string Source, bool IsFile, byte[] Bytes)>();
        await using var h = await OpsHarness.StartAsync(k =>
        {
            k.Ops = [.. FakeKap.DefaultOps, "update_remove"];
            k.Answer = req =>
            {
                var args = req["args"] as JsonObject;
                var op = req["op"]!.GetValue<string>();
                if (op == "update_stage")
                {
                    var src = args!["source"]!.GetValue<string>();
                    var full = Path.Combine(incoming!, src);
                    seenIncoming.Add((src, File.Exists(full) && !Directory.Exists(full), File.ReadAllBytes(full)));
                    return Res(req, new JsonObject { ["unit"] = $"mod.{args["id"]!.GetValue<string>()}.kiln", ["staged"] = new JsonObject { ["version"] = "1.2.0", ["package"] = true } });
                }
                return Res(req, op == "update_list"
                    ? new JsonObject { ["incoming"] = incoming!, ["units"] = new JsonArray() }
                    : new JsonObject { ["args"] = args?.DeepClone() });
            };
        });
        incoming = h.Incoming;
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();
        var kiln = KilnPackage();
        var kilnSha = Convert.ToHexStringLower(SHA256.HashData(kiln));
        var wrapper = Zips.Make(("cool-mod-1.2.0.kiln", kiln, 0));
        var wrapperSha = Convert.ToHexStringLower(SHA256.HashData(wrapper));
        Assert.NotEqual(kilnSha, wrapperSha);

        foreach (var (bytes, name, confirmSha) in new[] { (kiln, "cool-mod-1.2.0.kiln", kilnSha), (wrapper, "cool-mod-1.2.0.zip", wrapperSha) })
        {
            var fin = await UploadAsync(owner, bytes, name);
            Assert.True(fin.StatusCode == HttpStatusCode.Created, await fin.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
            var plan = (await OpsHarness.Client.JsonAsync(fin))!;
            Assert.Equal(("install", "cool-mod", "cool-mod.kiln", true, "kiln/mods/cool-mod.kiln"),
                (plan["change"]!.GetValue<string>(), plan["modId"]!.GetValue<string>(), plan["folder"]!.GetValue<string>(),
                 plan["package"]!.GetValue<bool>(), plan["detected"]!["target"]!.GetValue<string>()));
            Assert.DoesNotContain(plan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("as a mod folder", StringComparison.Ordinal));
            var r = await owner.PostAsync($"/api/updates/plans/{plan["id"]}/stage", new { sha256 = confirmSha });
            Assert.True(r.StatusCode == HttpStatusCode.OK, await r.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        }

        Assert.Equal(2, seenIncoming.Count);
        var requests = h.Kap.Requests("update_stage").ToList();
        Assert.Equal(2, requests.Count);
        for (var i = 0; i < 2; i++)
        {
            var args = requests[i]["args"]!.AsObject();
            var src = args["source"]!.GetValue<string>();
            Assert.StartsWith(UpdateRoutes.IncomingPrefix, src, StringComparison.Ordinal);
            Assert.EndsWith(".kiln", src, StringComparison.Ordinal);
            Assert.Null(args["folder"]);
            Assert.Equal("cool-mod", args["id"]!.GetValue<string>());
            var files = args["files"]!.AsArray();
            var only = Assert.Single(files)!.AsObject();
            Assert.Equal((src, kilnSha), (only["path"]!.GetValue<string>(), only["sha256"]!.GetValue<string>()));
            Assert.True(seenIncoming[i].IsFile);
            Assert.Equal(kiln, seenIncoming[i].Bytes);
        }
        // temp .kiln files in incoming were deleted after update_stage
        Assert.Empty(Directory.EnumerateFileSystemEntries(h.Incoming));
        Assert.False(File.Exists(Path.Combine(h.Tmp.Path, "kiln", "mods", "cool-mod.kiln")));
    }

    /// <summary>0.3.1: updating a mod already installed as a .kiln (enabled or switched off) succeeds, picks the target
    /// by Kiln's folder-wins rule, and warns when another unit for the same mod or a staged replaces conflicts.</summary>
    [Fact]
    public async Task Updating_an_installed_kiln_package_succeeds_and_reports_target_and_warnings()
    {
        string? incoming = null;
        var units = new JsonArray();
        await using var h = await OpsHarness.StartAsync(k =>
        {
            k.Ops = [.. FakeKap.DefaultOps, "update_remove"];
            k.Answer = req => Res(req, req["op"]!.GetValue<string>() switch
            {
                "update_list" => new JsonObject { ["incoming"] = incoming!, ["units"] = units.DeepClone() },
                "update_stage" => new JsonObject { ["unit"] = "mod.cool-mod.kiln", ["staged"] = new JsonObject { ["version"] = "1.2.0", ["package"] = true } },
                _ => new JsonObject(),
            });
        });
        incoming = h.Incoming;
        PutPackage(h, "cool-mod-1.0.0.kiln", "cool-mod", "1.0.0", off: false);
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();

        // enabled .kiln updated with a new .kiln: target is kiln/mods/cool-mod.kiln and notes the old filename replaced
        var plan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(), "cool-mod-1.2.0.kiln")))!;
        Assert.Equal(("update", "1.0.0", "cool-mod.kiln", "kiln/mods/cool-mod.kiln"),
            (plan["change"]!.GetValue<string>(), plan["current"]!.GetValue<string>(), plan["folder"]!.GetValue<string>(), plan["detected"]!["target"]!.GetValue<string>()));
        Assert.Contains(plan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("replaces kiln/mods/cool-mod-1.0.0.kiln", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{plan["id"]}")).StatusCode);

        // switched-off .kiln only: target is kiln/disabled/kiln/cool-mod.kiln
        File.Delete(Path.Combine(h.Tmp.Path, "kiln", "mods", "cool-mod-1.0.0.kiln"));
        PutPackage(h, "cool-mod-1.0.0.kiln", "cool-mod", "1.0.0", off: true);
        plan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(), "cool-mod-1.2.0.kiln")))!;
        Assert.Equal(("update", "1.0.0", "cool-mod.kiln", "kiln/disabled/kiln/cool-mod.kiln"),
            (plan["change"]!.GetValue<string>(), plan["current"]!.GetValue<string>(), plan["folder"]!.GetValue<string>(), plan["detected"]!["target"]!.GetValue<string>()));
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{plan["id"]}")).StatusCode);

        // staged change or rollback on another unit for the same id triggers a warning
        units.Add(new JsonObject
        {
            ["unit"] = "mod.cool-mod", ["kind"] = "mod", ["folder"] = "cool-mod", ["id"] = "cool-mod",
            ["staged"] = new JsonObject { ["version"] = "1.1.0", ["replaces"] = new JsonArray("kiln/disabled/kiln/cool-mod-1.0.0.kiln") },
            ["rollback"] = new JsonObject { ["requested"] = "2026-12-09T00:00:00Z", ["by"] = "web:olivia" },
        });
        plan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(), "cool-mod-1.2.0.kiln")))!;
        Assert.Contains(plan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("already staged", StringComparison.Ordinal));
        Assert.Contains(plan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("rollback of this unit is waiting", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{plan["id"]}")).StatusCode);

        // another unit (different id) whose staged.replaces touches one of this mod's copies warns too
        units.Clear();
        units.Add(new JsonObject
        {
            ["unit"] = "mod.other.kiln", ["kind"] = "mod", ["folder"] = "other.kiln", ["id"] = "other",
            ["staged"] = new JsonObject { ["version"] = "2.0.0", ["replaces"] = new JsonArray("kiln/disabled/kiln/cool-mod-1.0.0.kiln") },
        });
        plan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(), "cool-mod-1.2.0.kiln")))!;
        Assert.Contains(plan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("mod.other.kiln", StringComparison.Ordinal) && w.GetValue<string>().Contains("cool-mod-1.0.0.kiln", StringComparison.Ordinal));
    }

    /// <summary>0.3.1: upgrading a folder-installed mod with a .kiln (and vice versa) succeeds, respects folder-wins
    /// for current version, and notes the replaced copy.</summary>
    [Fact]
    public async Task Folder_and_kiln_package_upgrades_replace_each_other_with_folder_wins_current()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        PutMod(h, "Cool-Mod-Folder", "cool-mod", "1.1.0");
        PutPackage(h, "cool-mod-0.9.0.kiln", "cool-mod", "0.9.0", off: false);
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();

        // uploading a .kiln when both a folder (1.1.0) and an older .kiln (0.9.0) exist: folder wins for current
        var pkgPlan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(version: "1.2.0"), "cool-mod-1.2.0.kiln")))!;
        Assert.Equal(("update", "1.1.0", "cool-mod.kiln", "kiln/mods/cool-mod.kiln"),
            (pkgPlan["change"]!.GetValue<string>(), pkgPlan["current"]!.GetValue<string>(), pkgPlan["folder"]!.GetValue<string>(), pkgPlan["detected"]!["target"]!.GetValue<string>()));
        Assert.Contains(pkgPlan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("kiln/mods/Cool-Mod-Folder", StringComparison.Ordinal) &&
                                                            w.GetValue<string>().Contains("kiln/mods/cool-mod-0.9.0.kiln", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{pkgPlan["id"]}")).StatusCode);

        // uploading a folder zip when only a .kiln is installed: folder target kiln/mods/cool-mod, replaces the .kiln
        Directory.Delete(Path.Combine(h.Tmp.Path, "kiln", "mods", "Cool-Mod-Folder"), true);
        var folderPlan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, ModZip(), "cool-mod.zip")))!;
        Assert.Equal(("update", "0.9.0", "cool-mod", false, "kiln/mods/cool-mod"),
            (folderPlan["change"]!.GetValue<string>(), folderPlan["current"]!.GetValue<string>(), folderPlan["folder"]!.GetValue<string>(),
             folderPlan["package"]!.GetValue<bool>(), folderPlan["detected"]!["target"]!.GetValue<string>()));
        Assert.Contains(folderPlan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("replaces kiln/mods/cool-mod-0.9.0.kiln", StringComparison.Ordinal));
    }

    /// <summary>0.3.1 (Kiln 32.25+): update_remove removes enabled and disabled .kiln packages with accurate audit
    /// targets, while locked .kiln packages (kilnwarden) stay refused; cancel and rollback accept mod.&lt;id&gt;.kiln.</summary>
    [Fact]
    public async Task Kiln_packages_are_removed_canceled_and_rolled_back_natively_and_locked_packages_stay_refused()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        PutPackage(h, "cool-mod.kiln", "cool-mod", "1.0.0", off: false);
        PutPackage(h, "sleepy.kiln", "sleepy", "0.8.0", off: true);
        PutPackage(h, "kilnwarden-0.3.1.kiln", Product.ModId, "0.3.1", off: false);
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();

        // enabled .kiln
        var r1 = await owner.PostAsync("/api/updates/mods/remove", new { folder = "cool-mod.kiln", id = "cool-mod" });
        Assert.True(r1.StatusCode == HttpStatusCode.OK, await r1.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        // disabled .kiln
        var r2 = await owner.PostAsync("/api/updates/mods/remove", new { folder = "sleepy.kiln", id = "sleepy" });
        Assert.True(r2.StatusCode == HttpStatusCode.OK, await r2.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        // locked .kiln (kilnwarden) is still refused
        var r3 = await owner.PostAsync("/api/updates/mods/remove", new { folder = "kilnwarden-0.3.1.kiln" });
        Assert.Equal("needed_by_the_panel", await OpsHarness.Client.CodeAsync(r3));

        var removes = h.Kap.Requests("update_remove").ToList();
        Assert.Equal(2, removes.Count);
        Assert.Equal("cool-mod.kiln", removes[0]["args"]!["folder"]!.GetValue<string>());
        Assert.Equal("sleepy.kiln", removes[1]["args"]!["folder"]!.GetValue<string>());

        await Eventually.True(() => h.Audit.Read(50).Count(e => e.GetProperty("op").GetString() == "updates.remove" && e.GetProperty("ok").GetBoolean()) >= 2, 3000, "remove audits");
        var auditText = string.Join("\n", h.Audit.Read(50).Where(e => e.GetProperty("op").GetString() == "updates.remove").Select(e => e.ToString()));
        Assert.Contains("kiln/mods/cool-mod.kiln", auditText, StringComparison.Ordinal);
        Assert.Contains("kiln/disabled/kiln/sleepy.kiln", auditText, StringComparison.Ordinal);

        // cancel and rollback accept mod.<id>.kiln units
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/api/updates/units/mod.cool-mod.kiln/cancel")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/api/updates/units/mod.cool-mod.kiln/rollback")).StatusCode);
        Assert.Equal("mod.cool-mod.kiln", Assert.Single(h.Kap.Requests("update_cancel"))["args"]!["unit"]!.GetValue<string>());
        Assert.Equal("mod.cool-mod.kiln", Assert.Single(h.Kap.Requests("update_rollback"))["args"]!["unit"]!.GetValue<string>());
    }

    /// <summary>0.3.1: tampering with the staged wrapper zip after plan creation is refused, mod ids over 59 bytes
    /// (making &lt;id&gt;.kiln &gt; 64 bytes) are refused, and SweepIncoming removes stale .kiln files as well as folders.</summary>
    [Fact]
    public async Task Wrapper_zip_tamper_id_length_and_incoming_file_sweep_are_guarded()
    {
        string? incoming = null;
        await using var h = await OpsHarness.StartAsync(Kiln(() => incoming!));
        incoming = h.Incoming;
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();

        // mod id 60 chars -> id + ".kiln" is 65 bytes (> 64 byte ModFolderOk limit): refused
        var longId = new string('a', 60);
        var longRes = await UploadAsync(owner, KilnPackage(id: longId), $"{longId}.kiln");
        Assert.Equal((HttpStatusCode)422, longRes.StatusCode);
        Assert.Equal("archive", await OpsHarness.Client.CodeAsync(longRes));

        // tamper with wrapper zip on disk after plan creation: stage returns 409 checksum and calls no update_stage
        var wrapper = Zips.Make(("cool-mod-1.2.0.kiln", KilnPackage(), 0));
        var fin = await UploadAsync(owner, wrapper, "cool-mod-1.2.0.zip");
        Assert.Equal(HttpStatusCode.Created, fin.StatusCode);
        var plan = (await OpsHarness.Client.JsonAsync(fin))!;
        var planId = plan["id"]!.GetValue<string>();
        var scratchZip = Path.Combine(h.DataDir, "updates", "scratch", planId, "package.zip");
        File.WriteAllBytes(scratchZip, Zips.Make(("cool-mod-1.2.0.kiln", KilnPackage(version: "9.9.9"), 0)));
        var stageRes = await owner.PostAsync($"/api/updates/plans/{planId}/stage", new { sha256 = plan["sha256"]!.GetValue<string>() });
        Assert.Equal(HttpStatusCode.Conflict, stageRes.StatusCode);
        Assert.Equal("checksum", await OpsHarness.Client.CodeAsync(stageRes));
        Assert.Empty(h.Kap.Requests("update_stage"));

        // SweepIncoming deletes stale leftover .kiln files as well as folders, skips symlinks and unrelated files
        Directory.CreateDirectory(h.Incoming);
        var staleFile = Path.Combine(h.Incoming, UpdateRoutes.IncomingPrefix + "p-stale.kiln");
        var unrelated = Path.Combine(h.Incoming, "other-tool.kiln");
        var outsideDir = Path.Combine(h.Tmp.Path, "outside-keep");
        Directory.CreateDirectory(outsideDir);
        File.WriteAllText(Path.Combine(outsideDir, "keep.txt"), "keep");
        var linkInIncoming = Path.Combine(h.Incoming, UpdateRoutes.IncomingPrefix + "p-link");
        File.WriteAllBytes(staleFile, [1, 2, 3]);
        File.WriteAllBytes(unrelated, [4, 5, 6]);
        Directory.CreateSymbolicLink(linkInIncoming, outsideDir);
        h.Time.Set(DateTimeOffset.UtcNow + TimeSpan.FromHours(2));
        UpdateRoutes.SweepIncoming(h.Incoming, h.Time);
        Assert.False(File.Exists(staleFile));
        Assert.True(File.Exists(unrelated));
        Assert.NotNull(new DirectoryInfo(linkInIncoming).LinkTarget);
        Assert.True(File.Exists(Path.Combine(outsideDir, "keep.txt")));

        // PlanStore.Delete removes a symlink itself without deleting the target directory's contents
        PlanStore.Delete(linkInIncoming);
        Assert.False(Directory.Exists(linkInIncoming));
        Assert.Null(new FileInfo(linkInIncoming).LinkTarget);
        Assert.True(File.Exists(Path.Combine(outsideDir, "keep.txt")));

        // SweepIncoming does not follow when incoming itself is a symlink
        var symIncoming = Path.Combine(h.Tmp.Path, "incoming-symlink");
        Directory.CreateSymbolicLink(symIncoming, outsideDir);
        File.WriteAllText(Path.Combine(outsideDir, UpdateRoutes.IncomingPrefix + "p-keep.kiln"), "stay");
        UpdateRoutes.SweepIncoming(symIncoming, h.Time);
        Assert.True(File.Exists(Path.Combine(outsideDir, UpdateRoutes.IncomingPrefix + "p-keep.kiln")));
    }

    /// <summary>0.3.1 review edge cases: disabled folder wins on/off over enabled .kiln, uppercase .KILN and
    /// subdirectory wrapper zips work, malformed wrapped .kiln and device-name ids are refused, 59-char ids pass,
    /// unreadable versioned kilnwarden packages stay locked while self-updating kilnwarden via Add mods is allowed,
    /// duplicate on+off .kiln warns on plan and returns 409 both on remove, and timed-out staging keeps incoming file.</summary>
    [Fact]
    public async Task Native_kiln_edge_cases_folder_wins_off_locks_duplicates_and_timeout_are_handled()
    {
        string? incoming = null;
        var stageTimeout = false;
        await using var h = await OpsHarness.StartAsync(k =>
        {
            k.Ops = [.. FakeKap.DefaultOps, "update_remove"];
            k.Answer = req =>
            {
                var op = req["op"]!.GetValue<string>();
                if (op == "update_stage" && stageTimeout)
                    return new JsonObject { ["t"] = "res", ["ok"] = false, ["op"] = op, ["ms"] = 1, ["code"] = "timeout", ["error"] = "timed out" };
                return Res(req, op == "update_list"
                    ? new JsonObject { ["incoming"] = incoming!, ["units"] = new JsonArray() }
                    : new JsonObject { ["unit"] = "mod." + (req["args"]?["id"]?.GetValue<string>() ?? "x") + ".kiln" });
            };
        });
        incoming = h.Incoming;
        using var owner = await h.UserAsync("olivia", BuiltinRoles.Owner);
        await owner.ReauthAsync();

        // disabled folder + enabled .kiln -> folder-wins on/off puts new .kiln into kiln/disabled/kiln/<id>.kiln
        PutMod(h, "Cool-Folder", "cool-mod", "1.1.0");
        File.WriteAllText(Path.Combine(h.Tmp.Path, "kiln", "mods", "Cool-Folder", ".disabled"), "off");
        PutPackage(h, "cool-mod-1.0.0.kiln", "cool-mod", "1.0.0", off: false);
        var offFolderPlan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(version: "1.2.0"), "COOL-MOD.KILN")))!;
        Assert.Equal(("update", "1.1.0", "cool-mod.kiln", "kiln/disabled/kiln/cool-mod.kiln"),
            (offFolderPlan["change"]!.GetValue<string>(), offFolderPlan["current"]!.GetValue<string>(),
             offFolderPlan["folder"]!.GetValue<string>(), offFolderPlan["detected"]!["target"]!.GetValue<string>()));
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{offFolderPlan["id"]}")).StatusCode);

        // malformed .kiln with a wrapping folder prefix -> 422 archive
        var wrappedPrefixKiln = Zips.Make(("cool-mod/kiln.mod.json", "{\"id\":\"cool-mod\",\"version\":\"1.2.0\",\"side\":\"server\"}"), ("cool-mod/Cool.dll", "MZ"));
        var badPrefixRes = await UploadAsync(owner, wrappedPrefixKiln, "cool-mod.kiln");
        Assert.Equal((HttpStatusCode)422, badPrefixRes.StatusCode);
        Assert.Equal("archive", await OpsHarness.Client.CodeAsync(badPrefixRes));

        // 59-char mod id -> id + ".kiln" == 64 bytes -> accepted; Windows device name id -> refused
        var id59 = new string('a', 59);
        var ok59 = await UploadAsync(owner, KilnPackage(id: id59), $"{id59}.kiln");
        Assert.Equal(HttpStatusCode.Created, ok59.StatusCode);
        var p59 = (await OpsHarness.Client.JsonAsync(ok59))!;
        Assert.Equal($"{id59}.kiln", p59["folder"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{p59["id"]}")).StatusCode);
        var devRes = await UploadAsync(owner, KilnPackage(id: "con"), "con.kiln");
        Assert.Equal((HttpStatusCode)422, devRes.StatusCode);
        Assert.Equal("archive", await OpsHarness.Client.CodeAsync(devRes));

        // unreadable versioned kilnwarden & kiln-admin packages are locked; unrelated kilnwarden-extras is NOT locked;
        // updating kilnwarden itself via Add mods (update_stage) IS allowed
        var modsDir = Path.Combine(h.Tmp.Path, "kiln", "mods");
        Directory.CreateDirectory(modsDir);
        File.WriteAllBytes(Path.Combine(modsDir, "kilnwarden-0.3.1-nexus.kiln"), [0, 1, 2, 3]);
        File.WriteAllBytes(Path.Combine(modsDir, "kiln-admin-0.2.0.kiln"), [0, 1, 2, 3]);
        PutPackage(h, "kilnwarden-extras.kiln", "kilnwarden-extras", "1.0.0", off: false);
        Assert.Equal("needed_by_the_panel", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/mods/remove", new { folder = "kilnwarden-0.3.1-nexus.kiln" })));
        Assert.Equal("needed_by_the_panel", await OpsHarness.Client.CodeAsync(await owner.PostAsync("/api/updates/mods/remove", new { folder = "kiln-admin-0.2.0.kiln" })));
        var extrasRemove = await owner.PostAsync("/api/updates/mods/remove", new { folder = "kilnwarden-extras.kiln", id = "kilnwarden-extras" });
        Assert.Equal(HttpStatusCode.OK, extrasRemove.StatusCode);

        var kwUpdate = await UploadAsync(owner, KilnPackage(id: Product.ModId, version: "0.3.2", name: Product.Name), "kilnwarden-0.3.2.kiln");
        Assert.Equal(HttpStatusCode.Created, kwUpdate.StatusCode);
        var kwPlan = (await OpsHarness.Client.JsonAsync(kwUpdate))!;
        var kwStage = await owner.PostAsync($"/api/updates/plans/{kwPlan["id"]}/stage", new { sha256 = kwPlan["sha256"]!.GetValue<string>() });
        Assert.Equal(HttpStatusCode.OK, kwStage.StatusCode);

        // duplicate on+off .kiln: remove returns 409 both (no update_remove sent), and plan warns
        PutPackage(h, "dup.kiln", "dup", "1.0.0", off: false);
        PutPackage(h, "dup.kiln", "dup", "1.0.0", off: true);
        var removeCountBefore = h.Kap.Requests("update_remove").Count();
        var dupRemove = await owner.PostAsync("/api/updates/mods/remove", new { folder = "dup.kiln", id = "dup" });
        Assert.Equal(HttpStatusCode.Conflict, dupRemove.StatusCode);
        Assert.Equal("both", await OpsHarness.Client.CodeAsync(dupRemove));
        Assert.Equal(removeCountBefore, h.Kap.Requests("update_remove").Count());
        var dupPlan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, KilnPackage(id: "dup", version: "1.1.0"), "dup.kiln")))!;
        Assert.Contains(dupPlan["warnings"]!.AsArray(), w => w!.GetValue<string>().Contains("are both there", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/updates/plans/{dupPlan["id"]}")).StatusCode);

        // timed-out update_stage leaves the incoming .kiln file untouched in finally, and retrying while it exists refuses without deleting it
        stageTimeout = true;
        var nestedWrap = Zips.Make(("release/COOL-MOD.KILN", KilnPackage(id: "timeout-mod", version: "1.0.0"), 0));
        var tPlan = (await OpsHarness.Client.JsonAsync(await UploadAsync(owner, nestedWrap, "timeout-mod.zip")))!;
        var tPlanId = tPlan["id"]!.GetValue<string>();
        var tStage = await owner.PostAsync($"/api/updates/plans/{tPlanId}/stage", new { sha256 = tPlan["sha256"]!.GetValue<string>() });
        Assert.Equal(HttpStatusCode.BadGateway, tStage.StatusCode);
        Assert.Equal("kap_timeout", await OpsHarness.Client.CodeAsync(tStage));
        var leftFile = Path.Combine(h.Incoming, UpdateRoutes.IncomingPrefix + tPlanId + ".kiln");
        Assert.True(File.Exists(leftFile));
        var retryStage = await owner.PostAsync($"/api/updates/plans/{tPlanId}/stage", new { sha256 = tPlan["sha256"]!.GetValue<string>() });
        Assert.Equal((HttpStatusCode)422, retryStage.StatusCode);
        Assert.Equal("archive", await OpsHarness.Client.CodeAsync(retryStage));
        Assert.True(File.Exists(leftFile));
    }
}
