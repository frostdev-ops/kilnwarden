// SPDX-License-Identifier: MIT
using System.Buffers.Binary;
using System.Text;
using System.Text.Json.Nodes;

namespace Kilnwarden.Ops;

/// <summary>What a package is and where it goes on a dedicated server, as the Kiln Launcher tells mods apart (kiln-manage
/// library::detect, engines::detect_folder and engine_mods::server_root). <see cref="Refusal"/> null: the panel can stage
/// it (a Kiln mod that runs on the server, or a Kiln runtime bundle). Otherwise it says why not and what to do.</summary>
public sealed record ModDetection
{
    /// <summary>kiln-mod, kiln (a Kiln runtime bundle), native, plugin, emf, eml, shroudforge, xhl, engine (another
    /// engine's mod), loader, modpack, asi, data, save, several, unknown.</summary>
    public required string Kind { get; init; }

    /// <summary>What it is, in words ("a Kiln mod (kiln.mod.json)").</summary>
    public required string What { get; init; }

    public string? Id { get; init; }
    public string? Name { get; init; }
    public string? Version { get; init; }

    /// <summary>Where it goes on a server, from the server folder ("kiln/mods/cool-mod"); null when nowhere.</summary>
    public string? Target { get; set; }

    /// <summary>The manifest's side (server, client, both) and clients (none, kiln, mod), when it has them.</summary>
    public string? Side { get; init; }

    public string? Clients { get; init; }

    /// <summary>Null: the panel can stage it. client_only, not_stageable, modpack, kiln_loader, several, unknown.</summary>
    public string? Refusal { get; init; }

    /// <summary>Why not, and how to install it instead (shown to the owner).</summary>
    public string? Message { get; init; }

    /// <summary>What the owner should know (players need it too, files left out).</summary>
    public List<string> Notes { get; init; } = [];

    public bool Installable => Refusal is null;

    public JsonObject Describe() => new()
    {
        ["kind"] = Kind, ["what"] = What, ["id"] = Id, ["name"] = Name, ["version"] = Version, ["target"] = Target, ["side"] = Side,
        ["clients"] = Clients, ["installable"] = Installable, ["refusal"] = Refusal, ["message"] = Message,
        ["notes"] = new JsonArray([.. Notes.Select(n => (JsonNode)n)]),
    };
}

/// <summary>A package the panel will not stage (a client-only mod, a kind Kiln's staged updates do not place, a modpack):
/// its <see cref="Code"/> and what it is go to the answer.</summary>
public sealed class PackageRefusedException(ModDetection detected) : Exception(detected.Message)
{
    public ModDetection Detected { get; } = detected;
    public string Code => Detected.Refusal ?? "unknown";
}

/// <summary>Tells mod packages apart for the upload (kiln-manage library::detect's rules, read from the archive's entry
/// names and its manifests, without unpacking it). Only a Kiln mod for the server and a Kiln runtime bundle can be staged:
/// Kiln.Admin's staged updates place kiln/mods folders and Kiln itself (docs/kiln/staged-updates.md, "Limits"). Every
/// other kind is told apart so the refusal can say what it is, where it would go and how to install it.</summary>
public static class ModKinds
{
    public const string KilnManifest = "kiln.mod.json", RuntimeManifest = "kiln-runtime.json", NativeManifest = "native.json",
        EngineManifest = "mod.json", ModpackManifest = "kiln-modpack.json", XhlIni = "native-plugin.ini";

    /// <summary>Exports a DLL is told apart by (kiln-manage pe.rs).</summary>
    public const string PluginExport = "kiln_plugin_main", EmfExport = "emf_mod_load", Dinput8Export = "DirectInput8Create";

    /// <summary>The largest DLL whose exports are read (a bigger one is "a DLL" without them).</summary>
    public const int MaxPeBytes = 64 << 20;

    private const string HowElse = "Install it with the Kiln Launcher (Servers, your server, Mods), or copy it there yourself while the server is stopped.";

