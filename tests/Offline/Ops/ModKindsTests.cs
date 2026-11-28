// SPDX-License-Identifier: MIT
using System.Buffers.Binary;
using System.Text;
using Kilnwarden.Ops;

namespace Kilnwarden.Offline.Ops;

/// <summary>A minimal 64-bit Windows DLL (or not) with the given export names, for <see cref="PeExports"/>: DOS header, PE
/// header, one section holding the export directory, its names table and the names.</summary>
public static class FakePe
{
    public static byte[] Dll(string[] exports, bool dll64 = true, string? extra = null)
    {
        var b = new byte[0x800];
        b[0] = (byte)'M';
        b[1] = (byte)'Z';
        BinaryPrimitives.WriteInt32LittleEndian(b.AsSpan(0x3C), 0x40);
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(0x40), 0x00004550);
        const int pe = 0x40, opt = pe + 24, optSize = 240;
        BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(pe + 4), dll64 ? (ushort)0x8664 : (ushort)0x14C);
        BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(pe + 6), 1);
        BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(pe + 20), optSize);
        BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(pe + 22), 0x2022);
        BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(opt), dll64 ? (ushort)0x20B : (ushort)0x10B);
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(opt + 108), 16);
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(opt + 112), 0x1000);  // export directory RVA
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(opt + 116), 0x200);
        var sec = opt + optSize;
        Encoding.ASCII.GetBytes(".edata").CopyTo(b, sec);
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(sec + 8), 0x400);   // virtual size
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(sec + 12), 0x1000); // virtual address
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(sec + 16), 0x400);  // raw size
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(sec + 20), 0x400);  // raw pointer
        const int dir = 0x400;  // file offset of RVA 0x1000
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(dir + 24), (uint)exports.Length);
        BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(dir + 32), 0x1000 + 40);  // names table right after the directory
        var name = 40 + exports.Length * 4;
        for (var i = 0; i < exports.Length; i++)
        {
            BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(dir + 40 + i * 4), (uint)(0x1000 + name));
            Encoding.ASCII.GetBytes(exports[i]).CopyTo(b, dir + name);
            name += exports[i].Length + 1;
        }
        if (extra is not null) Encoding.ASCII.GetBytes(extra).CopyTo(b, 0x700);
        return b;
    }
}

