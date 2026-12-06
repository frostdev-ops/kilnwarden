// SPDX-License-Identifier: MIT
// 0.3.0: the mod ships as a .kiln package (a ZIP whose files are not on disk): the web app and kwtls are read through
// Kiln's Context.Files (IModFiles here), never by path.
using System.IO.Compression;
using System.Text;
using Kilnwarden.Hosting;
using Kilnwarden.Http;
using Kilnwarden.Offline.Modules;
using Kilnwarden.Offline.Support;
using Kilnwarden.Static;

namespace Kilnwarden.Offline.Static;

/// <summary>A .kiln package's files as Kiln's Context.Files gives them: read from the ZIP, nothing on disk.</summary>
internal sealed class ZipModFiles : IModFiles
{
    private readonly Dictionary<string, byte[]> _files = new(StringComparer.Ordinal);
    public int Opens;

    public ZipModFiles(Dictionary<string, byte[]> files)
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
            foreach (var (name, bytes) in files)
                using (var w = zip.CreateEntry(name).Open())
                    w.Write(bytes);
        ms.Position = 0;
        using var read = new ZipArchive(ms, ZipArchiveMode.Read);
        foreach (var e in read.Entries)
        {
            using var s = e.Open();
            using var o = new MemoryStream();
            s.CopyTo(o);
            _files[e.FullName] = o.ToArray();
        }
    }

    public bool Exists(string path) => _files.ContainsKey(path);

    public Stream Open(string path)
    {
        Interlocked.Increment(ref Opens);
        return _files.TryGetValue(path, out var b) ? new MemoryStream(b, writable: false) : throw new FileNotFoundException("no mod file", path);
    }

    public IReadOnlyList<string> Enumerate(string directory = "")
    {
        var prefix = directory.Length > 0 ? directory + "/" : "";
        return _files.Keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).Order(StringComparer.Ordinal).ToArray();
    }
}

public class PackageFilesTests
{
    private static byte[] B(string s) => Encoding.UTF8.GetBytes(s);

    private static ZipModFiles Package(Dictionary<string, byte[]>? more = null)
    {
        var files = new Dictionary<string, byte[]>
        {
            ["kiln.mod.json"] = B("{}"),
            ["Kilnwarden.dll"] = [0x4d, 0x5a],
            ["web/index.html"] = B("<!doctype html><title>app</title>"),
            ["web/favicon.svg"] = B("<svg/>"),
            ["web/assets/app-3f9a1c2b.js"] = B("console.log(1)"),
            ["web/assets/app-3f9a1c2b.js.br"] = [1, 2, 3],
            ["web/.hidden/x.txt"] = B("no"),
        };
        foreach (var (k, v) in more ?? []) files[k] = v;
        return new ZipModFiles(files);
    }

    private static async Task<HttpResponse> Get(StaticFiles s, string path, string? acceptEncoding = null)
    {
        var ctx = ModuleRegistryTests.Ctx(new WebAdminServices());
        var headers = new HttpHeaders();
        if (acceptEncoding is not null) headers.Add("Accept-Encoding", acceptEncoding);
        var req = new HttpRequest { Method = "GET", Target = path, Path = path, Headers = headers };
        ctx = new Kilnwarden.Routing.RequestContext
        {
            Request = req, Connection = ctx.Connection, Services = ctx.Services, ClientAddress = ctx.ClientAddress, Scheme = "https", Host = "localhost",
        };
        return await s.HandleAsync(ctx);
    }

    private static async Task<byte[]> Body(HttpResponse r)
    {
        if (r.BodyWriter is null) return r.Body.ToArray();
        using var ms = new MemoryStream();
        await r.BodyWriter(ms, CancellationToken.None);
        return ms.ToArray();
    }