    /// <summary>Whether an archive file name at the top is one of the manifests this tells apart (so no wrapping folder
    /// is removed).</summary>
    public static bool IsMarker(string name) =>
        name.Equals(KilnManifest, StringComparison.OrdinalIgnoreCase) || name.Equals(RuntimeManifest, StringComparison.OrdinalIgnoreCase) ||
        name.Equals(NativeManifest, StringComparison.OrdinalIgnoreCase) || name.Equals(EngineManifest, StringComparison.OrdinalIgnoreCase) ||
        name.Equals(ModpackManifest, StringComparison.OrdinalIgnoreCase) || name.Equals(XhlIni, StringComparison.OrdinalIgnoreCase) ||
        name.Equals("flame.json", StringComparison.OrdinalIgnoreCase) || name.Equals("pack.toml", StringComparison.OrdinalIgnoreCase) ||
        name.Equals("init.lua", StringComparison.OrdinalIgnoreCase) || name.Equals("shroudtopia.json", StringComparison.OrdinalIgnoreCase);

    /// <summary>A package's files (paths after its wrapping folder) told apart. <paramref name="manifest"/> reads one of
    /// them as a JSON object (null when it is not one); <paramref name="bytes"/> reads a file's first bytes (a DLL's
    /// exports), at most <see cref="MaxPeBytes"/>.</summary>
    public static ModDetection Detect(IReadOnlyList<string> files, Func<string, JsonObject?> manifest, Func<string, byte[]?> bytes)
    {
        var top = files.Where(f => !f.Contains('/')).ToList();
        string? Top(string name) => top.FirstOrDefault(f => f.Equals(name, StringComparison.OrdinalIgnoreCase));
        bool Has(string path) => files.Any(f => f.Equals(path, StringComparison.OrdinalIgnoreCase));

        if (Top(RuntimeManifest) is { } rt)
        {
            var m = manifest(rt);
            return new ModDetection
            {
                Kind = "kiln", What = "a Kiln runtime bundle (kiln-runtime.json)", Name = "Kiln", Version = Text(m, "version", 64), Target = "the server folder (Kiln itself)",
            };
        }
        if (Top(ModpackManifest) is not null)
            return Refused("modpack", "a server modpack (kiln-modpack.json)", null, null,
                "A modpack is a list of mods, not a mod: the Kiln Launcher installs modpacks (Servers, your server, Mods). Here, add each mod's own zip.");
        if (Top(KilnManifest) is { } km) return KilnMod(manifest(km));
        if (Top(NativeManifest) is { } nm) return Native(manifest(nm));
        var mj = Top(EngineManifest) is { } mp ? manifest(mp) : null;
        var hasLua = Has("src/mod.lua") || Has("mod.lua") || files.Any(f => f.StartsWith("src/", StringComparison.OrdinalIgnoreCase) && f.EndsWith(".lua", StringComparison.OrdinalIgnoreCase));
        if (mj is not null)
        {
            var id = Text(mj, "id", 64);
            var name = Text(mj, "name", 128) ?? id;
            var version = Text(mj, "version", 64);
            // EMF: mod.json gives an EMF API version (a whole number) and its DLL (or a main .lua script)
            if (mj["emf"] is JsonValue emf && emf.TryGetValue<double>(out var api) && api == Math.Floor(api))
            {
                var dll = Text(mj, "dll", 128) ?? (id is null ? null : id + ".dll");
                var main = Text(mj, "main", 128);
                if ((dll is not null && Has(dll)) || (main is not null && main.EndsWith(".lua", StringComparison.OrdinalIgnoreCase) && Has(main)))
                    return Engine("emf", $"an EMF mod (mod.json, EMF API {api})", id, name, version, $"emf/mods/{id ?? "<its id>"}", "EMF mods");
            }
            // ShroudForge or EML (they share capabilities; only ShroudForge's own metadata tells them apart)
            var schema = Text(mj, "$schema", 512);
            var sfSchema = schema?.Contains("shroudforge", StringComparison.OrdinalIgnoreCase) == true;
            var extended = Top("extended.mod.json") is { } ext ? manifest(ext) : null;
            var emlLauncher = Text(extended, "launcher", 32)?.Equals("EML", StringComparison.OrdinalIgnoreCase) == true;
            var sfOwn = extended is not null ? !emlLauncher : sfSchema;
            if (id is not null && name is not null && version is not null && mj["dll"] is null && mj["main"] is null)
            {
                if (sfOwn || (Top("extended.mod.json") is not null && !hasLua))
                    return Engine("shroudforge", "a ShroudForge package (mod.json with ShroudForge's own metadata)", id, name, version,
                        "the ShroudForge mods folder (Kiln runs ShroudForge mods itself)", "ShroudForge packages");
                if (hasLua)
                    return Engine("eml", "an EML mod (mod.json and src/mod.lua)", id, name, version, "kiln/eml/mods/<its folder>", "EML mods");
            }
        }
        if (Top(XhlIni) is not null && !hasLua)
            return Refused("not_stageable", "an XHL companion (native-plugin.ini) for XHL-Core", null, null,
                "XHL-Core loads it from the game's mods folder, and XHL-Core is installed on its own: add it with the Kiln Launcher (import it into the Library, then a profile for this server), with XHL-Core installed. The panel does not place XHL companions.",
                "mods/<its folder>", kind: "xhl");
        if (Top("flame.json") is not null) return Engine("engine", "a Flame mod (flame.json: Creative Mode)", null, null, null, "mods/<its folder>", "Flame mods");
        if (Top("pack.toml") is not null) return Engine("engine", "an Enshwick pack (pack.toml)", null, null, null, "mods/<its folder>", "Enshwick packs");
        if (Top("init.lua") is not null) return Engine("engine", "a Shrouded Engine Tweaks mod (init.lua)", null, null, null, "shrouded_engine_tweaks/mods/<its folder>", "Shrouded Engine Tweaks mods");
        if (Top("shroudtopia.json") is not null) return Engine("engine", "a Shroudtopia setup (shroudtopia.json)", null, null, null, "mods/<its folder>", "Shroudtopia mods");
        if (mj is not null || hasLua)
            return Refused("unknown", "a package whose mod.json the panel does not recognise", null, null,
                "Its mod.json is not a Kiln, EMF, EML or ShroudForge manifest Kiln can read. Check that this is the mod's own download.");

        // several mods in one zip (a folder of mod folders)
        var mods = files.Where(f => f.Contains('/') && f.Count(c => c == '/') <= 3 && IsMarker(f[(f.LastIndexOf('/') + 1)..]))
            .Select(f => f[..f.LastIndexOf('/')]).Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(f => f[(f.LastIndexOf('/') + 1)..]).Order(StringComparer.OrdinalIgnoreCase).ToList();
        if (mods.Count >= 2)
            return Refused("several", $"a zip with {mods.Count} mods in it ({string.Join(", ", mods.Take(8))}{(mods.Count > 8 ? ", ..." : "")})", null, null,
                "Add one mod at a time: zip each mod's own folder (the one with its kiln.mod.json), or drop each mod's download on its own.");

        // 0.3.0: a .kiln package with other files beside it (a zip that holds only the .kiln is read as that package)
        if (top.FirstOrDefault(f => f.EndsWith(".kiln", StringComparison.OrdinalIgnoreCase)) is { } kiln)
            return Refused("unknown", $"a zip with a .kiln package ({kiln}) and other files", null, null,
                "Add the .kiln file on its own, or a zip that holds only it.");
        if (top.FirstOrDefault(f => f.EndsWith(".asi", StringComparison.OrdinalIgnoreCase)) is { } asi)
            return Refused("not_stageable", $"an .asi plugin for Ultimate ASI Loader ({asi})", null, null,
                "Kiln places .asi plugins next to the game, for the game client; a dedicated server does not load them.", kind: "asi");
        var dlls = top.Where(f => f.EndsWith(".dll", StringComparison.OrdinalIgnoreCase)).Order(StringComparer.OrdinalIgnoreCase).ToList();
        if (dlls.Count > 0)
        {
            ModDetection? best = null;
            foreach (var d in dlls)
            {
                var found = Dll(d, bytes(d));
                if (found.Kind is "plugin" or "emf" or "loader") return found;
                best ??= found;
            }
            return best!;
        }
        return Refused("unknown", "a zip with no mod in it that the panel recognises", null, null,
            $"There is no {KilnManifest} at the top of the zip (or in its one top folder). Zip the mod's own folder, the one with its {KilnManifest}.");
    }

