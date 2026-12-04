// SPDX-License-Identifier: MIT
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Hosting;
using Kilnwarden.Http;
using Kilnwarden.Kap;
using Kilnwarden.Modules;
using Kilnwarden.Routing;
using Kilnwarden.Storage;

namespace Kilnwarden.Ops;

/// <summary>(0.2.6, AlphaNovaLight) One creature tier: a named preset of level, health and damage that the creature
/// browser fills into a spawn, a spawner or a raid group's line. Health and damage are Kiln.Admin's factors (what
/// creature_spawn, spawners_set and groups_set take: 1 is the game's own); a null level keeps the creature's own.</summary>
public sealed class CreatureTier
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public double Health { get; set; } = 1;
    public double Damage { get; set; } = 1;
    public int? Level { get; set; }
}

/// <summary>creatures/tiers.json: the server's creature tiers. Without the file, the defaults. (0.2.7) No ends of the panel's
/// own on level, health or damage: Kiln 0.2.0-dev.32.17's creature_spawn, spawners_set and groups_set take any whole level
/// from 1 and any factor above 0, so only what means nothing is refused (a level that is not a whole number from 1, a
/// factor of 0 or below, not a number), as Kiln.Admin refuses it.</summary>
public sealed class CreatureTierStore
{
    public const string File = "creatures/tiers.json";
    public const int MaxTiers = 12, NameMax = 24;
    /// <summary>The lowest level (the game's first); health and damage are factors above 0, with no upper end.</summary>
    public const int LevelMin = 1;

    /// <summary>The tiers a server starts with (0.2.7): the three strength steps AlphaNovaLight asked for, health ×3, ×10 and
    /// ×40 with damage ×1.5, ×2.5 and ×5, as Tough, Elite and Champion, each at the creature's own level.</summary>
    public static IReadOnlyList<CreatureTier> Defaults() =>
    [
        new() { Id = "tough", Name = "Tough", Health = 3, Damage = 1.5 },
        new() { Id = "elite", Name = "Elite", Health = 10, Damage = 2.5 },
        new() { Id = "champion", Name = "Champion", Health = 40, Damage = 5 },
    ];

    private readonly DataStore _data;
    private readonly object _gate = new();
    private List<CreatureTier>? _custom;

    public CreatureTierStore(DataStore data, IWebAdminLog log)
    {
        _data = data;
        var file = SavedCommandStore.Load<TierFile>(data, File, log);
        if (file?.Tiers is { } tiers && Validate(tiers.Select(ToJson).ToList(), out _) is { } ok) _custom = ok;
        else if (file is not null) log.Error($"{File}: not a valid list of tiers; using the defaults until they are saved again");
    }

    public bool Custom
    {
        get
        {
            lock (_gate) return _custom is not null;
        }
    }

    public IReadOnlyList<CreatureTier> Tiers
    {
        get
        {
            lock (_gate) return _custom is { } c ? [.. c] : Defaults();
        }
    }

    public void Replace(IReadOnlyList<CreatureTier> tiers)
    {
        lock (_gate)
        {
            _custom = [.. tiers];
            _data.WriteJson(File, new TierFile { Tiers = _custom });
        }
    }

    public void Reset()
    {
        lock (_gate)
        {
            _custom = null;
            if (_data.Exists(File)) _data.Delete(File);
        }
    }

