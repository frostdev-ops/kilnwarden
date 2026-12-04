// SPDX-License-Identifier: MIT
using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Http;
using Kilnwarden.Kap;
using Kilnwarden.Modules;
using Kilnwarden.Routing;

namespace Kilnwarden.Ops;

/// <summary>What an altar call answers: the JSON body and its status, or a refusal (a code and plain words). The web routes
/// turn it into an HTTP answer, the in-game map entry into a toast.</summary>
internal sealed record AltarOutcome(int Status, string? Code, string? Message, JsonObject? Data)
{
    public bool Ok => Code is null;

    public static AltarOutcome Done(JsonObject data, int status = 200) => new(status, null, null, data);

    public static AltarOutcome Fail(int status, string code, string message) => new(status, code, message, null);

    /// <summary>A Kiln.Admin failure: 503 when it is not connected, else 502 with kap_&lt;code&gt; (as OpsHttp.KapFailed).</summary>
    public static AltarOutcome Kap(KapResult r) => r.Code is "shutting_down"
        ? Fail(503, "kap_unavailable", "Kiln.Admin is not connected")
        : Fail(502, "kap_" + (KapOps.IsOpName(r.Code) ? r.Code : "failed"), r.Error ?? $"{r.Op} failed");

    public HttpResponse Http() => Ok ? HttpResponse.Json(Data, Status) : OpsHttp.Fail(Status, Code!, Message!);
}

/// <summary>(0.2.6, AlphaNovaLight; 0.2.7 on Kiln's own altar ops) "Place a Flame Altar here" from the panel's map, and
/// (0.2.7) from the game's own map for an admin in the game (<see cref="AltarMapOffer"/>): a Flame Altar at a spot, its new
/// base owned by a player, a team, the owners of another base, or nobody. The admin need not be anywhere near it.
/// <para>Kiln 0.2.0-dev.32.17's Kiln.Admin does the work: <c>world_ground</c> (the ground at the spot, also where nobody is:
/// the same search as a map action's FindGroundAsync, loading the column when it must), <c>bases_place_altar</c> (the game's
/// own placement checks, then the altar placed and its base founded with its owner in the one server step the base first
/// shows; <c>dryRun</c> runs the checks alone) and <c>bases_remove_altar</c> (the altar and its owner record together).
/// <c>altars_list</c> and <c>bases_list</c> name the bases nearby. 0.2.6's own ground probe (build_status + build_read),
/// limit and overlap geometry, build_prop_place + bases_set and the owner clean-up before Undo are gone.</para>
/// <para>What the panel adds: who may (<see cref="KapPolicy.PlaceAltar"/>, an admin's, asked again on the web; the World
/// editing and Bases modules on), the owner checked before anything is placed (a team that exists, another base's owners
/// copied, a SteamID64), one placement or Undo at a time, a spot whose new base would reach another base only when the
/// admin says to join them (the game makes overlapping bases one), a durable notice when an answer is lost (the journal),
/// Undo only for an identified altar this panel placed in the last <see cref="UndoWindow"/>, and the audit log
/// (<c>bases.place_altar</c>, <c>bases.remove_altar</c>).</para></summary>
internal sealed class AltarService(AuthService auth, KapClient kap, TimeProvider time, AltarJournal journal)
{
    /// <summary>The game's base structures, where Kiln's answer does not say (<c>hard</c>: 16 on every build so far).</summary>
    public const int GameMaxBases = 16;

    /// <summary>How long after placing an altar the panel still offers to take it back.</summary>
    public static readonly TimeSpan UndoWindow = TimeSpan.FromMinutes(15);

    /// <summary>The ops this needs (Kiln 0.2.0-dev.32.17 has them all).</summary>
    public static readonly string[] Needs = ["altars_list", "bases_list", "bases_place_altar", "bases_remove_altar", "world_ground"];

    /// <summary>The wait the panel gives each step of Kiln's (the ground search, the tiles under the altar, its base showing):
    /// three of them stay inside Kiln.Admin's 30-second budget for one op. Not a limit on the world.</summary>
    internal const int StepMs = 8000;

    /// <summary>A level-1 base's build area each way, where Kiln's answer does not say (<c>half</c>; 20 m on the builds read).</summary>
    internal const double NewBaseHalf = 20;

    private readonly SemaphoreSlim _one = new(1, 1);
    // the altars this panel placed (entity -> when, the altar's id), for Undo
    private readonly ConcurrentDictionary<long, (DateTimeOffset At, string Id)> _placedHere = new();

    internal sealed record Owner(string Kind, string? Player, string? Team, string? Base);

    internal sealed record PlaceRequest(double X, double Z, double? Y, double Yaw, Owner? Owner, bool PastLimit, bool Join);

    /// <summary>The waits of one placement: the ground search and each of Kiln's steps (the in-game entry's are shorter: the
    /// player's game waits 10 seconds for its answer).</summary>
    internal sealed record Waits(int GroundMs, int StepMs, TimeSpan Queue)
    {
        public static Waits Web { get; } = new(AltarService.StepMs, AltarService.StepMs, TimeSpan.FromSeconds(20));
    }

    // ------------------------------------------------------------------------------------------------ checks

