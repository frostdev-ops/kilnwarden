// SPDX-License-Identifier: MIT
using System.Text.Json.Nodes;
using Kilnwarden.Modules;
using R = Kilnwarden.Modules.BuiltinRole;

namespace Kilnwarden.Kap;

/// <summary>One Kiln.Admin op as the web gate sees it: the module it belongs to (its on/off switch applies), the
/// permission "&lt;module&gt;.&lt;op&gt;" (DESIGN §3: permissions use Kiln.Admin's op names), the lowest built-in role
/// that has it by default, whether it changes anything (audited) and whether it is dangerous (asked again in the UI).
/// <see cref="Permission"/> null: any signed-in user (ping, status).</summary>
public sealed record KapOpRule(string Op, string Module, string? Permission, R DefaultRole, bool Write, bool Sensitive);

/// <summary>The web panel's map of Kiln.Admin's ops and topics (admin-protocol.md §8, Kiln.Admin 0.2.0-dev.31.10; tests/Offline/Kap/kiln-admin-ops.txt lists its ops) to
/// modules and permissions. Unknown operations and topics fail closed, including for owners. Ops in <see cref="KapOps.Never"/> and
/// <see cref="KapOps.PanelOnly"/> are never reachable from a browser, whatever the role.</summary>
public static class KapPolicy
{
    /// <summary>Unlisted ops and topics (a newer Kiln.Admin's).</summary>
    public const string OtherOps = "server.other_ops";

    /// <summary>command_run/command_complete with <c>steamId</c>: run a line as a chosen player (still capped at the
    /// user's level).</summary>
    public const string RunAs = "commands.run_as";

    /// <summary>(0.2.6) Placing a Flame Altar: build_prop_place with Kiln.Admin's AllowAltars flag (the gate's
    /// <see cref="ArgRules"/>), and the panel's own route that places one from the map (POST /api/bases/altars). An
    /// altar founds a base, so it is a base owner's matter: an admin's, asked again (sensitive). (0.2.7) Also Kiln.Admin's
    /// own <c>bases_place_altar</c> (Kiln 0.2.0-dev.32.17), which the route now uses, and the in-game map's entry.</summary>
    public const string PlaceAltar = "bases.place_altar";

    /// <summary>(0.2.6) Changing the server's creature tiers (named presets of level, health and damage for spawns,
    /// spawners and raids; GET /api/spawners/tiers is any signed-in user's).</summary>
    public const string TiersEdit = "spawners.tiers_edit";

    public sealed record ModuleInfo(string Id, string Title, string Icon, IReadOnlyList<(string Id, string Title, string Permission, int Order)> Pages);