    /// <summary>One DLL told apart by its exports (kiln-manage library::detect_dll); <paramref name="bytes"/> null when it
    /// is too large to read.</summary>
    public static ModDetection Dll(string fileName, byte[]? bytes)
    {
        var file = Path.GetFileName(fileName);
        var stem = Path.GetFileNameWithoutExtension(file);
        if (bytes is null)
            return Engine("native", $"a DLL ({file})", stem, file, null, $"kiln/native/{stem}", "native mods");
        var pe = PeExports.Read(bytes);
        if (pe.KilnProxy)
            return Refused("kiln_loader", $"Kiln's own loader ({file})", stem, file,
                "It comes with Kiln: update Kiln itself (a Kiln runtime bundle) instead.", kind: "loader");
        if (!pe.Dll64) return Refused("unknown", $"{file}, which is not a 64-bit Windows DLL", stem, file, "Enshrouded's server loads 64-bit Windows DLLs only.");
        bool Has(string e) => pe.Exports.Contains(e, StringComparer.Ordinal);
        if (Has(PluginExport)) return Engine("plugin", $"a Kiln plugin ({file}, exports {PluginExport})", stem, file, null, $"kiln/plugins/{file}", "Kiln plugins");
        if (Has(EmfExport)) return Engine("emf", $"an EMF mod DLL ({file}, exports {EmfExport})", stem, file, null, $"emf/mods/{stem}", "EMF mods");
        if (Has(Dinput8Export))
            return Refused("not_stageable", $"a loader under a proxy name ({file}, exports {Dinput8Export})", stem, file,
                "Kiln is the server's loader (its dinput8.dll); another loader can't replace it from the panel. The Kiln Launcher chain-loads other loaders when it installs Kiln.", kind: "loader");
        return Engine("native", $"a DLL mod ({file})", stem, file, null, $"kiln/native/{stem}", "native mods");
    }

