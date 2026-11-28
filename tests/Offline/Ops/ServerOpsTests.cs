// SPDX-License-Identifier: MIT
// 0.1.5 (Genshi on Nexus 301): a backup schedule keeps the newest K of its own backups and never deletes any other; keep-K
// is on only after its "would delete" preview was confirmed; a restart schedule asks Kiln.Admin for restart support at
// run time and can ask the supervisor for a SteamCMD update; the Supervision page reads and sets the supervisor's
// settings (never a program or a path) with a recent proof.
using System.Net;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Offline.Support;
using Kilnwarden.Ops;

namespace Kilnwarden.Offline.Ops;

public class ServerOpsTests
{
    private static readonly string[] Ops = [.. FakeKap.DefaultOps, "backup_list", "backup_create", "backup_delete", "supervisor_get", "supervisor_set"];

    private static JsonObject Res(JsonObject req, JsonNode? data) => new()
    {
        ["t"] = "res", ["ok"] = true, ["op"] = req["op"]!.GetValue<string>(), ["ms"] = 1, ["data"] = data,
    };

    /// <summary>A Kiln.Saves stand-in: backup_create adds a backup, backup_list lists them (with two made by hand and an
    /// update's), backup_delete removes one.</summary>
    private sealed class Saves
    {
        public readonly List<JsonObject> All =
        [
            new() { ["folder"] = "20261120-010000-manual", ["name"] = "manual", ["created"] = "2026-11-20T01:00:00Z" },
            new() { ["folder"] = "20261121-010000-launcher-20261121T010000Z", ["name"] = "launcher-20261121T010000Z", ["created"] = "2026-11-21T01:00:00Z" },
            // looks like a scheduled one, but no schedule made it
            new() { ["folder"] = "20261122-010000-scheduled-20261122-0100", ["name"] = "scheduled-20261122-0100", ["created"] = "2026-11-22T01:00:00Z" },
        ];
        public readonly List<string> Deleted = [];
        private int _n;

        public JsonObject? Answer(JsonObject req)
        {
            var op = req["op"]!.GetValue<string>();
            var args = req["args"] as JsonObject;
            switch (op)
            {
                case "backup_create":
                {
                    var name = args!["name"]!.GetValue<string>();
                    var created = new DateTimeOffset(2026, 11, 23, 6, 0, 0, TimeSpan.Zero).AddMinutes(++_n);
                    var b = new JsonObject { ["folder"] = $"{created:yyyyMMdd-HHmmss}-{name}", ["name"] = name, ["created"] = created.ToString("O") };
                    All.Add(b);
                    return Res(req, b.DeepClone());
                }
                case "backup_list":
                    return Res(req, new JsonArray([.. All.Select(b => b.DeepClone())]));
                case "backup_delete":
                {
                    var name = args!["name"]!.GetValue<string>();
                    Deleted.Add(name);
                    All.RemoveAll(b => b["folder"]!.GetValue<string>() == name);
                    return Res(req, new JsonObject { ["deleted"] = name });
                }
                default:
                    return Res(req, new JsonObject());
            }
        }
    }

    private static object Backup(int? keep, int? confirmed, bool enabled = true) => new
    {
        name = "Hourly backup", kind = "backup", enabled,
        when = new { type = "interval", everyMinutes = 60, anchor = OpsHarness.Start.AddHours(1).ToString("O") },
        @params = keep is null ? new { } : confirmed is null ? (object)new { keep } : new { keep, keepConfirmed = confirmed },
    };

    [Fact]
    public void The_plan_counts_only_the_schedules_own_backups_that_are_still_listed()
    {
        var t = new DateTimeOffset(2026, 11, 23, 0, 0, 0, TimeSpan.Zero);
        OwnedBackup O(int h) => new("sch-a", $"f{h}", $"scheduled-{h}", t.AddHours(h));
        ListedBackup L(int h, string? name = null) => new($"f{h}", name ?? $"scheduled-{h}", t.AddHours(h));
        var owned = new[] { O(1), O(2), O(3), O(4), new OwnedBackup("sch-b", "f9", "scheduled-9", t.AddHours(9)) };
        var listed = new[] { L(1), L(2), L(3), L(4, "renamed"), L(9), new ListedBackup("manual", "manual", t), L(5) };
        var p = OwnedBackupStore.Plan(owned.Where(o => o.Schedule == "sch-a"), listed, 2);
        Assert.Equal(["f3", "f2"], p.Keeps.Select(b => b.Folder));
        Assert.Equal(["f1"], p.DeletesNow.Select(b => b.Folder));
        Assert.Equal(["f2"], p.DeletesAfterNext.Select(b => b.Folder));
        // f4 is listed under another name, f5 and f9 and manual are not this schedule's: never in a plan
        Assert.DoesNotContain(p.Keeps.Concat(p.DeletesNow).Concat(p.DeletesAfterNext), b => b.Folder is "f4" or "f5" or "f9" or "manual");
        Assert.Empty(OwnedBackupStore.Plan([], listed, 1).DeletesNow);
    }

