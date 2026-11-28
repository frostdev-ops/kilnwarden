// SPDX-License-Identifier: MIT
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Http;
using Kilnwarden.Kap;
using Kilnwarden.Modules;
using Kilnwarden.Routing;

namespace Kilnwarden.Ops;

/// <summary>(0.1.5) What brings this server back (Genshi, Nexus 301): the Server page's supervision. The supervisor runs
/// outside the server (the Kiln Launcher while it is open, kilnctl's systemd unit, kilnctl supervise on a plain Windows
/// server); Kiln.Admin's supervisor_get/supervisor_set (Kiln 0.2.0-dev.31.31) read its state and change its settings:
/// crash restarts on or off with their limit and backoff, and a SteamCMD update before every restart. The SteamCMD the
/// supervisor runs is shown, never set here: a web user must never be able to make the host run another program.</summary>
internal static class SupervisionRoutes
{
    public const string ModuleId = "supervision";
    public const string View = "supervision.view", Manage = "supervision.manage";

    public static ModuleSpec Spec() => new()
    {
        Id = ModuleId, Title = "Server supervision", Icon = "life-buoy",
        Description = "What brings the server back after a restart or a crash, and the update before a restart",
        Permissions =
        [
            new PermissionSpec(View, "See what brings the server back, its crashes and restarts") { DefaultRole = BuiltinRole.Admin },
            new PermissionSpec(Manage, "Change crash restarts and the update before a restart") { DefaultRole = BuiltinRole.Admin, Sensitive = true },
        ],
        Pages = [new PageSpec("supervision", "Supervision", PageKind.Builtin, "supervision") { Icon = "life-buoy", Permission = View, Order = 86 }],
    };

    public static void Map(ModuleRegistration m, AuthService auth, KapClient kap)
    {
        m.MapGet("", RouteAccess.Requires(View), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (kap.Session?.Ops.Contains("supervisor_get") != true)
                return OpsHttp.Fail(501, "kiln_too_old", "this server's Kiln has no supervisor_get: Kiln 0.2.0-dev.31.31 or later shows and sets what brings the server back");
            var d = KapGate.CheckOp(p, "supervisor_get", null, auth.Registry, auth.Now, requireRecent: false);
            if (!d.Allowed) return OpsHttp.Refused(d);
            var r = await kap.CallAsync(p.Caller(), "supervisor_get", null, ctx.Aborted).ConfigureAwait(false);
            if (!r.Ok) return OpsHttp.KapFailed(r);
            var o = r.Data as JsonObject ?? new JsonObject();
            o["who"] = Who(o);
            return HttpResponse.Json(o);
        });
        m.MapPut("", RouteAccess.Requires(Manage), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            var body = OpsHttp.Body(ctx);
            // only the settings; a path or a program is refused here as well as by Kiln.Admin
            var args = new JsonObject();
            foreach (var (k, v) in body)
            {
                if (k is not ("crashRestart" or "updateOnRestart"))
                    return OpsHttp.Fail(422, "invalid", $"{k}: not a supervision setting (the SteamCMD location is set where the supervisor runs: the launcher's Settings, kilnctl's instance file or kilnctl supervise --steamcmd)");
                args[k] = v?.DeepClone();
            }
            if (!auth.RecentlyAuthenticated(p))
            {
                OpsHttp.Audit(auth.Audit, "supervision.set", p, ctx.ClientAddress, false, "reauth_required", null);
                return OpsHttp.Reauth();
            }
            var d = KapGate.CheckOp(p, "supervisor_set", args, auth.Registry, auth.Now, requireRecent: true);
            if (!d.Allowed) return OpsHttp.Refused(d);
            var r = await kap.CallAsync(p.Caller(), "supervisor_set", args, ctx.Aborted).ConfigureAwait(false);
            OpsHttp.Audit(auth.Audit, "supervision.set", p, ctx.ClientAddress, r.Ok, r.Ok ? null : r.Code, args);
            return r.Ok ? HttpResponse.Json(r.Data ?? new JsonObject()) : OpsHttp.KapFailed(r);
        });
    }

    /// <summary>Who brings the server back, in words, from supervisor_get's state and restart support.</summary>
    public static string Who(JsonObject got)
    {
        var via = got["restart"] is JsonObject r ? KapFrames.Str(r, "via") : null;
        var fresh = got["fresh"] is JsonValue f && f.TryGetValue<bool>(out var b) && b;
        var stateVia = got["state"] is JsonObject st ? KapFrames.Str(st, "via") : null;
        return via switch
        {
            "kilnctl" => "kilnctl's systemd unit (kiln@): it restarts the server after a crash and after a requested restart",
            "launcher" => "the Kiln Launcher on the server's PC, while it is open",
            "supervise" => "kilnctl supervise on the server's PC, while it runs",
            "host" => "the host (KILN_RESTART=host: it starts the server again after any exit)",
            _ when stateVia is "launcher" or "supervise" && !fresh => $"nothing right now: the {(stateVia == "launcher" ? "Kiln Launcher" : "kilnctl supervise")} that started it is not running (no heartbeat)",
            _ => "nothing known: a restart only stops the server, and a crash leaves it down",
        };
    }
}