    /// <summary>A file that is neither a zip nor a DLL, told apart by its name (kiln-manage engines::detect_file).</summary>
    public static ModDetection Other(string fileName)
    {
        var file = Path.GetFileName(fileName);
        var ext = Path.GetExtension(file).ToLowerInvariant();
        return ext switch
        {
            ".asi" => Refused("not_stageable", $"an .asi plugin for Ultimate ASI Loader ({file})", null, file,
                "Kiln places .asi plugins next to the game, for the game client; a dedicated server does not load them.", kind: "asi"),
            ".kfc" => Refused("not_stageable", $"a patched game data file ({file})", null, file, "It replaces one of the game's files; Kiln can't apply patched game files yet.", kind: "data"),
            ".ksd" => Refused("not_stageable", $"a save file ({file})", null, file, "Saves are not mods: the Saves page restores backups.", kind: "save"),
            ".json" => Refused("unknown", $"a lone .json file ({file})", null, file,
                $"A mod is a folder: zip the mod's folder (with its {KilnManifest}) and add the zip."),
            ".7z" or ".rar" => Refused("unknown", $"a {ext[1..]} archive ({file})", null, file, "The panel reads zip archives only: unpack it and zip the mod's folder."),
            _ => Refused("unknown", $"{file}, which is not a zip archive or a DLL", null, file, "Add a mod's zip (the folder with its kiln.mod.json, zipped)."),
        };
    }

