// SPDX-License-Identifier: MIT
using System.Net;
using System.Text;
using Kilnwarden.Ops;

namespace Kilnwarden.Offline.Ops;

public class PackageTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("kwa-pkg-").FullName;

    public void Dispose() => Directory.Delete(_dir, true);

    private string Zip(byte[] bytes)
    {
        var p = Path.Combine(_dir, Guid.NewGuid().ToString("n") + ".zip");
        File.WriteAllBytes(p, bytes);
        return p;
    }

    [Fact]
    public void A_mod_in_a_top_folder_is_read_and_unpacked_with_hashes()
    {
        var zip = Zip(Zips.Make(("cool-mod/kiln.mod.json", Zips.Mod()), ("cool-mod/Cool.dll", "MZ fake"), ("cool-mod/assets/a.txt", "a"), ("cool-mod/assets/", "")));
        var info = PackageArchive.Inspect(zip, ArchiveLimits.Default);
        Assert.Equal(("mod", "cool-mod", "1.2.0", "cool-mod/"), (info.Kind, info.Id, info.Version, info.Prefix));
        Assert.Equal(["Cool.dll", "assets/a.txt", "kiln.mod.json"], info.Files.Select(f => f.Path));
        var target = Path.Combine(_dir, "out");
        var files = PackageArchive.Extract(zip, target, ArchiveLimits.Default);
        Assert.Equal(3, files.Count);
        var a = files.Single(f => f.Path == "assets/a.txt");
        Assert.Equal(Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData("a"u8)), a.Sha256);
        Assert.Equal("a", File.ReadAllText(Path.Combine(target, "assets", "a.txt")));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Extract(zip, target, ArchiveLimits.Default)); // never into an existing folder
    }

    /// <summary>A .kiln package (kiln.mod.json at its top) and the release zip KilnPack writes beside it (that one
    /// file) are both read as the mod, and ExtractSinglePackage / CopyPackage stage the .kiln file intact while
    /// enforcing archive limits; no temp copy is left beside the zip afterwards.</summary>
    [Fact]
    public void A_kiln_package_and_a_zip_that_holds_only_one_are_read_as_the_mod()
    {
        var kiln = Zips.Make(("kiln.mod.json", Zips.Mod()), ("Cool.dll", "MZ fake"), ("web/", ""), ("web/index.html", "<!doctype html>"));
        var kilnSha = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(kiln));
        var barePath = Zip(kiln);
        var bare = PackageArchive.Inspect(barePath, ArchiveLimits.Default);
        Assert.Equal(("mod", "cool-mod", "1.2.0", "", null, null), (bare.Kind, bare.Id, bare.Version, bare.Prefix, bare.Package, bare.PackageEntry));

        var copiedDest = Path.Combine(_dir, "copied.kiln");
        var copied = PackageArchive.CopyPackage(barePath, copiedDest);
        Assert.Equal(("copied.kiln", kilnSha, (long)kiln.Length), copied);
        Assert.Equal(kiln, File.ReadAllBytes(copiedDest));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.CopyPackage(barePath, copiedDest)); // never overwrites

        var release = Zip(Zips.Make(("cool-mod-1.2.0.kiln", kiln, 0)));
        var info = PackageArchive.Inspect(release, ArchiveLimits.Default);
        Assert.Equal(("mod", "cool-mod", "1.2.0", "", "cool-mod-1.2.0.kiln", "cool-mod-1.2.0.kiln", kilnSha),
            (info.Kind, info.Id, info.Version, info.Prefix, info.Package, info.PackageEntry, info.PackageSha256));
        Assert.Equal(["Cool.dll", "kiln.mod.json", "web/index.html"], info.Files.Select(f => f.Path));

        // wrapper zip with uppercase .KILN inside a subdirectory
        var nestedRelease = Zip(Zips.Make(("release/COOL-MOD.KILN", kiln, 0)));
        var nestedInfo = PackageArchive.Inspect(nestedRelease, ArchiveLimits.Default);
        Assert.Equal(("COOL-MOD.KILN", "release/COOL-MOD.KILN", kilnSha), (nestedInfo.Package, nestedInfo.PackageEntry, nestedInfo.PackageSha256));
        var nestedDest = Path.Combine(_dir, "nested-staged.kiln");
        var nestedExtracted = PackageArchive.ExtractSinglePackage(nestedRelease, nestedInfo.PackageEntry!, nestedDest, ArchiveLimits.Default);
        Assert.Equal(("nested-staged.kiln", kilnSha, (long)kiln.Length), nestedExtracted);
        Assert.Equal(kiln, File.ReadAllBytes(nestedDest));

        var stagedPkg = Path.Combine(_dir, "staged-single.kiln");
        var extracted = PackageArchive.ExtractSinglePackage(release, info.PackageEntry!, stagedPkg, ArchiveLimits.Default);
        Assert.Equal(("staged-single.kiln", kilnSha, (long)kiln.Length), extracted);
        Assert.Equal(kiln, File.ReadAllBytes(stagedPkg));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.ExtractSinglePackage(release, info.PackageEntry!, stagedPkg, ArchiveLimits.Default));
        Assert.Equal(kiln, File.ReadAllBytes(stagedPkg)); // pre-existing file was not deleted on refusal
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.ExtractSinglePackage(release, "other.kiln", Path.Combine(_dir, "wrong.kiln"), ArchiveLimits.Default));
        Assert.False(File.Exists(Path.Combine(_dir, "wrong.kiln")));
        // symlink destination is refused without deleting the link or its target
        var realTarget = Path.Combine(_dir, "keep-me.bin");
        File.WriteAllBytes(realTarget, [9, 8, 7]);
        var destLink = Path.Combine(_dir, "dest-link.kiln");
        File.CreateSymbolicLink(destLink, realTarget);
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.ExtractSinglePackage(release, info.PackageEntry!, destLink, ArchiveLimits.Default));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.CopyPackage(barePath, destLink));
        Assert.Equal(new byte[] { 9, 8, 7 }, File.ReadAllBytes(realTarget));
        Assert.NotNull(new FileInfo(destLink).LinkTarget);
        // oversize .kiln entry inside wrapper zip is refused and leaves no output file
        var tooBig = Path.Combine(_dir, "too-big.kiln");
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.ExtractSinglePackage(release, info.PackageEntry!, tooBig, new ArchiveLimits(100, kiln.Length - 1, kiln.Length - 1)));
        Assert.False(File.Exists(tooBig));

        var target = Path.Combine(_dir, "out");
        var files = PackageArchive.Extract(release, target, ArchiveLimits.Default);
        Assert.Equal(["Cool.dll", "kiln.mod.json", "web/index.html"], files.Select(f => f.Path));
        Assert.Equal("<!doctype html>", File.ReadAllText(Path.Combine(target, "web", "index.html")));
        Assert.DoesNotContain(Directory.GetFiles(_dir), f => f.Contains(".kiln-", StringComparison.Ordinal));  // no copy left beside it

        // a .kiln with other files beside it is not guessed at
        var mixed = Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(
            Zip(Zips.Make(("cool-mod-1.2.0.kiln", kiln, 0), ("readme.txt", "hi"u8.ToArray(), 0))), ArchiveLimits.Default));
        Assert.Contains("Add the .kiln file on its own", mixed.Message, StringComparison.Ordinal);
        // and the package inside is checked like any archive
        var broken = Zip(Zips.Make(("cool-mod-1.2.0.kiln", "not a zip"u8.ToArray(), 0)));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(broken, ArchiveLimits.Default));
    }

    [Fact]
    public void A_kiln_bundle_is_recognised()
    {
        var info = PackageArchive.Inspect(Zip(Zips.Make(("kiln-runtime.json", "{\"version\": \"0.2.0-dev.30.10\"}"), ("dinput8.dll", "x"))), ArchiveLimits.Default);
        Assert.Equal(("kiln", "0.2.0-dev.30.10"), (info.Kind, info.Version));
    }

    [Fact]
    public void The_runtime_inventory_can_be_larger_than_a_mod_manifest()
    {
        // dev.32.17's shipped runtime has a 200,783-byte inventory (one hash per installed file).
        var inventory = "{\"version\":\"0.2.0-dev.32.17\"}".PadRight(200783);
        Assert.Equal("kiln", PackageArchive.Inspect(Zip(Zips.Make(("kiln-runtime.json", inventory))), ArchiveLimits.Default).Kind);
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("kiln.mod.json", Zips.Mod().PadRight(200783)))), ArchiveLimits.Default));
    }

    [Theory]
    [InlineData("../evil.dll")]
    [InlineData("/abs.dll")]
    [InlineData("a\\b.dll")]
    [InlineData("C:x.dll")]
    [InlineData("sub/CON.txt")]
    [InlineData("sub/trail.")]
    [InlineData("sub/PROGRA~1/x")]
    [InlineData("sub/a:b")]
    [InlineData("sub//x")]
    public void Bad_names_are_refused(string name)
    {
        var zip = Zip(Zips.Make(("kiln.mod.json", Zips.Mod()), (name, "x")));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(zip, ArchiveLimits.Default));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Extract(zip, Path.Combine(_dir, "o"), ArchiveLimits.Default));
        Assert.False(File.Exists(Path.Combine(_dir, "evil.dll")));
    }

    [Fact]
    public void Links_case_twins_file_folder_clashes_and_missing_manifests_are_refused()
    {
        var link = Zips.Make(("kiln.mod.json", Encoding.UTF8.GetBytes(Zips.Mod()), 0), ("link", Encoding.UTF8.GetBytes("/etc/passwd"), 0xA1FF));
        Assert.Contains("link", Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(link), ArchiveLimits.Default)).Message);
        var twins = Zips.Make(("kiln.mod.json", Zips.Mod()), ("A.dll", "1"), ("a.DLL", "2"));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(twins), ArchiveLimits.Default));
        var clash = Zips.Make(("kiln.mod.json", Zips.Mod()), ("x", "1"), ("x/y", "2"));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(clash), ArchiveLimits.Default));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("readme.txt", "hi"))), ArchiveLimits.Default));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Zips.Make(("kiln.mod.json", "{\"id\": \"../x\", \"version\": \"1\"}"))), ArchiveLimits.Default));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(Encoding.UTF8.GetBytes("not a zip")), ArchiveLimits.Default));
    }

    [Fact]
    public void Bombs_and_limits_are_refused_on_counted_bytes()
    {
        var bomb = Zips.Make(("kiln.mod.json", Encoding.UTF8.GetBytes(Zips.Mod()), 0), ("zeros.bin", new byte[8 << 20], 0));
        Assert.Contains("compressed more than", Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(bomb), ArchiveLimits.Default)).Message);
        var many = Zips.Make([("kiln.mod.json", Zips.Mod()), .. Enumerable.Range(0, 20).Select(i => ($"f{i}", "x"))]);
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(Zip(many), new ArchiveLimits(10, 1 << 20, 1 << 20)));
        var big = Zips.Make(("kiln.mod.json", Zips.Mod()), ("big", new string('x', 5000)));
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Extract(Zip(big), Path.Combine(_dir, "b"), new ArchiveLimits(100, 4000, 4000)));
    }

    [Fact]
    public void Url_policy()
    {
        string[] allowed = ["https://github.com", "https://dl.example.org:8443"];
        Assert.Null(UrlPolicy.Problem(new Uri("https://github.com/a/b/releases/download/v1/x.zip"), allowed));
        Assert.Null(UrlPolicy.Problem(new Uri("https://dl.example.org:8443/x.zip"), allowed));
        Assert.NotNull(UrlPolicy.Problem(new Uri("http://github.com/x.zip"), allowed));
        Assert.NotNull(UrlPolicy.Problem(new Uri("https://user:pw@github.com/x.zip"), allowed));
        Assert.NotNull(UrlPolicy.Problem(new Uri("https://github.com.evil.example/x.zip"), allowed));
        Assert.NotNull(UrlPolicy.Problem(new Uri("https://dl.example.org/x.zip"), allowed)); // port 443, not the allowed 8443
        Assert.Null(UrlPolicy.ParseOrigin("https://github.com/path"));
        Assert.Null(UrlPolicy.ParseOrigin("http://github.com"));
        foreach (var ip in new[] { "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::1", "224.0.0.1" })
            Assert.False(UrlPolicy.IsPublic(IPAddress.Parse(ip)), ip);
        foreach (var ip in new[] { "140.82.112.3", "8.8.8.8", "2606:4700::1111" })
            Assert.True(UrlPolicy.IsPublic(IPAddress.Parse(ip)), ip);
    }

    private sealed class Fake(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public readonly List<Uri> Asked = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Asked.Add(request.RequestUri!);
            return Task.FromResult(answer(request));
        }
    }

    private sealed class Unseekable(byte[] data) : MemoryStream(data)
    {
        public override bool CanSeek => false;
    }

    private static HttpResponseMessage Redirect(string to) => new(HttpStatusCode.Found) { Headers = { Location = new Uri(to, UriKind.RelativeOrAbsolute) } };

    [Fact]
    public async Task A_nonpublic_connection_is_a_policy_refusal_not_a_mirror_failure()
    {
        using var downloader = new HttpPackageDownloader();
        var why = await Assert.ThrowsAsync<DownloadRefusedException>(() => downloader.DownloadAsync(
            new Uri("https://127.0.0.1/"), Path.Combine(_dir, "never-created"), 100, ["https://127.0.0.1"], default));
        Assert.False(why.TransportFailure);
        Assert.Null(why.StatusCode);
    }

    [Fact]
    public async Task The_downloader_checks_every_redirect_and_counts_bytes()
    {
        string[] allowed = ["https://github.com", "https://objects.githubusercontent.com"];
        var file = () => Path.Combine(_dir, Guid.NewGuid().ToString("n"));
        // allowed redirect, then the bytes
        var ok = new Fake(r => r.RequestUri!.Host == "github.com" ? Redirect("https://objects.githubusercontent.com/x?token=secret")
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1, 2, 3]) });
        using (var d = new HttpPackageDownloader(ok))
        {
            var f = file();
            var final = await d.DownloadAsync(new Uri("https://github.com/a.zip"), f, 100, allowed, default);
            Assert.Equal("objects.githubusercontent.com", final.Host);
            Assert.Equal(3, new FileInfo(f).Length);
        }
        // a redirect to an origin that is not allowed (or to plain http) is never requested
        foreach (var to in new[] { "https://evil.example/x", "http://objects.githubusercontent.com/x", "https://169.254.169.254/latest" })
        {
            var bad = new Fake(r => r.RequestUri!.Host == "github.com" ? Redirect(to) : new HttpResponseMessage(HttpStatusCode.OK));
            using var d = new HttpPackageDownloader(bad);
            await Assert.ThrowsAsync<DownloadRefusedException>(() => d.DownloadAsync(new Uri("https://github.com/a.zip"), file(), 100, allowed, default));
            Assert.Single(bad.Asked);
        }
        // a loop
        var loop = new Fake(r => Redirect("https://github.com/again"));
        using (var d = new HttpPackageDownloader(loop))
            await Assert.ThrowsAsync<DownloadRefusedException>(() => d.DownloadAsync(new Uri("https://github.com/a.zip"), file(), 100, allowed, default));
        Assert.Equal(HttpPackageDownloader.MaxRedirects + 1, loop.Asked.Count);
        // too large: declared, and streamed without a length
        var declared = new Fake(r => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(new byte[200]) });
        using (var d = new HttpPackageDownloader(declared))
            await Assert.ThrowsAsync<DownloadRefusedException>(() => d.DownloadAsync(new Uri("https://github.com/a.zip"), file(), 100, allowed, default));
        var streamed = new Fake(r => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new Unseekable(new byte[200])) });
        using (var d = new HttpPackageDownloader(streamed))
            await Assert.ThrowsAsync<DownloadRefusedException>(() => d.DownloadAsync(new Uri("https://github.com/a.zip"), file(), 100, allowed, default));
    }

    /// <summary>A zip whose central directory holds <paramref name="records"/> entries for one tiny file (each record
    /// points at the same local header): small on disk, many records to parse.</summary>
    private static byte[] ManyRecords(int records, bool lieInEocd = false)
    {
        var name = "f"u8.ToArray();
        using var ms = new MemoryStream();
        var w = new BinaryWriter(ms);
        // one local file header + 1 stored byte
        w.Write(0x04034b50); w.Write((ushort)20); w.Write((ushort)0); w.Write((ushort)0); w.Write(0u);
        const uint crc = 0x8cdc1683; // CRC-32 of "x"
        w.Write(crc); w.Write(1u); w.Write(1u); w.Write((ushort)name.Length); w.Write((ushort)0); w.Write(name); w.Write((byte)'x');
        var cdStart = ms.Position;
        for (var i = 0; i < records; i++)
        {
            w.Write(0x02014b50); w.Write((ushort)20); w.Write((ushort)20); w.Write((ushort)0); w.Write((ushort)0); w.Write(0u);
            w.Write(crc); w.Write(1u); w.Write(1u); w.Write((ushort)name.Length); w.Write((ushort)0); w.Write((ushort)0);
            w.Write((ushort)0); w.Write((ushort)0); w.Write(0u); w.Write(0u); w.Write(name);
        }
        var cdSize = ms.Position - cdStart;
        var count = lieInEocd ? (ushort)1 : (ushort)Math.Min(records, 0xFFFF);
        w.Write(0x06054b50); w.Write((ushort)0); w.Write((ushort)0); w.Write(count); w.Write(count); w.Write((uint)cdSize); w.Write((uint)cdStart); w.Write((ushort)0);
        return ms.ToArray();
    }

    /// <summary>Security review S4: the central directory's records are counted before ZipArchive turns each into an
    /// object, so a package with millions of tiny records is refused without allocating for them (whatever its EOCD says).</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Too_many_central_directory_records_are_refused_before_they_are_loaded(bool lie)
    {
        var zip = Zip(ManyRecords(60_000, lie));
        var before = GC.GetAllocatedBytesForCurrentThread();
        var e = Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Inspect(zip, ArchiveLimits.Default));
        var used = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.Contains("entries", e.Message);
        Assert.True(used < 2_000_000, $"{used} bytes allocated");
        Assert.Throws<ArchiveRefusedException>(() => PackageArchive.Extract(zip, Path.Combine(Path.GetTempPath(), "kwa-never-" + Guid.NewGuid().ToString("N")), ArchiveLimits.Default));
    }
}