    /// <summary>Why altars cannot be placed here now (the World editing or Bases module off, no Kiln.Admin, a Kiln without the
    /// ops), or null.</summary>
    public AltarOutcome? Refusal()
    {
        if (!auth.Registry.IsEnabled("build")) return AltarOutcome.Fail(403, "forbidden", "the World editing module is switched off (Panel settings, Modules): placing an altar edits the world");
        if (!auth.Registry.IsEnabled("bases")) return AltarOutcome.Fail(403, "forbidden", "the Bases module is switched off (Panel settings, Modules)");
        if (kap.Session is not { } s) return AltarOutcome.Fail(503, "kap_unavailable", "the game server is not connected");
        var missing = Needs.Where(op => !s.Ops.Contains(op)).ToList();
        return missing.Count == 0 ? null
            : AltarOutcome.Fail(501, "kiln_too_old", $"this server's Kiln has no {string.Join(", ", missing)}: Kiln 0.2.0-dev.32.17 or later places Flame Altars from the map");
    }

    internal static PlaceRequest? Parse(JsonObject o, out string? problem)
    {
        problem = null;
        if (!Num(o["x"], out var x) || !Num(o["z"], out var z) || !InWorld(x) || !InWorld(z))
        {
            problem = "x and z: the spot's map coordinates, in metres";
            return null;
        }
        double? y = null;
        if (o["y"] is not null)
        {
            if (!Num(o["y"], out var yy) || yy < -500 || yy > 5000)
            {
                problem = "y: a height in metres (or leave it out: the panel finds the ground)";
                return null;
            }
            y = yy;
        }
        var yaw = 0.0;
        if (o["yaw"] is not null && (!Num(o["yaw"], out yaw) || yaw < -360 || yaw > 360))
        {
            problem = "yaw: which way the altar faces, in degrees";
            return null;
        }
        Owner? owner = null;
        if (o["owner"] is JsonObject w)
        {
            var player = OpsHttp.Str(w, "player");
            var team = OpsHttp.Str(w, "team");
            var baseKey = OpsHttp.Str(w, "base");
            var named = (player is null ? 0 : 1) + (team is null ? 0 : 1) + (baseKey is null ? 0 : 1);
            if (named != 1)
            {
                problem = "owner: one of {player: SteamID64}, {team: id} or {base: another base's key}";
                return null;
            }
            if (player is not null && !IsSteamId(player))
            {
                problem = "owner.player: a SteamID64";
                return null;
            }
            if (team is not null && !OpsHttp.IsOneLine(team, 64) || baseKey is not null && !Guid.TryParse(baseKey, out _))
            {
                problem = "owner: a team's id, or another base's key";
                return null;
            }
            owner = new Owner(player is not null ? "player" : team is not null ? "team" : "base", player, team, baseKey);
        }
        else if (o["owner"] is not null)
        {
            problem = "owner: an object, or null for nobody";
            return null;
        }
        foreach (var flag in new[] { "pastLimit", "join" })
            if (o.ContainsKey(flag) && OpsHttp.Bool(o, flag) is null)
            {
                problem = $"{flag}: true or false";
                return null;
            }
        return new PlaceRequest(Math.Round(x, 2), Math.Round(z, 2), y is { } h ? Math.Round(h, 2) : null, Math.Round(yaw, 1), owner,
            OpsHttp.Bool(o, "pastLimit") == true, OpsHttp.Bool(o, "join") == true);
    }

    /// <summary>A SteamID64 as Kiln takes it: 15 to 20 digits, an unsigned 64-bit number above the individual-account base.</summary>
    internal static bool IsSteamId(string s) => s.Length is >= 15 and <= 20 && s.All(char.IsAsciiDigit) &&
        ulong.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 76561197960265728UL;

    // ------------------------------------------------------------------------------------------------ the spot

    /// <summary>What the spot is like before the admin places anything: the ground (world_ground, or the admin's height), the
    /// game's checks (a dry run of bases_place_altar, past the world's limit so the other checks still answer), the altars
    /// and their limit, the bases the new one would join and those close by, and the durable notice.</summary>
    public async Task<AltarOutcome> SpotAsync(WebPrincipal p, double x, double z, double? givenY, CancellationToken ct)
    {
        if (Refusal() is { } no) return no;
        var near = await NeighboursAsync(p, ct).ConfigureAwait(false);
        if (near.Failed is { } f) return AltarOutcome.Kap(f);
        double? ground = null;
        string? groundWhy = null;
        if (givenY is null)
        {
            (ground, groundWhy) = await GroundAsync(p, x, z, StepMs, ct).ConfigureAwait(false);
            if (ground is null && groundWhy is null) groundWhy = "the ground search did not answer";
        }
        var y = givenY ?? ground;
        var o = new JsonObject
        {
            ["x"] = x, ["z"] = z, ["ground"] = ground, ["groundReason"] = groundWhy, ["y"] = y,
            ["count"] = near.Count, ["limit"] = near.Limit, ["flameLevel"] = near.FlameLevel, ["gameMax"] = GameMaxBases,
            ["world"] = null, ["refusal"] = null, ["reason"] = null, ["newBaseHalf"] = NewBaseHalf,
            ["touches"] = new JsonArray(), ["near"] = new JsonArray(), ["unchecked"] = null, ["uncheckedNote"] = null, ["pending"] = journal.Warning,
        };
        var problems = new JsonArray();
        if (y is { } yy)
        {
            var dry = await kap.CallAsync(p.Caller(), "bases_place_altar", PlaceArgs(x, yy, z, 0, null, true, true, StepMs), ct).ConfigureAwait(false);
            if (!dry.Ok) return dry.Code == "op_failed" ? AltarOutcome.Fail(409, "not_checked", $"the game could not check this spot: {dry.Error}") : AltarOutcome.Kap(dry);
            var d = dry.Data as JsonObject ?? [];
            CopyCounts(d, o);
            if (Str(d, "refusal") is { } refusal)
            {
                o["refusal"] = refusal;
                o["reason"] = RefusalWords(refusal, d);
                problems.Add(refusal);
            }
            var touches = Touches(d, near);
            o["touches"] = new JsonArray([.. touches.Select(t => (JsonNode)t.Json())]);
            if (touches.Count > 0) problems.Add(touches.Count == 1 ? "joins" : "joins_many");
            if (Half(d) is { } half) o["newBaseHalf"] = half;
            o["unchecked"] = d["unchecked"]?.DeepClone();
            o["uncheckedNote"] = UncheckedWords(d);
            o["near"] = new JsonArray([.. near.Close(x, z, Dbl(o["newBaseHalf"]) ?? NewBaseHalf, touches).Select(n => (JsonNode)new JsonObject { ["name"] = n.Name, ["metres"] = n.Metres })]);
        }
        else problems.Add("no_ground");
        if (Int(o["count"]) is { } c && Int(o["limit"]) is { } l && c >= l && !problems.Any(q => q?.GetValue<string>() == "game_limit")) problems.Add("altar_limit");
        o["problems"] = problems;
        return AltarOutcome.Done(o);
    }