    private static ModDetection KilnMod(JsonObject? m)
    {
        if (m is null) throw new ArchiveRefusedException($"{KilnManifest} is not a JSON object");
        var id = Text(m, "id", 64);
        if (id is null || !PackageArchive.IdRe().IsMatch(id)) throw new ArchiveRefusedException($"{KilnManifest}: id is missing or not a mod id");
        var version = Text(m, "version", 64) ?? throw new ArchiveRefusedException($"{KilnManifest} has no version");
        var name = Text(m, "name", 128) ?? id;
        var side = m["side"] is null ? "server" : Text(m, "side", 16);
        if (side is not ("server" or "client" or "both")) throw new ArchiveRefusedException($"{KilnManifest}: side must be server, client or both");
        var clients = m["clients"] is null ? side == "server" ? "none" : "mod" : Text(m, "clients", 16);
        if (clients is not ("none" or "kiln" or "mod")) throw new ArchiveRefusedException($"{KilnManifest}: clients must be none, kiln or mod");
        var what = $"a Kiln mod ({KilnManifest}, side {side})";
        if (side == "client")
            return new ModDetection
            {
                Kind = "kiln-mod", What = what, Id = id, Name = name, Version = version, Side = side, Clients = clients, Refusal = "client_only",
                Message = $"{name} {version} is a client-only mod ({KilnManifest} says \"side\": \"client\"): it runs in each player's game, never on the server. Players add it to their own game with the Kiln Launcher (Add mods).",
            };
        var d = new ModDetection { Kind = "kiln-mod", What = what, Id = id, Name = name, Version = version, Side = side, Clients = clients, Target = $"kiln/mods/{id}" };
        d.Notes.Add(clients switch
        {
            "mod" => $"Players need it too: everyone who joins must have {name} {version} in their own game ({KilnManifest} says \"clients\": \"mod\"); they add it with the Kiln Launcher.",
            "kiln" => $"Players who join need Kiln in their game (\"clients\": \"kiln\"), not this mod.",
            _ => "Players need nothing for it: it runs on the server only.",
        });
        return d;
    }

    private static ModDetection Native(JsonObject? m)
    {
        var id = Text(m, "id", 64);
        var name = Text(m, "name", 128) ?? id;
        var side = m?["side"] is null ? "client" : Text(m, "side", 16);
        var clients = m?["clients"] is null ? side == "server" ? "none" : "mod" : Text(m, "clients", 16);
        if (side == "client")
            return new ModDetection
            {
                Kind = "native", What = $"a native mod ({NativeManifest}, side client)", Id = id, Name = name, Version = Text(m, "version", 64), Side = side, Clients = clients,
                Refusal = "client_only",
                Message = $"{name ?? "This native mod"} is for the game client ({NativeManifest} says \"side\": \"client\", or says no side): it runs in each player's game, never on the server. Players add it to their own game with the Kiln Launcher (Add mods).",
            };
        var d = Engine("native", $"a native mod ({NativeManifest}, side {side})", id, name, Text(m, "version", 64), $"kiln/native/{id ?? "<its id>"}", "native mods");
        return d with { Side = side, Clients = clients };
    }

    private static ModDetection Engine(string kind, string what, string? id, string? name, string? version, string target, string plural) =>
        Refused("not_stageable", what, id, name,
            $"On a server it goes in {target}. The panel installs Kiln mods (kiln/mods) through Kiln's staged updates, and {plural} are not staged that way yet. {HowElse}",
            target, kind, version);

    private static ModDetection Refused(string code, string what, string? id, string? name, string message, string? target = null, string? kind = null, string? version = null) => new()
    {
        Kind = kind ?? (code == "several" ? "several" : code == "modpack" ? "modpack" : "unknown"), What = what, Id = id, Name = name, Version = version,
        Target = target, Refusal = code, Message = $"This is {what}. {message}",
    };

    private static string? Text(JsonObject? o, string name, int max) =>
        o?[name] is JsonValue v && v.TryGetValue<string>(out var s) && s.Length is > 0 && s.Length <= max && !s.Any(char.IsControl) ? s : null;
}