    /// <summary>The KAP-backed modules (their ids are the admin-ui page names where there is a page).</summary>
    public static readonly IReadOnlyList<ModuleInfo> Modules =
    [
        new("server", "Server", "server", []),
        new("players", "Players", "users", [("players", "Players", "players.players", 10), ("map", "Map", "players.players", 11)]),
        new("world", "World", "globe", [("world", "World", "world.time_get", 30)]),
        new("zones", "Zones", "shield", [("zones", "Zones", "zones.zones_list", 12)]),
        new("items", "Items", "package", [("items", "Items", "items.item_search", 20)]),
        new("spawn", "Spawn", "sparkles", [("spawn", "Spawn", "spawn.spawn", 21)]),
        new("combat", "Combat", "swords", [("combat", "Combat", "combat.health", 31)]),
        new("rules", "Rules", "scale", []),
        new("creatures", "Creatures", "bug", [("creatures", "Creatures", "creatures.creature_status", 32)]),
        new("content", "Content", "book-open", [("content", "Content", "content.content_status", 40)]),
        new("gamedata", "Game data", "database", [("gamedata", "Game data", "gamedata.gamedata_status", 41)]),
        new("build", "World editing", "hammer", []),
        new("progression", "Progression", "trending-up", []),
        new("knowledge", "Knowledge and quests", "scroll", []),
        new("saves", "Saves", "save", [("saves", "Saves", "saves.backup_list", 50)]),
        new("configs", "Configs", "sliders", [("configs", "Configs", "configs.config_list", 60), ("shaper", "Kiln Shaper", "configs.config_list", 62)]),
        new("permissions", "Permissions", "key", [("permissions", "Permissions", "permissions.permissions_get", 61)]),
        new("commands", "Commands", "terminal", [("console", "Console", "commands.command_run", 70)]),
        new("mods", "Mods", "puzzle", [("mods", "Mods", "mods.mods", 80), ("crashes", "Crashes", "mods.crash_reports", 81)]),
        // (0.2.0) the overview's server stats cards (Kiln.Admin's server_stats): no page of its own, a switch for the cards
        new("stats", "Server stats", "activity", []),
        // (0.2.0, Kiln 0.2.0-dev.31.33; Kilnwarden only: the Kiln Launcher's admin pages do not have these) the admin deck-out's
        // modules: places, persistent spawners, enemy groups and raids; teams and PvP; protected bases, locked objects and
        // chest labels; per-player admin powers
        new("spawners", "Spawners and raids", "sparkles", [("spawners", "Spawners", "spawners.spawners_list", 33), ("raids", "Raids", "spawners.raids_list", 34)]),
        new("teams", "Teams and PvP", "users-round", [("teams", "Teams & PvP", "teams.teams_list", 14)]),
        new("bases", "Bases", "castle", [("bases", "Bases", "bases.bases_list", 15)]),
        new("powers", "Admin powers", "zap", []),
    ];

    private static readonly List<KapOpRule> Table = [];

    private static void Add(string module, R role, bool write, params string[] ops) => Add(module, role, write, false, ops);

    private static void Add(string module, R role, bool write, bool sensitive, params string[] ops)
    {
        foreach (var op in ops) Table.Add(new KapOpRule(op, module, $"{module}.{op}", role, write, sensitive));
    }