    // ------------------------------------------------------------------------------------------------ placing

    /// <summary>Places an altar for <paramref name="p"/> (asked again first on the web; Kiln's own checks in the game). One at a
    /// time. <paramref name="via"/>: "web", or "game" with the player's in-game name.</summary>
    public async Task<AltarOutcome> PlaceAsync(WebPrincipal p, IPAddress? ip, PlaceRequest req, Waits waits, string via, CancellationToken ct)
    {
        if (Refusal() is { } no) return no;
        if (!await _one.WaitAsync(waits.Queue, ct).ConfigureAwait(false))
            return AltarOutcome.Fail(409, "busy", "another altar is being placed: try again in a moment");
        try
        {
            if (journal.Warning is { } warning) return AltarOutcome.Fail(409, "placement_pending", warning);
            return await PlaceOneAsync(p, ip, req, waits, via, ct).ConfigureAwait(false);
        }
        finally
        {
            _one.Release();
        }
    }

    private async Task<AltarOutcome> PlaceOneAsync(WebPrincipal p, IPAddress? ip, PlaceRequest req, Waits waits, string via, CancellationToken ct)
    {
        var args = new JsonObject
        {
            ["x"] = req.X, ["z"] = req.Z, ["owner"] = OwnerJson(req.Owner), ["pastLimit"] = req.PastLimit, ["join"] = req.Join, ["via"] = via,
        };
        AltarOutcome Refused(int status, string code, string message)
        {
            OpsHttp.Audit(auth.Audit, "bases.place_altar", p, ip, false, code, args);
            return AltarOutcome.Fail(status, code, message);
        }
        var near = await NeighboursAsync(p, ct).ConfigureAwait(false);
        if (near.Failed is { } f) return Refused(502, "kap_" + f.Code, f.Error ?? "the bases could not be checked");
        // the owner is checked before anything is placed
        JsonObject? owner = null;
        if (req.Owner is { } o)
        {
            owner = await OwnerArgsAsync(p, o, near, ct).ConfigureAwait(false);
            if (owner is null)
                return Refused(422, "invalid", o.Kind switch
                {
                    "base" => "owner.base: no such base now, or it has no owner to copy",
                    "team" => "owner: no such team",
                    _ => "owner: not a player Kiln takes",
                });
        }
        var y = req.Y;
        var from = "given";
        if (y is null)
        {
            (y, var why) = await GroundAsync(p, req.X, req.Z, waits.GroundMs, ct).ConfigureAwait(false);
            from = "ground";
            if (y is null) return Refused(422, "no_ground", $"the ground was not found at this spot ({why ?? "no answer"}): give a height under Advanced");
        }
        args["y"] = y;
        args["yaw"] = req.Yaw;
        args["heightFrom"] = from;
        // the game's own checks first, without placing: a refusal, and the bases the new one would join
        var dry = await kap.CallAsync(p.Caller(), "bases_place_altar", PlaceArgs(req.X, y.Value, req.Z, req.Yaw, owner, req.PastLimit, true, waits.StepMs), ct)
            .ConfigureAwait(false);
        if (!dry.Ok)
            return dry.Code == "op_failed" ? Refused(409, "not_placed", $"the game did not take it: {dry.Error}") : Refused(AltarOutcome.Kap(dry).Status, "kap_" + dry.Code, dry.Error ?? "the spot could not be checked");
        var check = dry.Data as JsonObject ?? [];
        if (Str(check, "refusal") is { } refusal)
            return Refused(409, refusal == "limit" ? "altar_limit" : refusal, RefusalWords(refusal, check));
        var touches = Touches(check, near);
        if (touches.Count > 1)
            return Refused(409, "joins_many", $"its build area would reach {Join(touches.Select(t => t.Name))}: the game would make them all one base. Pick a spot that reaches one base at most");
        string? joined = null;
        if (touches.Count == 1)
        {
            var t = touches[0];
            if (!req.Join)
                return Refused(409, "joins_base", $"its build area would reach {t.Name}: the game makes them one base. Say to join them to place it here");
            if (t.Owned && owner is not null)
                return Refused(422, "invalid", $"an altar that joins {t.Name} keeps that base's owners: leave the owner out");
            joined = t.Name;
            args["joins"] = t.Base;
        }
        var before = near.Entities;
        // Persist intent BEFORE sending the write. A crash or a lost reply must not silently leave a base behind, nor tempt
        // an admin to repeat an uncertain placement. The notice survives a game/panel restart.
        args["actor"] = p.Name;
        args["at"] = time.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);
        ct.ThrowIfCancellationRequested();
        journal.Save(args);
        OpsHttp.Audit(auth.Audit, "bases.place_altar.started", p, ip, true, null, (JsonObject)args.DeepClone());
        // once the write is sent, finish even if the browser leaves (the op has its own timeout)
        var r = await kap.CallAsync(p.Caller(), "bases_place_altar", PlaceArgs(req.X, y.Value, req.Z, req.Yaw, owner, req.PastLimit, false, waits.StepMs),
            CancellationToken.None).ConfigureAwait(false);
        if (!r.Ok)
        {
            if (r.Code is "refused" or "unknown_op" or "busy")
            {
                journal.Clear();
                OpsHttp.Audit(auth.Audit, "bases.place_altar", p, ip, false, r.Code, args);
                return AltarOutcome.Kap(r);
            }
            if (r.Code == "op_failed")
            {
                // The op can throw after placing, before its base appears in altars_list. A missing row is not
                // evidence that nothing changed. Keep the notice, with an entity when the list already identifies one.
                var came = await NewAltarAtAsync(p, req.X, req.Z, before).ConfigureAwait(false);
                if (came is > 0) args["entity"] = came;
            }
            journal.Save(args);
            journal.Report();
            OpsHttp.Audit(auth.Audit, "bases.place_altar", p, ip, false, "placement_unknown", args);
            return AltarOutcome.Fail(r.Code == "op_failed" ? 409 : 504, "placement_unknown",
                "the game did not confirm the placement (" + (r.Error ?? r.Code) + "): the altar may be there. Check Bases before placing again. A notice is kept through restarts; new placements wait until you dismiss it.");
        }
        var placed = r.Data as JsonObject ?? [];
        if (OpsHttp.Bool(placed, "ok") != true)
        {
            // refused at the real step (the world changed since the check): nothing was placed
            journal.Clear();
            var code = Str(placed, "refusal") ?? "not_placed";
            return Refused(409, code == "limit" ? "altar_limit" : code, RefusalWords(code, placed));
        }
        var entity = Long(placed["entity"]);
        var id = Str(placed, "altar");
        var baseId = Str(placed, "base");
        // no base answer (its base did not show within the wait, or the altar joined a base): the altar's id from the list,
        // for Undo; the entity was made a moment ago
        if (id is null && entity is { } made)
        {
            var now = await kap.CallAsync(p.Caller(), "altars_list", null, CancellationToken.None).ConfigureAwait(false);
            if (now.Ok && Altars(now.Data).FirstOrDefault(a => Long(a["entity"]) == made) is { } row)
            {
                id = Str(row, "id");
                baseId ??= Str(row, "base");
            }
        }
        args["entity"] = entity;
        args["altar"] = id;
        args["base"] = baseId;
        // the owner is in the base's record from the step the base showed; no base within the wait: no owner recorded
        var ownerSet = owner is null || id is not null && placed["owner"] is JsonObject;
        args["ownerSet"] = ownerSet;
        if (entity is { } e && id is not null)
        {
            _placedHere[e] = (time.GetUtcNow(), id);
            foreach (var k in _placedHere.Where(kv => time.GetUtcNow() - kv.Value.At > UndoWindow).Select(kv => kv.Key).ToList()) _placedHere.TryRemove(k, out _);
        }
        if (ownerSet) journal.Clear();
        else
        {
            journal.Save(args);
            journal.Report();
        }
        OpsHttp.Audit(auth.Audit, "bases.place_altar", p, ip, ownerSet, ownerSet ? null : "owner_pending", args);
        var pos = placed["pos"] as JsonObject;
        var res = new JsonObject
        {
            ["entity"] = entity, ["id"] = id, ["base"] = baseId,
            ["pos"] = new JsonObject { ["x"] = Dbl(pos?["x"]) ?? req.X, ["y"] = Dbl(pos?["y"]) ?? y, ["z"] = Dbl(pos?["z"]) ?? req.Z },
            ["heightFrom"] = from, ["owner"] = OwnerJson(req.Owner), ["ownerSet"] = ownerSet, ["joined"] = joined,
            ["count"] = Int(placed["count"]), ["limit"] = Int(placed["limit"]), ["uncheckedNote"] = UncheckedWords(placed),
            ["undoMinutes"] = ownerSet && id is not null && entity is not null ? (int)UndoWindow.TotalMinutes : 0,
        };
        if (!ownerSet)
            res["ownerError"] = "the game had not listed the new base yet, so its owner was not recorded: check and set its owner on the Bases page. " +
                "A notice is kept through restarts; new placements are blocked until you acknowledge it.";
        return AltarOutcome.Done(res, 201);
    }

    /// <summary>Takes back an altar this panel placed in the last <see cref="UndoWindow"/>: checked by its id as well as its
    /// entity (an entity number can be reused), removed with its owner record in one op.</summary>
    public async Task<AltarOutcome> UndoAsync(WebPrincipal p, IPAddress? ip, string? entityText, CancellationToken ct)
    {
        if (Refusal() is { } no) return no;
        await _one.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!long.TryParse(entityText, NumberStyles.None, CultureInfo.InvariantCulture, out var entity) ||
                !_placedHere.TryGetValue(entity, out var placed) || time.GetUtcNow() - placed.At > UndoWindow)
                return AltarOutcome.Fail(404, "not_found", $"only an identified altar placed from this panel in the last {UndoWindow.TotalMinutes:0} minutes can be taken back here");
            var id = placed.Id;
            var args = new JsonObject { ["entity"] = entity, ["altar"] = id };
            AltarOutcome Failed(int status, string code, string message)
            {
                OpsHttp.Audit(auth.Audit, "bases.remove_altar", p, ip, false, code, args);
                return AltarOutcome.Fail(status, code, message);
            }
            var list = await kap.CallAsync(p.Caller(), "altars_list", null, ct).ConfigureAwait(false);
            if (!list.Ok) return Failed(502, "kap_" + list.Code, list.Error ?? "the altar could not be checked");
            var row = Altars(list.Data).FirstOrDefault(a => Long(a["entity"]) == entity && string.Equals(Str(a, "id"), id, StringComparison.OrdinalIgnoreCase));
            if (row is null)
            {
                _placedHere.TryRemove(entity, out _);
                return Failed(409, "altar_changed", "the original altar is gone or its entity has changed; nothing was removed");
            }
            if (journal.Warning is { } warning) return Failed(409, "placement_pending", warning);
            args["x"] = row["pos"]?["x"]?.DeepClone();
            args["z"] = row["pos"]?["z"]?.DeepClone();
            args["action"] = "undo";
            args["actor"] = p.Name;
            journal.Save(args);
            OpsHttp.Audit(auth.Audit, "bases.remove_altar.started", p, ip, true, null, (JsonObject)args.DeepClone());
            // by its id: Kiln finds the entity from the base, removes the altar and its record and founder together
            var r = await kap.CallAsync(p.Caller(), "bases_remove_altar", new JsonObject { ["altar"] = id }, CancellationToken.None).ConfigureAwait(false);
            if (!r.Ok)
            {
                if (r.Code is "refused" or "unknown_op" or "busy")
                {
                    // These refuse the request before the op runs. op_failed can instead follow a successful
                    // world removal (for example, writing the owner record threw), so it keeps the notice below.
                    journal.Clear();
                    return Failed(AltarOutcome.Kap(r).Status, "kap_" + r.Code, r.Error ?? "not removed");
                }
                journal.Report();
                return Failed(502, "undo_pending", $"the game did not confirm the removal ({r.Error ?? r.Code}). Check the altar on Bases before trying again.");
            }
            var d = r.Data as JsonObject ?? [];
            var removed = OpsHttp.Bool(d, "removed") == true;
            args["removed"] = removed;
            args["record"] = OpsHttp.Bool(d, "record");
            args["movedTo"] = Str(d, "movedTo");
            journal.Clear();
            _placedHere.TryRemove(entity, out _);
            OpsHttp.Audit(auth.Audit, "bases.remove_altar", p, ip, true, null, args);
            return AltarOutcome.Done(new JsonObject { ["removed"] = removed, ["alreadyGone"] = !removed, ["movedTo"] = Str(d, "movedTo") });
        }
        finally { _one.Release(); }
    }

    /// <summary>Dismisses the durable notice (the admin checked Bases first). Never changes the world.</summary>
    public async Task<AltarOutcome> AcknowledgeAsync(WebPrincipal p, IPAddress? ip, CancellationToken ct)
    {
        await _one.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var warning = journal.Warning;
            journal.Clear();
            OpsHttp.Audit(auth.Audit, "bases.altar_pending_ack", p, ip, true, null, new JsonObject { ["notice"] = warning });
            return AltarOutcome.Done(new JsonObject { ["acknowledged"] = true });
        }
        finally { _one.Release(); }
    }

    public string? Pending => journal.Warning;

    // ------------------------------------------------------------------------------------------------ Kiln's ops

    internal static JsonObject PlaceArgs(double x, double y, double z, double yaw, JsonObject? owner, bool pastLimit, bool dryRun, int stepMs)
    {
        var a = new JsonObject
        {
            ["x"] = x, ["y"] = y, ["z"] = z, ["yaw"] = yaw, ["pastLimit"] = pastLimit, ["dryRun"] = dryRun, ["timeoutMs"] = stepMs,
        };
        if (owner is not null) a["owner"] = owner.DeepClone();
        return a;
    }

    /// <summary>The ground's height at (x, z) by Kiln.Admin's world_ground (loads the column when nobody is near), or null with
    /// why in plain words. On a column nobody had near, Kiln 0.2.0-dev.32.17's first answer can be <c>retry-cap</c> after
    /// about two seconds while the load it started goes on (lab kw026-altar: the next call, 1.6 s later, had the ground), so
    /// that answer is asked once more while <paramref name="timeoutMs"/> leaves time.</summary>
    internal async Task<(double? Y, string? Why)> GroundAsync(WebPrincipal p, double x, double z, int timeoutMs, CancellationToken ct)
    {
        var start = time.GetTimestamp();
        for (var attempt = 1; ; attempt++)
        {
            var left = timeoutMs - (int)time.GetElapsedTime(start).TotalMilliseconds;
            var r = await kap.CallAsync(p.Caller(), "world_ground", new JsonObject { ["x"] = x, ["z"] = z, ["load"] = true, ["timeoutMs"] = Math.Max(left, 1) }, ct)
                .ConfigureAwait(false);
            if (!r.Ok) return (null, r.Error ?? r.Code);
            var d = r.Data as JsonObject ?? [];
            if (Dbl(d["y"]) is { } y) return (Math.Round(y, 2), null);
            var reason = Str(d, "reason");
            if (attempt == 1 && reason == "retry-cap" && timeoutMs - time.GetElapsedTime(start).TotalMilliseconds >= GroundRetryMs) continue;
            return (null, GroundWords(reason, OpsHttp.Bool(d, "loaded") == true));
        }
    }

    /// <summary>The least time left for world_ground's second ask (<see cref="GroundAsync"/>).</summary>
    internal const int GroundRetryMs = 500;

    internal static string GroundWords(string? reason, bool loaded) => reason switch
    {
        "no-crossing" or null when loaded => "no ground in this column",
        "load-failed" or "deadline" or "retry-cap" or "not-loaded" => "the world there did not load in time",
        _ => $"the ground search found nothing ({reason ?? "no reason given"})",
    };

    /// <summary>A refusal of bases_place_altar in plain words, with the numbers its answer has.</summary>
    internal static string RefusalWords(string code, JsonObject d) => code switch
    {
        "limit" => $"the world has {Int(d["count"])} Flame Altars and its Flame level allows {Int(d["limit"])}: say to go past it to place one more",
        "game_limit" => $"the world has {Int(d["world"])} Flame Altars: the game keeps at most {Int(d["hard"]) ?? GameMaxBases} bases",
        "no_build" => "the game does not allow building here (a no-build zone" + ((d["zones"] as JsonArray)?.Any(z => z?.GetValue<string>() == "no_build_strict") == true ? ", such as around villagers)" : ")"),
        "outside" => "this spot is at the edge of the world, outside the area players may build in",
        "water" => "there is water at this spot",
        "no_ground" => "no ground was found at this spot, or the world there did not load in time: give a height under Advanced, or try again",
        "unloaded" => "the world around this spot did not load in time: try again",
        _ => Str(d, "reason") ?? $"the game refuses this spot ({code})",
    };

    /// <summary>What the game checks when a player places an altar and Kiln does not check here (the answer's <c>unchecked</c>),
    /// in plain words, or null.</summary>
    internal static string? UncheckedWords(JsonObject d)
    {
        var list = (d["unchecked"] as JsonArray ?? []).Select(n => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null).OfType<string>()
            .Select(u => u switch
            {
                "slope" => "how steep the ground is",
                "shroud" => "whether the spot is in the Shroud",
                "player" => "a player's own limits (reach, materials, enemies nearby, something already standing there)",
                _ => u,
            }).ToList();
        return list.Count == 0 ? null : $"Not checked here, as the game would for a player: {Join(list)}.";
    }

    private static void CopyCounts(JsonObject from, JsonObject to)
    {
        if (Int(from["count"]) is { } c) to["count"] = c;
        if (Int(from["limit"]) is { } l) to["limit"] = l;
        if (Int(from["hard"]) is { } h) to["gameMax"] = h;
        to["world"] = Int(from["world"]);
    }

    private static double? Half(JsonObject d) => d["half"] is JsonObject h && Dbl(h["x"]) is { } hx && Dbl(h["z"]) is { } hz ? Math.Max(hx, hz) : null;

    /// <summary>A base the new altar's build area would reach (Kiln's <c>touches</c>), with the name players know it by.</summary>
    internal sealed record Touch(string Base, string Name, bool Owned)
    {
        public JsonObject Json() => new() { ["base"] = Base, ["name"] = Name, ["owned"] = Owned };
    }

    private static List<Touch> Touches(JsonObject d, Neighbours near)
    {
        var list = new List<Touch>();
        foreach (var t in (d["touches"] as JsonArray ?? []).OfType<JsonObject>())
        {
            var b = Str(t, "base") ?? "";
            var ids = (t["altars"] as JsonArray ?? []).Select(a => a?.GetValue<string>()).OfType<string>().ToList();
            list.Add(new Touch(b, near.NameOf(b, ids), OpsHttp.Bool(t, "owned") == true));
        }
        return list;
    }

    /// <summary>The world's altars and bases as the panel names them (altars_list + bases_list).</summary>
    internal sealed record Neighbours(int Count, int? Limit, int? FlameLevel, IReadOnlyList<JsonObject> Altars, IReadOnlyList<JsonObject> Bases, KapResult? Failed)
    {
        public IReadOnlySet<long> Entities => Altars.Select(a => Long(a["entity"])).OfType<long>().ToHashSet();

        /// <summary>A base's name: its own, else where its first altar stands ("the base at X … · Z …").</summary>
        public string NameOf(string baseId, IReadOnlyCollection<string> altarIds)
        {
            bool Has(JsonObject b) => string.Equals(Str(b, "key") ?? Str(b, "id"), baseId, StringComparison.OrdinalIgnoreCase) ||
                (b["altars"] as JsonArray ?? []).OfType<JsonObject>().Any(l => altarIds.Contains(Str(l, "id") ?? "", StringComparer.OrdinalIgnoreCase));
            var row = Bases.FirstOrDefault(Has);
            if (row is not null && Str(row, "name") is { Length: > 0 } name) return name;
            var altar = Altars.FirstOrDefault(a => altarIds.Contains(Str(a, "id") ?? "", StringComparer.OrdinalIgnoreCase) || string.Equals(Str(a, "base"), baseId, StringComparison.OrdinalIgnoreCase));
            return altar is not null && Str(altar, "name") is { Length: > 0 } altarName ? altarName
                : altar?["pos"] is JsonObject pos ? $"the base at X {Math.Round(Dbl(pos["x"]) ?? 0)} · Z {Math.Round(Dbl(pos["z"]) ?? 0)}" : "another base";
        }

        /// <summary>The bases whose build area is within 60 m of the spot without the new one reaching it: close, though apart.</summary>
        public IEnumerable<(string Name, double Metres)> Close(double x, double z, double newHalf, IReadOnlyList<Touch> touches)
        {
            var seen = new HashSet<string>(touches.Select(t => t.Base), StringComparer.OrdinalIgnoreCase);
            var list = new List<(string, double)>();
            foreach (var a in Altars)
            {
                if (a["center"] is not JsonObject c || a["half"] is not JsonObject h) continue;
                var baseId = Str(a, "base") ?? Str(a, "id") ?? "";
                if (seen.Contains(baseId)) continue;
                var dx = Math.Max(0, Math.Abs(x - (Dbl(c["x"]) ?? 0)) - (Dbl(h["x"]) ?? 0));
                var dz = Math.Max(0, Math.Abs(z - (Dbl(c["z"]) ?? 0)) - (Dbl(h["z"]) ?? 0));
                var d = Math.Sqrt(dx * dx + dz * dz);
                if (d <= newHalf || d >= 60) continue;
                seen.Add(baseId);
                list.Add((NameOf(baseId, Str(a, "id") is { } id ? [id] : []), Math.Round(d)));
            }
            return list.OrderBy(n => n.Item2);
        }
    }

    internal async Task<Neighbours> NeighboursAsync(WebPrincipal p, CancellationToken ct)
    {
        var list = await kap.CallAsync(p.Caller(), "altars_list", null, ct).ConfigureAwait(false);
        if (!list.Ok) return new Neighbours(0, null, null, [], [], list);
        var bases = await kap.CallAsync(p.Caller(), "bases_list", null, ct).ConfigureAwait(false);
        if (!bases.Ok) return new Neighbours(0, null, null, [], [], bases);
        var altars = Altars(list.Data).ToList();
        var o = list.Data as JsonObject;
        return new Neighbours(altars.Count(a => OpsHttp.Bool(a, "abandoned") != true), o is null ? null : Int(o["limit"]), o is null ? null : Int(o["flameLevel"]),
            altars, bases.Data is JsonArray ba ? ba.OfType<JsonObject>().ToList() : [], null);
    }

    /// <summary>An altar that was not there before, standing within a metre of the spot: what an op that threw after placing
    /// left behind (its entity), or null.</summary>
    private async Task<long?> NewAltarAtAsync(WebPrincipal p, double x, double z, IReadOnlySet<long> before)
    {
        var list = await kap.CallAsync(p.Caller(), "altars_list", null, CancellationToken.None).ConfigureAwait(false);
        if (!list.Ok) return -1;  // unknown: treat as there (the notice stays)
        return Altars(list.Data).Where(a => Long(a["entity"]) is { } e && !before.Contains(e) && a["pos"] is JsonObject pos &&
                Math.Abs((Dbl(pos["x"]) ?? 1e9) - x) <= 1 && Math.Abs((Dbl(pos["z"]) ?? 1e9) - z) <= 1)
            .Select(a => Long(a["entity"])).FirstOrDefault();
    }

    /// <summary>bases_place_altar's owner, <c>{players: [SteamID64], founder}</c> or <c>{team}</c>, or null when the team or the
    /// base is not there (or that base has no owner to copy).</summary>
    private async Task<JsonObject?> OwnerArgsAsync(WebPrincipal p, Owner o, Neighbours near, CancellationToken ct)
    {
        switch (o.Kind)
        {
            case "player":
                return new JsonObject { ["players"] = new JsonArray(o.Player), ["founder"] = o.Player };
            case "team":
                if (kap.Session?.Ops.Contains("teams_list") != true) return null;
                var teams = await kap.CallAsync(p.Caller(), "teams_list", null, ct).ConfigureAwait(false);
                if (!teams.Ok || !TeamIds(teams.Data).Contains(o.Team!, StringComparer.OrdinalIgnoreCase)) return null;
                return new JsonObject { ["team"] = o.Team };
            default:
                var b = near.Bases.FirstOrDefault(x => string.Equals(Str(x, "key"), o.Base, StringComparison.OrdinalIgnoreCase) && OpsHttp.Bool(x, "present") != false);
                if (b is null) return null;
                if (Str(b, "team") is { } team) return new JsonObject { ["team"] = team };
                var players = (b["players"] as JsonArray ?? []).Select(n => n?.GetValue<string>()).OfType<string>().Where(IsSteamId).ToList();
                if (players.Count == 0) return null;
                var args = new JsonObject { ["players"] = new JsonArray([.. players.Select(s => (JsonNode)s)]) };
                if (Str(b, "founder") is { } founder && IsSteamId(founder)) args["founder"] = founder;
                return args;
        }
    }

    private static IEnumerable<string> TeamIds(JsonNode? data)
    {
        var rows = data is JsonObject o ? o["teams"] as JsonArray : data as JsonArray;
        foreach (var n in rows ?? [])
            if (n is JsonObject t && Str(t, "id") is { } id) yield return id;
    }

    private static JsonNode? OwnerJson(Owner? o) => o is null ? null : new JsonObject
    {
        ["kind"] = o.Kind, ["player"] = o.Player, ["team"] = o.Team, ["base"] = o.Base,
    };

    private static string Join(IEnumerable<string> names)
    {
        var l = names.ToList();
        return l.Count <= 1 ? string.Concat(l) : string.Join(", ", l.Take(l.Count - 1)) + " and " + l[^1];
    }

    private static IEnumerable<JsonObject> Altars(JsonNode? data) =>
        (data is JsonObject o ? o["altars"] as JsonArray : null)?.OfType<JsonObject>() ?? [];

    internal static bool Coord(string? s, out double v) =>
        double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v) && double.IsFinite(v) && InWorld(v);

    private static bool InWorld(double v) => v is >= -1000 and <= 20000;

    private static bool Num(JsonNode? n, out double v)
    {
        v = 0;
        return n is JsonValue jv && jv.TryGetValue(out v) && double.IsFinite(v);
    }

    private static string? Str(JsonObject o, string name) => OpsHttp.Str(o, name);

    /// <summary>A number from a JSON value, read from the wire (a JsonElement) or made here (an int, long or double).</summary>
    private static double? Dbl(JsonNode? n)
    {
        if (n is not JsonValue v) return null;
        double? d = v.TryGetValue<double>(out var x) ? x : v.TryGetValue<long>(out var l) ? l : v.TryGetValue<int>(out var i) ? i : null;
        return d is { } f && double.IsFinite(f) ? f : null;
    }

    private static int? Int(JsonNode? n) => Long(n) is { } l && l is >= int.MinValue and <= int.MaxValue ? (int)l : null;

    private static long? Long(JsonNode? n) => Dbl(n) is { } d && d == Math.Floor(d) && Math.Abs(d) < 9e15 ? (long)d : null;
}