/// <summary>A PE file's export names, read without loading it (bounds checked at every step; anything odd reads as no
/// exports). Only what <see cref="ModKinds.Dll"/> needs: is it a 64-bit DLL, what does it export, does it carry Kiln's
/// proxy marker.</summary>
public static class PeExports
{
    public const int MaxNames = 8192, MaxName = 256;

    public readonly record struct Info(bool Dll64, IReadOnlyList<string> Exports, bool KilnProxy);

    public static Info Read(ReadOnlySpan<byte> b)
    {
        if (b.Length < 0x40 || b[0] != (byte)'M' || b[1] != (byte)'Z') return new(false, [], false);
        var kiln = b.IndexOf("KilnProxy/"u8) >= 0;
        var pe = BinaryPrimitives.ReadInt32LittleEndian(b[0x3C..]);
        if (pe < 0x40 || pe > b.Length - 24 || BinaryPrimitives.ReadUInt32LittleEndian(b[pe..]) != 0x00004550) return new(false, [], kiln);
        var machine = BinaryPrimitives.ReadUInt16LittleEndian(b[(pe + 4)..]);
        int sections = BinaryPrimitives.ReadUInt16LittleEndian(b[(pe + 6)..]);
        int optSize = BinaryPrimitives.ReadUInt16LittleEndian(b[(pe + 20)..]);
        var flags = BinaryPrimitives.ReadUInt16LittleEndian(b[(pe + 22)..]);
        var opt = pe + 24;
        if (optSize < 112 + 8 || opt + optSize > b.Length) return new(false, [], kiln);
        var magic = BinaryPrimitives.ReadUInt16LittleEndian(b[opt..]);
        var dll64 = magic == 0x20B && machine == 0x8664 && (flags & 0x2000) != 0;
        if (magic != 0x20B) return new(false, [], kiln);
        var dirs = BinaryPrimitives.ReadUInt32LittleEndian(b[(opt + 108)..]);
        if (dirs < 1) return new(dll64, [], kiln);
        var expRva = BinaryPrimitives.ReadUInt32LittleEndian(b[(opt + 112)..]);
        var table = opt + optSize;
        if (sections > 96 || table + sections * 40L > b.Length) return new(dll64, [], kiln);
        static long Offset(ReadOnlySpan<byte> b, int table, int sections, uint rva)
        {
            for (var i = 0; i < sections; i++)
            {
                var s = table + i * 40;
                var size = Math.Max(BinaryPrimitives.ReadUInt32LittleEndian(b[(s + 8)..]), BinaryPrimitives.ReadUInt32LittleEndian(b[(s + 16)..]));
                var va = BinaryPrimitives.ReadUInt32LittleEndian(b[(s + 12)..]);
                var raw = BinaryPrimitives.ReadUInt32LittleEndian(b[(s + 20)..]);
                if (rva >= va && rva < (long)va + size) return raw + (long)(rva - va);
            }
            return -1;
        }
        var e = Offset(b, table, sections, expRva);
        if (expRva == 0 || e < 0 || e + 40 > b.Length) return new(dll64, [], kiln);
        var count = Math.Min(BinaryPrimitives.ReadUInt32LittleEndian(b[(int)(e + 24)..]), (uint)MaxNames);
        var names = Offset(b, table, sections, BinaryPrimitives.ReadUInt32LittleEndian(b[(int)(e + 32)..]));
        var list = new List<string>();
        for (var i = 0; i < count && names >= 0 && names + i * 4L + 4 <= b.Length; i++)
        {
            var at = Offset(b, table, sections, BinaryPrimitives.ReadUInt32LittleEndian(b[(int)(names + i * 4)..]));
            if (at < 0 || at >= b.Length) continue;
            var span = b[(int)at..];
            var end = span[..Math.Min(span.Length, MaxName)].IndexOf((byte)0);
            if (end > 0) list.Add(Encoding.ASCII.GetString(span[..end]));
        }
        return new(dll64, list, kiln);
    }
}
