// SPDX-License-Identifier: MIT
namespace Kilnwarden.Hosting;

/// <summary>The mod's own shipped files, read only, by mod-relative paths with <c>/</c> (web/index.html,
/// kwtls-&lt;v&gt;.dll). The mod project hands Kiln's <c>Context.Files</c> here, which reads a mod folder and a
/// <c>.kiln</c> package (a ZIP: its files are not on disk) the same way; the dev host and the tests read a folder.</summary>
public interface IModFiles
{
    /// <summary>Whether the file is there (not a directory).</summary>
    bool Exists(string path);

    /// <summary>A read-only stream of the file; a missing one throws <see cref="FileNotFoundException"/>.</summary>
    Stream Open(string path);

    /// <summary>Every file under <paramref name="directory"/> (empty: the whole mod), as mod-relative paths in ordinal
    /// order; a missing directory gives none.</summary>
    IReadOnlyList<string> Enumerate(string directory = "");
}
