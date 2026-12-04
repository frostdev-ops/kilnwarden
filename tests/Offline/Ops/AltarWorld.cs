// SPDX-License-Identifier: MIT
// A small world behind the fake Kiln.Admin for the altar tests: Kiln 0.2.0-dev.32.17's altars_list, bases_list, teams_list,
// world_ground, bases_place_altar (its checks in Kiln's order, dryRun, touches, the owner in the step the base shows) and
// bases_remove_altar, as dev32/kap-altar d9a2100f answers them (mods/Kiln.Admin/Ops.Altars.cs).
using System.Text.Json.Nodes;
using Kilnwarden.Offline.Support;
using Kilnwarden.Ops;

namespace Kilnwarden.Offline.Ops;

/// <summary>One base (Brannoc's hall, owned, its build area 40 m square around 1000, 1000), the ground at 848.5 m
/// everywhere, a no-build strip at x 7000 to 7100, the world's Flame level allowing <see cref="Limit"/> altars, and a team.</summary>
internal sealed class AltarWorld
{
    public const string Hall = "11111111-1111-1111-1111-111111111111";
    public const string Founder = "76561198000000007";

    public static readonly string[] Ops = [.. FakeKap.DefaultOps, .. AltarService.Needs, "teams_list"];

    public readonly object Gate = new();
    public readonly List<JsonObject> Altars = [Altar(5101, Hall, 1000, 1000)];
    /// <summary>The owner records by base id (Kiln.Admin's BaseStore).</summary>
    public readonly Dictionary<string, JsonObject> Owners = new(StringComparer.OrdinalIgnoreCase)
    {
        [Hall] = new JsonObject { ["team"] = null, ["players"] = new JsonArray(Founder), ["founder"] = Founder },
    };
    public int Limit = 2;
    public long Next = 6814;
    /// <summary>False: a placed altar's base does not show within the wait (no altar id, no owner recorded).</summary>
    public bool Shows = true;
    public bool NoGround;
    /// <summary>Columns nobody had near: world_ground's first answer there is retry-cap (Kiln 0.2.0-dev.32.17 on a lab), the
    /// next has the ground.</summary>
    public readonly HashSet<(double X, double Z)> Cold = [];
    public int GroundCalls;
    /// <summary>The real placement throws after placing (op_failed with the altar there), or never answers (timeout).</summary>
    public string? AfterPlace;

    public static JsonObject Altar(long entity, string id, double x, double z) => new()
    {
        ["entity"] = entity, ["id"] = id, ["base"] = id, ["pos"] = new JsonObject { ["x"] = x, ["y"] = 848.5, ["z"] = z },
        ["center"] = new JsonObject { ["x"] = x, ["y"] = 848.5, ["z"] = z }, ["half"] = new JsonObject { ["x"] = 20, ["y"] = 20, ["z"] = 20 }, ["level"] = 1,
        ["abandoned"] = false,
    };

    public static JsonObject Res(JsonObject req, JsonNode? data) => new()
    {
        ["t"] = "res", ["ok"] = true, ["op"] = req["op"]!.GetValue<string>(), ["ms"] = 1, ["data"] = data,
    };

    public static JsonObject Fail(JsonObject req, string error, string code = "op_failed") => new()
    {
        ["t"] = "res", ["ok"] = false, ["op"] = req["op"]!.GetValue<string>(), ["ms"] = 1, ["error"] = error, ["code"] = code,
    };

