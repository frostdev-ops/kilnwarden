// SPDX-License-Identifier: MIT
using System.Security.Cryptography;

namespace Kilnwarden.Hosting;

/// <summary>(0.3.0) A native library the mod ships (kwtls-&lt;v&gt;.dll) must be a real file to load, and the files of a
/// <c>.kiln</c> package are not on disk: the mod's copy is written to a folder of its data (kiln/data/kilnwarden/native)
/// and loaded from there. Each copy sits in a folder named after its bytes' hash (native/&lt;sha256, 16 hex&gt;/name), so a
/// copy is never overwritten in place: a library loaded by this process (a native library is never unloaded, hot reload
/// included) or by another server sharing the data folder keeps its file, and a build with other bytes under the same
/// name gets its own. The copy is written beside its final name and renamed into place, so no reader sees half a
/// file.</summary>
public static class NativeFiles
{
    /// <summary>The path of <paramref name="name"/> under <paramref name="directory"/>, with the mod's bytes.</summary>
    public static string Prepare(IModFiles files, string name, string directory)
    {
        if (!files.Exists(name)) throw new DllNotFoundException($"{name} is not in the mod");
        byte[] bytes;
        using (var input = files.Open(name))
        using (var buffer = new MemoryStream())
        {
            input.CopyTo(buffer);
            bytes = buffer.ToArray();
        }
        var folder = Path.Combine(directory, Convert.ToHexStringLower(SHA256.HashData(bytes))[..16]);
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, name);
        if (Same(path, bytes)) return path;
        var tmp = path + ".tmp-" + Guid.NewGuid().ToString("N")[..8];
        try
        {
            File.WriteAllBytes(tmp, bytes);
            File.Move(tmp, path, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // another server sharing the data folder put the same bytes there first (and may have loaded them)
            if (!Same(path, bytes)) throw;
        }
        finally
        {
            if (File.Exists(tmp)) File.Delete(tmp);
        }
        return path;
    }

    private static bool Same(string path, byte[] bytes)
    {
        var info = new FileInfo(path);
        return info.Exists && info.LinkTarget is null && info.Length == bytes.Length && File.ReadAllBytes(path).AsSpan().SequenceEqual(bytes);
    }
}