/// <summary>Kind detection for the upload (ModKinds, PackageArchive.Inspect): what each kind of package is, where it would
/// go on a server, and that only a Kiln mod for the server and Kiln itself are staged (docs: DESIGN §5 Mods).</summary>
public class ModKindsTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("kwa-kinds-").FullName;

    public void Dispose() => Directory.Delete(_dir, true);

    private string Zip(byte[] bytes)
    {
        var p = Path.Combine(_dir, Guid.NewGuid().ToString("n") + ".zip");
        File.WriteAllBytes(p, bytes);
        return p;
    }

    private ModDetection Refused(byte[] zip, string code)
    {
        var e = Assert.Throws<PackageRefusedException>(() => PackageArchive.Inspect(Zip(zip), ArchiveLimits.Default));
        Assert.Equal(code, e.Code);
        Assert.False(e.Detected.Installable);
        Assert.False(string.IsNullOrEmpty(e.Message));
        if (code != "client_only") Assert.StartsWith("This is ", e.Message, StringComparison.Ordinal);
        return e.Detected;
    }

    [Fact]
    public void A_kiln_mod_for_the_server_is_staged_and_says_what_players_need()
    {
        var both = PackageArchive.Inspect(Zip(Zips.Make(("cool/kiln.mod.json", "{\"id\":\"cool\",\"version\":\"1.0.0\",\"name\":\"Cool\",\"side\":\"both\",\"clients\":\"mod\"}"),
            ("cool/Cool.dll", "x"))), ArchiveLimits.Default);
        var d = both.Detected!;
        Assert.Equal(("kiln-mod", "both", "mod", "kiln/mods/cool", true), (d.Kind, d.Side, d.Clients, d.Target, d.Installable));
        Assert.Contains("Players need it too", Assert.Single(d.Notes), StringComparison.Ordinal);
        // no side: a server mod, and players need nothing
        var server = PackageArchive.Inspect(Zip(Zips.Make(("kiln.mod.json", Zips.Mod()))), ArchiveLimits.Default).Detected!;
        Assert.Equal(("server", "none"), (server.Side, server.Clients));
        Assert.Contains("server only", Assert.Single(server.Notes), StringComparison.Ordinal);
        var kiln = PackageArchive.Inspect(Zip(Zips.Make(("kiln.mod.json", "{\"id\":\"k\",\"version\":\"1\",\"side\":\"server\",\"clients\":\"kiln\"}"))), ArchiveLimits.Default).Detected!;
        Assert.Contains("need Kiln in their game", Assert.Single(kiln.Notes), StringComparison.Ordinal);
        // a bad side or clients is a broken manifest
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("kiln.mod.json", "{\"id\":\"k\",\"version\":\"1\",\"side\":\"everywhere\"}"))), ArchiveLimits.Default));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("kiln.mod.json", "{\"id\":\"k\",\"version\":\"1\",\"clients\":\"all\"}"))), ArchiveLimits.Default));
    }

    [Fact]
    public void A_client_only_mod_is_refused_with_the_reason()
    {
        var d = Refused(Zips.Make(("kiln.mod.json", "{\"id\":\"hud\",\"version\":\"2.0\",\"name\":\"Better HUD\",\"side\":\"client\"}")), "client_only");
        Assert.Equal(("kiln-mod", "hud", "client"), (d.Kind, d.Id, d.Side));
        Assert.Contains("Better HUD 2.0 is a client-only mod", d.Message, StringComparison.Ordinal);
        Assert.Contains("each player's game", d.Message, StringComparison.Ordinal);
        // a native mod without a side is a client mod too (native.json's default)
        var n = Refused(Zips.Make(("native.json", "{\"id\":\"fps\",\"version\":\"1\",\"dlls\":[\"fps.dll\"]}"), ("fps.dll", "x")), "client_only");
        Assert.Equal("native", n.Kind);
    }

    [Fact]
    public void Other_kinds_say_where_they_go_and_how_to_install_them()
    {
        var native = Refused(Zips.Make(("native.json", "{\"id\":\"srv-native\",\"version\":\"1\",\"side\":\"server\",\"dlls\":[\"a.dll\"]}"), ("a.dll", "x")), "not_stageable");
        Assert.Equal(("native", "kiln/native/srv-native"), (native.Kind, native.Target));
        Assert.Contains("Kiln Launcher", native.Message, StringComparison.Ordinal);
        var emf = Refused(Zips.Make(("Beasts/mod.json", "{\"id\":\"beasts\",\"name\":\"Beasts\",\"version\":\"1.0\",\"emf\":1}"), ("Beasts/beasts.dll", "x")), "not_stageable");
        Assert.Equal(("emf", "emf/mods/beasts"), (emf.Kind, emf.Target));
        var emfLua = Refused(Zips.Make(("mod.json", "{\"id\":\"bounty\",\"version\":\"1\",\"main\":\"main.lua\",\"emf\":2}"), ("main.lua", "-- x")), "not_stageable");
        Assert.Equal("emf", emfLua.Kind);
        var eml = Refused(Zips.Make(("Hoard/mod.json", "{\"id\":\"hoard\",\"name\":\"Hoarders Helper\",\"version\":\"1.2\"}"), ("Hoard/src/mod.lua", "-- x")), "not_stageable");
        Assert.Equal(("eml", "kiln/eml/mods/<its folder>"), (eml.Kind, eml.Target));
        var sf = Refused(Zips.Make(("mod.json", "{\"id\":\"sfm\",\"name\":\"SF\",\"version\":\"1\"}"), ("extended.mod.json", "{\"launcher\":\"ShroudForge\"}")), "not_stageable");
        Assert.Equal("shroudforge", sf.Kind);
        var sfAsEml = Refused(Zips.Make(("mod.json", "{\"id\":\"old\",\"name\":\"Old\",\"version\":\"1\"}"), ("extended.mod.json", "{\"launcher\":\"EML\"}"), ("src/mod.lua", "-- x")), "not_stageable");
        Assert.Equal("eml", sfAsEml.Kind);
        var xhl = Refused(Zips.Make(("Plugin/native-plugin.ini", "[plugin]\ndll=x.dll"), ("Plugin/x.dll", "x")), "not_stageable");
        Assert.Equal("xhl", xhl.Kind);
        Assert.Contains("XHL-Core", xhl.Message, StringComparison.Ordinal);
        Assert.Equal("modpack", Refused(Zips.Make(("kiln-modpack.json", "{}")), "modpack").Kind);
        var several = Refused(Zips.Make(("a/kiln.mod.json", Zips.Mod("a")), ("b/kiln.mod.json", Zips.Mod("b")), ("readme.txt", "hi")), "several");
        Assert.Contains("a, b", several.What, StringComparison.Ordinal);
        Assert.Equal("asi", Refused(Zips.Make(("Scripts.asi", "x")), "not_stageable").Kind);
        Assert.Equal("engine", Refused(Zips.Make(("flame.json", "{}"), ("Flame.dll", "x")), "not_stageable").Kind);
        // a mod.json nobody can read: not a kind at all
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("mod.json", "{\"hello\":1}"))), ArchiveLimits.Default));
    }

    [Fact]
    public void A_package_laid_out_from_the_server_folder_is_its_mod_folder()
    {
        foreach (var root in new[] { "", "Cool Mod 1.2/" })
        {
            var zip = Zip(Zips.Make(($"{root}kiln/mods/cool-mod/kiln.mod.json", Zips.Mod()), ($"{root}kiln/mods/cool-mod/Cool.dll", "x"), ($"{root}kiln/", ""), ($"{root}kiln/mods/", "")));
            var info = PackageArchive.Inspect(zip, ArchiveLimits.Default);
            Assert.Equal(($"{root}kiln/mods/cool-mod/", "cool-mod"), (info.Prefix, info.Id));
            Assert.Equal(["Cool.dll", "kiln.mod.json"], info.Files.Select(f => f.Path));
            var files = PackageArchive.Extract(zip, Path.Combine(_dir, "out-" + root.Length), ArchiveLimits.Default);
            Assert.Equal(["Cool.dll", "kiln.mod.json"], files.Select(f => f.Path));
        }
        // two folders under kiln/mods: no single mod folder
        Refused(Zips.Make(("kiln/mods/a/kiln.mod.json", Zips.Mod("a")), ("kiln/mods/b/kiln.mod.json", Zips.Mod("b"))), "several");
    }

    [Fact]
    public void One_mod_folder_next_to_a_readme_is_that_mod_and_the_rest_stays_out()
    {
        var zip = Zip(Zips.Make(("README.txt", "read me"), ("preview.png", "png"), ("Cool Mod/kiln.mod.json", Zips.Mod()), ("Cool Mod/Cool.dll", "x"), ("Cool Mod/", "")));
        var info = PackageArchive.Inspect(zip, ArchiveLimits.Default);
        Assert.Equal(("Cool Mod/", "cool-mod"), (info.Prefix, info.Id));
        Assert.Equal(["README.txt", "preview.png"], info.LeftOut!);
        Assert.Equal(["Cool.dll", "kiln.mod.json"], info.Files.Select(f => f.Path));
        Assert.Equal(["Cool.dll", "kiln.mod.json"], PackageArchive.Extract(zip, Path.Combine(_dir, "loose"), ArchiveLimits.Default).Select(f => f.Path));
        Assert.False(File.Exists(Path.Combine(_dir, "loose", "README.txt")));
        // a loose file is still checked like every entry
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("../README.txt", "x"), ("Cool Mod/kiln.mod.json", Zips.Mod()))), ArchiveLimits.Default));
        // two folders next to each other: not one mod
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("Cool Mod/kiln.mod.json", Zips.Mod()), ("docs/a.md", "x"))), ArchiveLimits.Default));
    }

    [Fact]
    public void Dlls_are_told_apart_by_their_exports()
    {
        Assert.Equal(["kiln_plugin_main", "other"], PeExports.Read(FakePe.Dll(["kiln_plugin_main", "other"])).Exports);
        Assert.True(PeExports.Read(FakePe.Dll([])).Dll64);
        Assert.False(PeExports.Read(FakePe.Dll(["x"], dll64: false)).Dll64);
        Assert.Empty(PeExports.Read("MZ"u8.ToArray()).Exports);
        Assert.Empty(PeExports.Read(new byte[100]).Exports);
        var plugin = ModKinds.Dll("CoolPlugin.dll", FakePe.Dll(["kiln_plugin_main"]));
        Assert.Equal(("plugin", "kiln/plugins/CoolPlugin.dll", "not_stageable"), (plugin.Kind, plugin.Target, plugin.Refusal));
        var emf = ModKinds.Dll("beasts.dll", FakePe.Dll(["emf_mod_load"]));
        Assert.Equal(("emf", "emf/mods/beasts"), (emf.Kind, emf.Target));
        var plain = ModKinds.Dll("speed.dll", FakePe.Dll(["DllMain2"]));
        Assert.Equal(("native", "kiln/native/speed"), (plain.Kind, plain.Target));
        Assert.Equal("loader", ModKinds.Dll("dinput8.dll", FakePe.Dll(["DirectInput8Create"])).Kind);
        var kiln = ModKinds.Dll("dinput8.dll", FakePe.Dll(["DirectInput8Create"], extra: "KilnProxy/3 0.2.0"));
        Assert.Equal(("loader", "kiln_loader"), (kiln.Kind, kiln.Refusal));
        Assert.Equal("unknown", ModKinds.Dll("old.dll", FakePe.Dll(["x"], dll64: false)).Refusal);
        Assert.Equal("native", ModKinds.Dll("huge.dll", null).Kind);
        // in a zip: the DLL that says what the package is
        var zip = Refused(Zips.Make(("Pack/readme.txt", "hi"u8.ToArray(), 0), ("Pack/helper.dll", FakePe.Dll(["x"]), 0), ("Pack/plugin.dll", FakePe.Dll(["kiln_plugin_main"]), 0)), "not_stageable");
        Assert.Equal("plugin", zip.Kind);
        // other single files
        Assert.Equal(("asi", "not_stageable"), (ModKinds.Other("x.asi").Kind, ModKinds.Other("x.asi").Refusal));
        Assert.Equal("unknown", ModKinds.Other("kiln.mod.json").Refusal);
        Assert.Equal("unknown", ModKinds.Other("mod.rar").Refusal);
    }

    [Fact]
    public void Odd_pe_files_never_throw()
    {
        var rnd = new Random(31);
        var good = FakePe.Dll(["kiln_plugin_main", "a", "b"]);
        for (var i = 0; i < 2000; i++)
        {
            var b = (byte[])good.Clone();
            for (var k = 0; k < 8; k++) b[rnd.Next(b.Length)] = (byte)rnd.Next(256);
            var cut = b[..rnd.Next(b.Length)];
            _ = PeExports.Read(b);
            _ = PeExports.Read(cut);
        }
    }
}