    public JsonObject? Answer(JsonObject req)
    {
        var args = req["args"] as JsonObject ?? new JsonObject();
        lock (Gate)
            switch (req["op"]!.GetValue<string>())
            {
                case "altars_list":
                    return Res(req, new JsonObject
                    {
                        ["altars"] = new JsonArray([.. Altars.Select(a => (JsonNode)a.DeepClone())]), ["flameLevel"] = 1, ["limit"] = Limit,
                    });
                case "bases_list":
                    return Res(req, new JsonArray([.. Altars.Select(a =>
                    {
                        var id = a["id"]!.GetValue<string>();
                        var owner = Owners.GetValueOrDefault(id);
                        return (JsonNode)new JsonObject
                        {
                            ["key"] = id, ["name"] = id == Hall ? "Brannoc's hall" : null, ["team"] = owner?["team"]?.DeepClone(),
                            ["players"] = owner?["players"]?.DeepClone() ?? new JsonArray(), ["founder"] = owner?["founder"]?.DeepClone(),
                            ["altars"] = new JsonArray(new JsonObject { ["entity"] = a["entity"]!.DeepClone(), ["id"] = id }),
                        };
                    })]));
                case "teams_list":
                    return Res(req, new JsonArray(new JsonObject { ["id"] = "emberguard", ["name"] = "Emberguard" }));
                case "world_ground":
                    GroundCalls++;
                    if (Cold.Remove((args["x"]!.GetValue<double>(), args["z"]!.GetValue<double>())))
                        return Res(req, new JsonObject { ["x"] = args["x"]!.DeepClone(), ["z"] = args["z"]!.DeepClone(), ["y"] = null, ["loaded"] = false, ["reason"] = "retry-cap" });
                    return Res(req, NoGround
                        ? new JsonObject { ["x"] = args["x"]!.DeepClone(), ["z"] = args["z"]!.DeepClone(), ["y"] = null, ["loaded"] = true, ["reason"] = "no-crossing" }
                        : new JsonObject { ["x"] = args["x"]!.DeepClone(), ["z"] = args["z"]!.DeepClone(), ["y"] = 848.5, ["loaded"] = true, ["material"] = 3 });
                case "bases_place_altar":
                    return Place(req, args);
                case "bases_remove_altar":
                    {
                        var id = args["altar"]!.GetValue<string>();
                        var a = Altars.FirstOrDefault(x => string.Equals(x["id"]!.GetValue<string>(), id, StringComparison.OrdinalIgnoreCase));
                        if (a is not null) Altars.Remove(a);
                        var record = Owners.Remove(id);
                        return Res(req, new JsonObject
                        {
                            ["removed"] = a is not null, ["altar"] = id, ["entity"] = a?["entity"]?.DeepClone(), ["record"] = record, ["movedTo"] = null,
                        });
                    }
                default:
                    return Res(req, new JsonObject());
            }
    }

    private JsonObject Place(JsonObject req, JsonObject args)
    {
        var x = args["x"]!.GetValue<double>();
        var z = args["z"]!.GetValue<double>();
        double? y = args["y"] is { } yn ? yn.GetValue<double>() : NoGround ? null : 848.5;
        var pastLimit = args["pastLimit"]?.GetValue<bool>() == true;
        var dry = args["dryRun"]?.GetValue<bool>() == true;
        var count = Altars.Count;
        JsonObject Answer(string? refusal, long? entity = null, string? altar = null, JsonNode? owner = null) => new()
        {
            ["ok"] = refusal is null, ["refusal"] = refusal, ["reason"] = refusal is null ? null : $"refused: {refusal}", ["dryRun"] = dry,
            ["entity"] = entity, ["altar"] = altar, ["base"] = altar, ["pos"] = new JsonObject { ["x"] = x, ["y"] = y ?? 0, ["z"] = z }, ["yaw"] = 0,
            ["half"] = new JsonObject { ["x"] = 20, ["y"] = 20, ["z"] = 20 }, ["count"] = count, ["limit"] = Limit, ["hard"] = 16, ["world"] = count,
            ["pastLimit"] = pastLimit, ["item"] = "Home_Base_FlameAltar", ["displayName"] = "Flame Altar", ["zones"] = new JsonArray(),
            ["touches"] = Touches(x, z), ["owner"] = owner, ["unchecked"] = new JsonArray("slope", "shroud", "player"),
        };
        if (y is null) return Res(req, Answer("no_ground"));
        if (x is >= 7000 and <= 7100) return Res(req, Answer("no_build"));
        if (!pastLimit && count >= Limit) return Res(req, Answer("limit"));
        if (count >= 16) return Res(req, Answer("game_limit"));
        if (dry) return Res(req, Answer(null));
        var e = Next++;
        var id = $"22222222-2222-2222-2222-{e:000000000000}";
        Altars.Add(Altar(e, id, x, z));
        if (AfterPlace is { } code) return Fail(req, "guard.Sync threw", code);
        if (!Shows)
        {
            // the base did not show within the wait: no record (the altar is in the list from the next step)
            return Res(req, Answer(null, e));
        }
        JsonObject? record = null;
        if (args["owner"] is JsonObject o)
        {
            record = new JsonObject
            {
                ["team"] = o["team"]?.DeepClone(), ["players"] = o["players"]?.DeepClone() ?? new JsonArray(), ["founder"] = o["founder"]?.DeepClone(),
            };
            Owners[id] = record;
        }
        return Res(req, Answer(null, e, id, record?.DeepClone()));
    }

    private JsonArray Touches(double x, double z)
    {
        var list = new JsonArray();
        foreach (var a in Altars)
        {
            var c = a["center"]!;
            double cx = c["x"]!.GetValue<double>(), cz = c["z"]!.GetValue<double>();
            if (x + 20 < cx - 20 || x - 20 > cx + 20 || z + 20 < cz - 20 || z - 20 > cz + 20) continue;
            var id = a["id"]!.GetValue<string>();
            list.Add(new JsonObject { ["base"] = id, ["altars"] = new JsonArray(id), ["owned"] = Owners.ContainsKey(id) });
        }
        return list;
    }
}