    /// <summary>A list of tiers from JSON, or null with the problem. Ids are kept where they are valid and unique, else made
    /// from the name.</summary>
    public static List<CreatureTier>? Validate(IReadOnlyList<JsonNode?> rows, out string? problem)
    {
        problem = null;
        if (rows.Count is < 1 or > MaxTiers)
        {
            problem = $"tiers: 1 to {MaxTiers}";
            return null;
        }
        var list = new List<CreatureTier>();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var ids = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < rows.Count; i++)
        {
            if (rows[i] is not JsonObject o)
            {
                problem = $"tier {i + 1}: an object";
                return null;
            }
            var name = OpsHttp.Str(o, "name")?.Trim();
            if (name is null || name.Length == 0 || !OpsHttp.IsOneLine(name, NameMax))
            {
                problem = $"tier {i + 1}: a name of 1 to {NameMax} characters on one line";
                return null;
            }
            if (!names.Add(name))
            {
                problem = $"tier {i + 1}: another tier is called {name}";
                return null;
            }
            if (!Factor(o["health"], out var health))
            {
                problem = $"{name}: health, a number above 0 (×1 is the game's own)";
                return null;
            }
            if (!Factor(o["damage"], out var damage))
            {
                problem = $"{name}: damage, a number above 0 (×1 is the game's own)";
                return null;
            }
            int? level = null;
            if (o["level"] is not null)
            {
                if (OpsHttp.Long(o, "level") is not { } l || l < LevelMin || l > int.MaxValue)
                {
                    problem = $"{name}: level, a whole number from {LevelMin}, or none for the creature's own";
                    return null;
                }
                level = (int)l;
            }
            var id = OpsHttp.Str(o, "id");
            if (id is null || id.Length is 0 or > 32 || !id.All(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-') || ids.Contains(id))
                id = Slug(name, ids);
            ids.Add(id);
            list.Add(new CreatureTier { Id = id, Name = name, Health = health, Damage = damage, Level = level });
        }
        return list;
    }

    /// <summary>A tier as JSON, numbers as a request's would read: the level as a long (an int-backed JsonValue reads as
    /// neither long nor double, so a saved file with a level would not load: the 0.2.6 lab found it).</summary>
    public static JsonObject ToJson(CreatureTier t) => new()
    {
        ["id"] = t.Id, ["name"] = t.Name, ["health"] = t.Health, ["damage"] = t.Damage, ["level"] = t.Level is { } l ? (long)l : null,
    };

    /// <summary>A factor as Kiln.Admin takes it: a finite number above 0, kept as given.</summary>
    private static bool Factor(JsonNode? n, out double v)
    {
        v = 0;
        return n is JsonValue jv && jv.TryGetValue(out v) && double.IsFinite(v) && v > 0;
    }

    private static string Slug(string name, HashSet<string> taken)
    {
        var s = new string([.. name.ToLowerInvariant().Select(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') ? c : '-')]).Trim('-');
        if (s.Length > 24) s = s[..24];
        if (s.Length == 0) s = "tier";
        var id = s;
        for (var n = 2; taken.Contains(id); n++) id = $"{s}-{n}";
        return id;
    }

    private sealed class TierFile
    {
        public int Format { get; set; } = 1;
        public List<CreatureTier>? Tiers { get; set; }
    }
}

/// <summary>The tiers' routes, on the Spawners and raids module (its switch applies): GET /api/spawners/tiers for any
/// signed-in user (the browser shows them), PUT and DELETE (back to the defaults) with <see cref="KapPolicy.TiersEdit"/>,
/// audited as <c>spawners.tiers</c>.</summary>
internal static class CreatureTierRoutes
{
    public static void Map(ModuleRegistration m, CreatureTierStore store, AuthService auth)
    {
        m.MapGet("/tiers", RouteAccess.SignedIn, ctx =>
        {
            var p = OpsHttp.User(ctx);
            return ValueTask.FromResult(HttpResponse.Json(Describe(store, p)));
        });
        m.MapPut("/tiers", RouteAccess.Requires(KapPolicy.TiersEdit), ctx =>
        {
            var p = OpsHttp.User(ctx);
            var body = OpsHttp.Body(ctx);
            if (body["tiers"] is not JsonArray rows) return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", "body: {\"tiers\": [...]}"));
            var tiers = CreatureTierStore.Validate([.. rows], out var problem);
            if (tiers is null) return ValueTask.FromResult(OpsHttp.Fail(422, "invalid", problem!));
            store.Replace(tiers);
            OpsHttp.Audit(auth.Audit, "spawners.tiers", p, ctx.ClientAddress, true, null,
                new JsonObject { ["tiers"] = new JsonArray([.. tiers.Select(t => (JsonNode)CreatureTierStore.ToJson(t))]) });
            return ValueTask.FromResult(HttpResponse.Json(Describe(store, p)));
        }, 16 << 10);
        m.MapDelete("/tiers", RouteAccess.Requires(KapPolicy.TiersEdit), ctx =>
        {
            var p = OpsHttp.User(ctx);
            store.Reset();
            OpsHttp.Audit(auth.Audit, "spawners.tiers", p, ctx.ClientAddress, true, null, new JsonObject { ["reset"] = true });
            return ValueTask.FromResult(HttpResponse.Json(Describe(store, p)));
        });
    }

    private static JsonObject Describe(CreatureTierStore store, WebPrincipal p) => new()
    {
        ["tiers"] = new JsonArray([.. store.Tiers.Select(t => (JsonNode)CreatureTierStore.ToJson(t))]),
        ["custom"] = store.Custom,
        ["canEdit"] = p.Has(KapPolicy.TiersEdit),
        // (0.2.7) no upper ends: a level is a whole number from 1, health and damage factors above 0
        ["limits"] = new JsonObject
        {
            ["tiers"] = CreatureTierStore.MaxTiers, ["nameMax"] = CreatureTierStore.NameMax,
            ["health"] = new JsonObject { ["above"] = 0 },
            ["damage"] = new JsonObject { ["above"] = 0 },
            ["level"] = new JsonObject { ["min"] = CreatureTierStore.LevelMin },
        },
    };
}