    [Fact]
    public async Task The_web_app_is_served_from_the_package()
    {
        var s = StaticFiles.Load(Package(), "web", new TestLog());
        Assert.False(s.IsPlaceholder);
        Assert.Equal(3, s.Count); // index.html, favicon.svg, the script; not the .br beside it, not .hidden/
        var js = await Get(s, "/assets/app-3f9a1c2b.js");
        Assert.Equal(200, js.Status);
        Assert.Equal("public, max-age=31536000, immutable", js.Headers["Cache-Control"]);
        Assert.Equal("console.log(1)", Encoding.UTF8.GetString(await Body(js)));
        var br = await Get(s, "/assets/app-3f9a1c2b.js", "br");
        Assert.Equal("br", br.Headers["Content-Encoding"]);
        Assert.Equal([1, 2, 3], await Body(br));
        // the app's own routes get index.html; a missing file with an extension does not
        Assert.Contains("<title>app</title>", Encoding.UTF8.GetString(await Body(await Get(s, "/players/7"))));
        Assert.Equal(404, (await Get(s, "/nope.js")).Status);
        Assert.Equal(404, (await Get(s, "/.hidden/x.txt")).Status);
    }

    [Fact]
    public void A_package_without_the_web_app_gets_the_placeholder() =>
        Assert.True(StaticFiles.Load(new ZipModFiles(new() { ["kiln.mod.json"] = B("{}") }), "web", new TestLog()).IsPlaceholder);

    [Fact]
    public async Task Files_over_the_memory_budget_are_read_from_the_package_on_each_request()
    {
        var big = new byte[StaticFiles.MemoryBudget + 1];
        new Random(7).NextBytes(big);
        var files = Package(new() { ["web/assets/big-0123abcd.bin"] = big });
        var s = StaticFiles.Load(files, "web", new TestLog());
        var before = files.Opens;
        var r = await Get(s, "/assets/big-0123abcd.bin");
        Assert.Equal(200, r.Status);
        Assert.NotNull(r.BodyWriter);
        Assert.Equal(big.Length, r.BodyLength);
        Assert.Equal(big, await Body(r));
        Assert.True(files.Opens > before);
    }

    [Fact]
    public void The_native_library_is_copied_to_the_data_folder_once()
    {
        using var data = new TempDir();
        var dir = Path.Combine(data.Path, "native");
        var files = Package(new() { ["kwtls-9.9.9.dll"] = [1, 2, 3, 4] });

        var path = NativeFiles.Prepare(files, "kwtls-9.9.9.dll", dir);
        // in a folder named after the bytes' hash (SHA-256 of 01 02 03 04, its first 16 hex digits)
        Assert.Equal(Path.Combine(dir, "9f64a747e1b97f13", "kwtls-9.9.9.dll"), path);
        Assert.Equal([1, 2, 3, 4], File.ReadAllBytes(path));
        var written = File.GetLastWriteTimeUtc(path);
        File.SetLastWriteTimeUtc(path, written.AddHours(-1));

        // the same bytes: left as they are (a loaded library cannot be replaced)
        Assert.Equal(path, NativeFiles.Prepare(files, "kwtls-9.9.9.dll", dir));
        Assert.Equal(written.AddHours(-1), File.GetLastWriteTimeUtc(path));

        // other bytes (a damaged copy): replaced, with nothing left beside it
        File.WriteAllBytes(path, [9]);
        NativeFiles.Prepare(files, "kwtls-9.9.9.dll", dir);
        Assert.Equal([1, 2, 3, 4], File.ReadAllBytes(path));
        Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!));

        Assert.Throws<DllNotFoundException>(() => NativeFiles.Prepare(files, "kwtls-0.0.0.dll", dir));
    }

    /// <summary>A build with other bytes under the same name (an update, or another server's version sharing the data
    /// folder) never overwrites a copy that may be loaded: it gets its own folder.</summary>
    [Fact]
    public void Other_bytes_under_the_same_name_get_their_own_copy_and_the_old_one_stays()
    {
        using var data = new TempDir();
        var dir = Path.Combine(data.Path, "native");
        var old = NativeFiles.Prepare(Package(new() { ["kwtls-9.9.9.dll"] = [1, 2, 3, 4] }), "kwtls-9.9.9.dll", dir);
        var next = NativeFiles.Prepare(Package(new() { ["kwtls-9.9.9.dll"] = [5, 6, 7] }), "kwtls-9.9.9.dll", dir);

        Assert.NotEqual(old, next);
        Assert.Equal("kwtls-9.9.9.dll", Path.GetFileName(next));
        Assert.Equal([1, 2, 3, 4], File.ReadAllBytes(old));
        Assert.Equal([5, 6, 7], File.ReadAllBytes(next));
        Assert.Empty(Directory.GetFiles(dir, "*.tmp-*", SearchOption.AllDirectories));
    }
}