    [Fact]
    public async Task A_backup_schedule_keeps_its_newest_K_and_never_deletes_another_backup()
    {
        var saves = new Saves();
        await using var h = await OpsHarness.StartAsync(k => { k.Ops = Ops; k.Answer = saves.Answer; });
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        // keep-K on without the preview confirmed: refused; confirmed for another K: refused
        var r = await admin.PostAsync("/api/schedules", Backup(2, null));
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("retention_unconfirmed", await OpsHarness.Client.CodeAsync(r));
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync("/api/schedules", Backup(2, 3))).StatusCode);
        // the preview of a new schedule: nothing of its own yet
        var pv = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/schedules/retention?keep=2"));
        Assert.Equal(0, pv!["own"]!.GetValue<int>());
        Assert.Empty(pv["deletesNow"]!.AsArray());
        Assert.True(pv["canDelete"]!.GetValue<bool>());
        var created = await admin.PostAsync("/api/schedules", Backup(2, 2));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await OpsHarness.Client.JsonAsync(created))!["id"]!.GetValue<string>();
        for (var i = 1; i <= 4; i++)
        {
            h.Time.Set(OpsHarness.Start.AddHours(i).AddSeconds(5));
            var run = Assert.Single(await h.Ops.Scheduler.RunDueAsync(default));
            Assert.Equal("ok", run.Outcome);
        }
        // four backups made, the two oldest of them deleted, nothing else
        var mine = h.Kap.Requests("backup_create").Count();
        Assert.Equal(4, mine);
        Assert.Equal(2, saves.Deleted.Count);
        Assert.All(saves.Deleted, d => Assert.Contains("-scheduled-", d));
        Assert.DoesNotContain("20261120-010000-manual", saves.Deleted);
        Assert.DoesNotContain("20261121-010000-launcher-20261121T010000Z", saves.Deleted);
        Assert.DoesNotContain("20261122-010000-scheduled-20261122-0100", saves.Deleted);
        Assert.Equal(3 + 2, saves.All.Count);
        var last = (await OpsHarness.Client.JsonAsync(await admin.GetAsync($"/api/schedules/{id}/runs")))![0]!["message"]!.GetValue<string>();
        Assert.Contains("keeping the newest 2", last);
        Assert.Contains("deleted 1 older", last);
        // the preview now: two kept, one more goes after the next backup
        pv = await OpsHarness.Client.JsonAsync(await admin.GetAsync($"/api/schedules/retention?keep=2&schedule={id}"));
        Assert.Equal(2, pv!["keeps"]!.AsArray().Count);
        Assert.Single(pv["deletesAfterNext"]!.AsArray());
        // switched off and on again with another K: confirm that K first
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsync($"/api/schedules/{id}", Backup(1, null, enabled: false))).StatusCode);
        var on = await admin.PostAsync($"/api/schedules/{id}/enable", new { enabled = true });
        Assert.Equal(HttpStatusCode.Conflict, on.StatusCode);
        Assert.Equal("retention_unconfirmed", await OpsHarness.Client.CodeAsync(on));
    }

    [Fact]
    public async Task Keep_K_needs_the_right_to_delete_backups_and_a_Kiln_that_can()
    {
        var saves = new Saves();
        await using var h = await OpsHarness.StartAsync(k => { k.Ops = [.. Ops.Where(o => o != "backup_delete")]; k.Answer = saves.Answer; });
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsync("/api/schedules", Backup(1, 1))).StatusCode);
        h.Time.Set(OpsHarness.Start.AddHours(1).AddSeconds(5));
        var run = Assert.Single(await h.Ops.Scheduler.RunDueAsync(default));
        Assert.Equal("ok", run.Outcome);
        Assert.Contains("no backup_delete", run.Message);
        Assert.Empty(saves.Deleted);
        // a moderator may make backups but not delete them: no keep-K for them
        using var mod = await h.UserAsync("bob", BuiltinRoles.Moderator);
        Assert.Equal(HttpStatusCode.Forbidden, (await mod.PostAsync("/api/schedules", Backup(1, 1))).StatusCode);
    }

    [Fact]
    public async Task A_restart_asks_for_support_at_run_time_and_can_ask_for_the_update()
    {
        await using var h = await OpsHarness.StartAsync(k =>
        {
            k.Ops = Ops;
            // the handshake said "unknown"; now the launcher's heartbeat is there
            k.Answer = req => req["op"]!.GetValue<string>() == "admin_info"
                ? Res(req, new JsonObject { ["restart"] = new JsonObject { ["supported"] = "supported", ["via"] = "launcher", ["code"] = null } })
                : Res(req, new JsonObject());
        });
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        await admin.ReauthAsync();
        var body = new
        {
            name = "Nightly restart", kind = "restart", when = new { type = "daily", times = new[] { "06:00" } },
            @params = new { countdownSeconds = 600, update = true },
        };
        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsync("/api/schedules", body)).StatusCode);
        h.Time.Set(OpsHarness.Start.AddMinutes(50).AddSeconds(2));
        var run = Assert.Single(await h.Ops.Scheduler.RunDueAsync(default));
        Assert.Equal("ok", run.Outcome);
        var req = Assert.Single(h.Kap.Requests("server_restart"));
        Assert.True(req["args"]!["update"]!.GetValue<bool>());
        Assert.Equal(600, req["args"]!["seconds"]!.GetValue<long>());
    }

    [Fact]
    public async Task Supervision_shows_the_supervisor_and_sets_only_its_settings_with_a_recent_proof()
    {
        await using var h = await OpsHarness.StartAsync(k =>
        {
            k.Ops = Ops;
            k.Answer = req => req["op"]!.GetValue<string>() switch
            {
                "supervisor_get" => Res(req, new JsonObject
                {
                    ["config"] = new JsonObject { ["format"] = 1, ["crashRestart"] = new JsonObject { ["enabled"] = true, ["limit"] = 3, ["windowMinutes"] = 10, ["backoffSeconds"] = new JsonArray(10, 30, 60) }, ["updateOnRestart"] = false },
                    ["configError"] = null, ["fresh"] = true,
                    ["state"] = new JsonObject { ["via"] = "launcher", ["runId"] = "r1", ["phase"] = "running", ["steamcmd"] = "C:\\steamcmd\\steamcmd.exe" },
                    ["restart"] = new JsonObject { ["supported"] = "supported", ["via"] = "launcher", ["code"] = null },
                }),
                "supervisor_set" => Res(req, new JsonObject { ["config"] = req["args"]?.DeepClone() }),
                _ => Res(req, new JsonObject()),
            };
        });
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        var got = await OpsHarness.Client.JsonAsync(await admin.GetAsync("/api/supervision"));
        Assert.Equal("C:\\steamcmd\\steamcmd.exe", got!["state"]!["steamcmd"]!.GetValue<string>());
        Assert.Contains("Kiln Launcher", got["who"]!.GetValue<string>());
        // a program or a path is never a setting here
        await admin.ReauthAsync();
        var bad = await admin.PutAsync("/api/supervision", new { steamcmd = "C:\\evil.exe" });
        Assert.Equal((HttpStatusCode)422, bad.StatusCode);
        Assert.Empty(h.Kap.Requests("supervisor_set"));
        var ok = await admin.PutAsync("/api/supervision", new { crashRestart = new { enabled = false }, updateOnRestart = true });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var set = Assert.Single(h.Kap.Requests("supervisor_set"));
        Assert.False(set["args"]!["crashRestart"]!["enabled"]!.GetValue<bool>());
        Assert.True(set["args"]!["updateOnRestart"]!.GetValue<bool>());
        Assert.Equal("web:alice", set["args"]!["by"]!.GetValue<string>());
        await Eventually.True(() => h.Audit.Read(50).Any(e => e.GetProperty("op").GetString() == "supervision.set"), 3000, "the audit entry");
        // the proof is older than ten minutes: asked again
        h.Time.Advance(TimeSpan.FromMinutes(11));
        var stale = await admin.PutAsync("/api/supervision", new { updateOnRestart = false });
        Assert.Equal(HttpStatusCode.Forbidden, stale.StatusCode);
        Assert.Equal("reauth_required", await OpsHarness.Client.CodeAsync(stale));
        // a moderator sees nothing of it
        using var mod = await h.UserAsync("bob", BuiltinRoles.Moderator);
        Assert.Equal(HttpStatusCode.Forbidden, (await mod.GetAsync("/api/supervision")).StatusCode);
    }

    [Fact]
    public async Task An_older_Kiln_says_so()
    {
        await using var h = await OpsHarness.StartAsync();
        using var admin = await h.UserAsync("alice", BuiltinRoles.Admin);
        var r = await admin.GetAsync("/api/supervision");
        Assert.Equal((HttpStatusCode)501, r.StatusCode);
        Assert.Equal("kiln_too_old", await OpsHarness.Client.CodeAsync(r));
    }

    [Fact]
    public void Who_brings_it_back_in_words()
    {
        JsonObject G(string? via, bool fresh, string? stateVia) => new()
        {
            ["restart"] = new JsonObject { ["via"] = via }, ["fresh"] = fresh, ["state"] = stateVia is null ? null : new JsonObject { ["via"] = stateVia },
        };
        Assert.Contains("systemd", SupervisionRoutes.Who(G("kilnctl", false, "kilnctl")));
        Assert.Contains("kilnctl supervise", SupervisionRoutes.Who(G("supervise", true, "supervise")));
        Assert.Contains("is not running", SupervisionRoutes.Who(G(null, false, "launcher")));
        Assert.Contains("KILN_RESTART=host", SupervisionRoutes.Who(G("host", false, null)));
        Assert.Contains("nothing known", SupervisionRoutes.Who(G(null, false, null)));
    }
}