/// <summary>The altar routes on the Bases module (its switch applies): GET /api/bases/altars/spot, POST /api/bases/altars,
/// DELETE /api/bases/altars/{entity} (Undo) and DELETE /api/bases/altars/pending (the durable notice), all with
/// <see cref="KapPolicy.PlaceAltar"/> (sensitive: the writes are asked again).</summary>
internal static class AltarRoutes
{
    public static void Map(ModuleRegistration m, AltarService altars)
    {
        m.MapGet("/altars/spot", RouteAccess.Requires(KapPolicy.PlaceAltar), async ctx =>
        {
            var q = ctx.Request.QueryValues;
            if (!AltarService.Coord(q.GetValueOrDefault("x"), out var x) || !AltarService.Coord(q.GetValueOrDefault("z"), out var z))
                return OpsHttp.Fail(422, "invalid", "x and z: the spot's map coordinates, in metres");
            double? y = null;
            if (q.GetValueOrDefault("y") is { } ys)
            {
                if (!double.TryParse(ys, NumberStyles.Float, CultureInfo.InvariantCulture, out var yy) || !double.IsFinite(yy) || yy < -500 || yy > 5000)
                    return OpsHttp.Fail(422, "invalid", "y: a height in metres");
                y = yy;
            }
            return (await altars.SpotAsync(OpsHttp.User(ctx), x, z, y, ctx.Aborted).ConfigureAwait(false)).Http();
        });
        m.MapPost("/altars", RouteAccess.Requires(KapPolicy.PlaceAltar), async ctx =>
        {
            var p = OpsHttp.User(ctx);
            if (altars.Refusal() is { } no) return no.Http();
            var req = AltarService.Parse(OpsHttp.Body(ctx), out var problem);
            if (req is null) return OpsHttp.Fail(422, "invalid", problem!);
            return (await altars.PlaceAsync(p, ctx.ClientAddress, req, AltarService.Waits.Web, "web", ctx.Aborted).ConfigureAwait(false)).Http();
        });
        // Dismissing a durable notice does not change the world. The admin must first check/fix the base on Bases.
        m.MapDelete("/altars/pending", RouteAccess.Requires(KapPolicy.PlaceAltar), async ctx =>
            (await altars.AcknowledgeAsync(OpsHttp.User(ctx), ctx.ClientAddress, ctx.Aborted).ConfigureAwait(false)).Http());
        // Serialized with placement and other Undo calls. Checks the immutable altar id, not only a recyclable entity.
        m.MapDelete("/altars/{entity}", RouteAccess.Requires(KapPolicy.PlaceAltar), async ctx =>
            (await altars.UndoAsync(OpsHttp.User(ctx), ctx.ClientAddress, ctx.RouteValue("entity"), ctx.Aborted).ConfigureAwait(false)).Http());
    }
}