    static KapPolicy()
    {
        // server: any signed-in user may ping; the rest by role
        Table.Add(new KapOpRule("ping", "server", null, R.Viewer, false, false));
        Table.Add(new KapOpRule("status", "server", null, R.Viewer, false, false));
        Add("server", R.Viewer, false, "admin_info", "world_status", "gameplay_status");
        Add("server", R.Admin, false, "log_tail", "native_status", "network_status", "events_stats", "sync_status");
        Add("server", R.Admin, true, "network_reload");
        // replication diagnostics (Kiln.Replication, dev.31): counters and watches read; a capture writes a file under kiln/logs
        Add("server", R.Admin, false, "repl_stats", "repl_watch", "repl_component");
        Add("server", R.Admin, true, "repl_capture");
        Add("server", R.Admin, true, true, "server_restart", "server_restart_cancel");
        // (0.1.5, Kiln 0.2.0-dev.31.31) what brings the server back: read by admins, changed by admins with a recent proof
        Add("server", R.Admin, false, "supervisor_get");
        Add("server", R.Admin, true, true, "supervisor_set");
        // players
        Add("players", R.Viewer, false, "players");
        Add("players", R.Moderator, false, "inventory", "world_status_player");
        Add("players", R.Moderator, true, "tell", "broadcast");
        // world
        Add("world", R.Viewer, false, "time_get");
        Add("world", R.Moderator, false, "enemies", "world_chests");
        Add("world", R.Moderator, true, "teleport", "teleport_to_player");
        // (0.1.8, Kiln 0.2.0-dev.31.32) the placed Flame Altars, the map's altar layer: where players' bases stand, which
        // matters on PvP-style servers, so a moderator read as build_bases (the same zones) is; viewers keep players and zones
        Add("world", R.Moderator, false, "altars_list");
        Add("world", R.Admin, true, "time_set", "weather_reset");
        Add("world", R.Admin, false, "settings_get");
        Add("world", R.Admin, true, true, "settings_set", "settings_save");
        // zones
        Add("zones", R.Viewer, false, "zones_list");
        Add("zones", R.Admin, true, "zones_add", "zones_remove");
        // items, spawn
        Add("items", R.Viewer, false, "item_search");
        Add("items", R.Admin, true, "give_item");
        Add("spawn", R.Admin, true, "spawn", "spawn_item", "despawn_spawned");
        // (0.2.0, Kiln 0.2.0-dev.31.33) the combat tally: a moderator read; a reset is its own, admin-level permission
        // (ArgRules: combat_tally with reset). Kilnwarden only: the Kiln Launcher's admin pages do not have it.
        Add("combat", R.Moderator, false, "combat_tally");
        // (0.2.0, Kiln 0.2.0-dev.31.33) the overview's cards: uptime, versions, players and slots, entities, the world file
        Add("stats", R.Moderator, false, "server_stats");
        // (0.2.0, lane B3) places, persistent spawners, enemy group templates and raids: views are moderators', changes admins'
        // (creature_spawn kept its row in "creatures": Admin, a write; it gained level, health, damage and place)
        Add("spawners", R.Moderator, false, "places_list", "spawners_list", "groups_list", "raids_list");
        Add("spawners", R.Admin, true, "places_set", "places_remove", "spawners_set", "spawners_remove", "spawners_reset", "groups_set", "groups_remove",
            "raids_set", "raids_remove", "raid_launch", "raid_stop");
        // (0.2.0, lane B4) teams (teams_member takes `action`), PvP, protected bases and objects, chest labels. Turning PvP on or
        // off and raising or lowering a base's or an object's protection (objects_remove lowers it) are sensitive: asked again
        Add("teams", R.Moderator, false, "teams_list", "pvp_get");
        Add("teams", R.Admin, true, "teams_set", "teams_remove", "teams_member");
        Add("teams", R.Admin, true, true, "pvp_set");
        Add("bases", R.Moderator, false, "bases_list", "objects_list");
        Add("bases", R.Admin, true, "chest_label");
        Add("bases", R.Admin, true, true, "bases_set", "objects_protect", "objects_remove");
        // (0.2.7, Kiln 0.2.0-dev.32.17) Kiln.Admin places a Flame Altar with the game's own checks and founds its base with its
        // owner in one step: the same permission as the panel's route (sensitive). Removing any altar with its owner record
        // is its own permission (the route's Undo takes back only what this panel placed in the last minutes)
        Table.Add(new KapOpRule("bases_place_altar", "bases", PlaceAltar, R.Admin, true, true));
        Add("bases", R.Admin, true, true, "bases_remove_altar");
        // (0.2.0, lane B5) per-player powers (they end when the player leaves), kept item stat edits and the progression rules
        // (item edits live in "items", the rules in "progression"); setting an item edit or a rule is sensitive
        Add("powers", R.Moderator, false, "powers_get");
        Add("powers", R.Admin, true, "powers_set");
        Add("items", R.Moderator, false, "item_edit_fields", "item_edits_list");
        Add("items", R.Admin, true, "item_edits_remove");
        Add("items", R.Admin, true, true, "item_edits_set");
        Add("progression", R.Moderator, false, "progression_rules_get");
        Add("progression", R.Admin, true, true, "progression_rules_set");
        // combat, rules
        Add("combat", R.Viewer, false, "health");
        Add("combat", R.Moderator, true, "heal");
        Add("combat", R.Admin, true, "god", "kill", "damage");
        Add("rules", R.Moderator, false, "rules");
        Add("rules", R.Admin, true, "creative", "creative_cycle", "creative_give");
        // creatures
        Add("creatures", R.Moderator, false, "creature_status", "creature_catalog", "creature_near", "creature_inspect", "creature_variants");
        // (0.2.7, Kiln 0.2.0-dev.32.17) the game's own health and damage of a template at a level: a read, as the catalog
        Add("creatures", R.Moderator, false, "creature_stats");
        Add("creatures", R.Admin, true, "creature_set", "creature_ai", "creature_reset", "creature_spawn", "creature_command");
        // content, game data
        Add("content", R.Moderator, false, "content_status", "content_get", "content_fields", "content_search", "content_entry", "content_recipe",
            "content_definitions", "content_report");
        Add("content", R.Admin, true, "content_set", "content_reset", "content_reload", "content_dump");
        Add("gamedata", R.Moderator, false, "gamedata_status", "gamedata_configs", "gamedata_definitions", "gamedata_search", "gamedata_get",
            "template_get", "arsenal_get", "sequence_get", "template_fields");
        Add("gamedata", R.Admin, true, "gamedata_set", "gamedata_reset", "gamedata_dump", "template_set", "template_reset", "arsenal_set",
            "arsenal_reset", "sequence_set", "sequence_reset");
        // world editing
        Add("build", R.Moderator, false, "build_status", "build_bases", "build_regions", "build_props", "build_schematics", "build_history",
            "build_placeonce_list", "build_read");
        // (0.2.7, Kiln 0.2.0-dev.32.17) the ground's height at a map spot, also where nobody is (it may load that column)
        Add("build", R.Moderator, false, "world_ground");
        Add("build", R.Admin, true, "build_release", "build_shape", "build_prop_place", "build_prop_remove", "build_capture", "build_paste",
            "build_undo", "build_placeonce_forget");
        // progression
        Add("progression", R.Moderator, false, "players_progression", "players_progression_get", "progression_status", "skill_tree", "skill_nodes");
        Add("progression", R.Admin, true, "players_progression_set", "give_xp", "give_skill_points", "skill_respec", "skill_lock", "skill_unlock");
        // knowledge and quests
        Add("knowledge", R.Moderator, false, "knowledge_get", "knowledge_list", "knowledge_npcs", "knowledge_resolve", "knowledge_status",
            "knowledge_security", "quests_list", "quest_state", "modquests_list", "modquests_status", "modquest_state");
        Add("knowledge", R.Admin, true, "knowledge_grant", "knowledge_revoke", "knowledge_set", "knowledge_security_set", "modquest_set",
            "modquest_signal", "modquests_reload");
        // saves
        Add("saves", R.Moderator, false, "save_status", "backup_list");
        Add("saves", R.Moderator, true, "save_now");
        Add("saves", R.Admin, true, "backup_create");
        Add("saves", R.Owner, true, true, "backup_restore", "backup_cancel_restore");
        // (0.1.5, Kiln 0.2.0-dev.31.31) a backup schedule's keep-K deletes its own old backups through it
        Add("saves", R.Admin, true, true, "backup_delete");
        // configs (mod configs include Kiln.Admin's own: KAP port, bridge folder) and in-game permissions
        // (Kiln 0.2.0-dev.32.37) config_locks: the server's locked settings (kiln/config/locked-settings.json) for the Configs
        // page's "Locked for players"; changes go through config_set on the config "locked-settings" (Owner, below)
        Add("configs", R.Admin, false, "config_list", "config_get", "config_locks");
        Add("configs", R.Owner, true, true, "config_set", "config_reload");
        Add("permissions", R.Admin, false, "permissions_get", "permissions_check");
        Add("permissions", R.Owner, true, true, "permissions_player_node", "permissions_player_group", "permissions_group", "permissions_group_remove",
            "permissions_map_user_group", "permissions_reload");
        // commands: the level cap comes from the role (KapOps.Stamp); the permission says whether at all
        Add("commands", R.Moderator, false, "commands", "commands_describe", "command_complete");
        Add("commands", R.Moderator, true, "command_run");
        // mods: loading code and staging updates is the owner's
        Add("mods", R.Viewer, false, "mods");
        Add("mods", R.Admin, false, "crash_reports", "update_list");
        Add("mods", R.Owner, true, true, "mod_load", "mod_reload", "mod_unload", "mod_test", "update_stage", "update_cancel", "update_rollback");
        // (0.1.5, Kiln 0.2.0-dev.31.31) a mod folder's removal at the next start, kept for one rollback
        Add("mods", R.Owner, true, true, "update_remove");
        ByOp = Table.ToDictionary(r => r.Op, StringComparer.Ordinal);
        if (ByOp.Keys.Any(op => KapOps.Never.Contains(op) || KapOps.PanelOnly.Contains(op)))
            throw new InvalidOperationException("a blocked op is in the KAP policy table");
    }

    public static readonly IReadOnlyDictionary<string, KapOpRule> ByOp;

    /// <summary>Topics and their permissions.</summary>
    public static readonly IReadOnlyDictionary<string, string> TopicPermission = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["state"] = "server.state",
        ["metrics"] = "server.metrics",
        ["log"] = "server.log",
        // (0.2.0) the combat tally's live rows: whoever may read the tally
        ["tally"] = "combat.combat_tally",
        // (0.2.0, lane B3) the spawners' and raids' live status: whoever may read their lists
        ["spawners"] = "spawners.spawners_list",
        ["raids"] = "spawners.raids_list",
    };

    /// <summary>The explicit rule, or null for unknown or blocked operations.</summary>
    public static KapOpRule? Rule(string op)
    {
        if (KapOps.Never.Contains(op) || KapOps.PanelOnly.Contains(op) || !KapOps.IsOpName(op)) return null;
        return ByOp.GetValueOrDefault(op);
    }

    /// <summary>The rule for a call with its arguments: an op whose arguments change what it does has a stricter rule for
    /// that call (<see cref="ArgRules"/>), else <see cref="Rule(string)"/>.</summary>
    public static KapOpRule? Rule(string op, JsonObject? args)
    {
        var rule = Rule(op);
        return rule is not null && args is not null && ArgRule(op, args) is { } stricter ? stricter : rule;
    }

    /// <summary>Calls that a plain op rule cannot tell apart: <c>combat_tally {reset}</c> reads the tally, with reset it
    /// clears it for everyone (a write: audited, an admin's). The permission is its own, so a role may read the tally
    /// without being able to reset it. (0.2.6) <c>build_prop_place</c> with the AllowAltars flag places a Flame Altar,
    /// which founds a base: <see cref="PlaceAltar"/>, sensitive. (0.3.1) <c>spawn</c> with any non-null <c>level</c>,
    /// <c>health</c> or <c>damage</c> (Kiln 0.2.0-dev.32.28) scales creature strength like <c>creature_spawn</c>: it also
    /// requires <c>creatures.creature_spawn</c> and the Creatures module, while a plain <c>spawn</c> still only needs
    /// <c>spawn.spawn</c>. An arg rule only ever adds to the op's own rule: the gate asks for both (KapGate.CheckOp), so
    /// <see cref="PlaceAltar"/> alone never places other props and <c>creatures.creature_spawn</c> alone never runs
    /// <c>spawn</c>.</summary>
    public static readonly IReadOnlyList<KapOpRule> ArgRules =
    [
        new KapOpRule("combat_tally", "combat", "combat.combat_tally_reset", R.Admin, true, false),
        new KapOpRule("build_prop_place", "bases", PlaceAltar, R.Admin, true, true),
        new KapOpRule("spawn", "creatures", "creatures.creature_spawn", R.Admin, true, false),
    ];

    /// <summary>The arg rules' titles on the Roles page.</summary>
    private static readonly IReadOnlyDictionary<string, string> ArgRuleTitles = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["combat.combat_tally_reset"] = "Combat tally (reset)",
        [PlaceAltar] = "Place a Flame Altar for a player or team (from the map)",
        ["creatures.creature_spawn"] = "Creature spawn (also needed for level, health or damage on the Spawn page)",
    };

    // Kiln.Build's public bits. (0.2.7) Unloaded too: Kiln.Admin takes it for build_prop_place since 0.2.0-dev.32.17 (a prop
    // where nobody is). Keep numeric and comma-combined representations working too: the upstream reader uses
    // Enum.TryParse, not just a list of individual names.
    [Flags]
    private enum PropFlags { None = 0, RespectZones = 1, InBases = 2, AllowAltars = 4, Unloaded = 8, DryRun = 16, Transient = 32, GameSave = 64 }

    internal static bool ValidPropFlags(JsonNode? flags) => ReadPropFlags(flags, out _);

    private static bool ReadPropFlags(JsonNode? flags, out PropFlags bits)
    {
        bits = PropFlags.None;
        if (flags is null) return true;
        IEnumerable<string> names;
        if (flags is JsonArray a)
        {
            var strings = new List<string>();
            foreach (var n in a)
            {
                if (n is not JsonValue v || !v.TryGetValue<string>(out var s)) return false;
                strings.Add(s);
            }
            names = strings;
        }
        else if (flags is JsonValue v && v.TryGetValue<string>(out var s))
            names = s.Split([',', ' ', '|'], StringSplitOptions.RemoveEmptyEntries);
        else return false;
        foreach (var name in names)
        {
            if (!Enum.TryParse<PropFlags>(name, true, out var value) || ((int)value & ~127) != 0) return false;
            bits |= value;
        }
        return true;
    }

    private static bool Set(JsonObject args, string key) => args.TryGetPropertyValue(key, out var node) && node is not null;

    private static KapOpRule? ArgRule(string op, JsonObject args)
    {
        // fails closed: any value of `reset` but a plain false counts as a reset (Kiln.Admin resets only on true)
        if (op == "combat_tally" && args.ContainsKey("reset") && !(args["reset"] is JsonValue v && v.TryGetValue<bool>(out var b) && !b))
            return ArgRules[0];
        if (op == "build_prop_place" && MayPlaceAltar(args["flags"])) return ArgRules[1];
        // fails closed: any non-null level, health or damage on spawn (Kiln 0.2.0-dev.32.28) also needs creatures.creature_spawn
        if (op == "spawn" && (Set(args, "level") || Set(args, "health") || Set(args, "damage"))) return ArgRules[2];
        return null;
    }

    /// <summary>Unknown flags fail closed; every supported representation of AllowAltars needs the altar permission.</summary>
    internal static bool MayPlaceAltar(JsonNode? flags) =>
        !ReadPropFlags(flags, out var bits) || (bits & PropFlags.AllowAltars) != 0;

    /// <summary>The permission specs each KAP module declares (registered by the auth component).</summary>
    public static IReadOnlyList<PermissionSpec> PermissionsOf(string module)
    {
        // a permission an arg rule names is listed once, with the arg rule's title (bases.place_altar: build_prop_place with
        // AllowAltars and, since 0.2.7, bases_place_altar)
        var list = Table.Where(r => r.Module == module && r.Permission is not null && !ArgRules.Any(a => a.Permission == r.Permission))
            .Select(r => new PermissionSpec(r.Permission!, Title(r.Op)) { DefaultRole = r.DefaultRole, Sensitive = r.Sensitive })
            .ToList();
        list.AddRange(ArgRules.Where(r => r.Module == module).Select(r =>
            new PermissionSpec(r.Permission!, ArgRuleTitles.GetValueOrDefault(r.Permission!, Title(r.Op))) { DefaultRole = r.DefaultRole, Sensitive = r.Sensitive }));
        switch (module)
        {
            case "spawners":
                list.Add(new PermissionSpec(TiersEdit, "Change the creature tiers (named level, health and damage presets)") { DefaultRole = R.Admin });
                break;
            case "server":
                list.Add(new PermissionSpec("server.state", "Live server state (players, clock, mods)") { DefaultRole = R.Viewer });
                list.Add(new PermissionSpec("server.metrics", "Live metrics (tick time, memory, CPU)") { DefaultRole = R.Viewer });
                list.Add(new PermissionSpec("server.log", "The live kiln.log") { DefaultRole = R.Admin });
                break;
            case "commands":
                list.Add(new PermissionSpec(RunAs, "Run a command as a chosen player") { DefaultRole = R.Admin, Sensitive = true });
                break;
        }
        return list;
    }

    private static string Title(string op) => char.ToUpperInvariant(op[0]) + op[1..].Replace('_', ' ');
}
