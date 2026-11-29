// SPDX-License-Identifier: MIT
// The in-game Kilnwarden window's model (0.2.0; DESIGN.md §3 "In the game"): the engine builds pages and handles submits in
// these types, with no Kiln reference (Kilnwarden.Core has none). The mod (src/Kilnwarden/GameWindow) maps them onto Kiln's
// server windows (Kiln.ServerUi, Kiln 0.2.0-dev.31.33, docs/kiln/services/server-ui.md), one to one; tests use a fake
// port. Kiln checks every message first (the connection's player, nonce, id, revision, button, row shapes, Visible) and
// seals secret fields end to end; the engine checks again at handling time.
namespace Kilnwarden.Setup;

/// <summary>The player a page is built for or a submit came from, as Kiln knows them from the connection: name, SteamID64
/// (0 when unknown), and whether Kiln's admin check passes for them now (the node <c>kilnwarden.pair</c> at
/// Admin level: the user group's kick/ban right or a permissions.json grant).</summary>
public sealed record GameViewer(uint Player, string Name, ulong SteamId, bool IsAdmin, bool Hosted = false)
{
    internal Hosting.GameCaller Caller => new(Name, SteamId);
}

public enum GwStyle { Normal, Heading, Muted, Success, Warning, Error }
public enum GwCheckState { Done, Working, Waiting, Failed }
public enum GwFieldKind { Text, Secret, Number }

public abstract record GwRow(string Id);
public sealed record GwText(string Id, string Text, GwStyle Style = GwStyle.Normal) : GwRow(Id);
public sealed record GwCheck(string Label, GwCheckState State, string? Detail = null);
public sealed record GwChecklist(string Id, IReadOnlyList<GwCheck> Items) : GwRow(Id);
public sealed record GwField(string Id, string Label, GwFieldKind Kind = GwFieldKind.Text, string? Value = null, int MaxBytes = 128, string? Hint = null) : GwRow(Id);
public sealed record GwOption(string Value, string Label);
public sealed record GwChoice(string Id, string Label, IReadOnlyList<GwOption> Options, string? Value = null) : GwRow(Id);
public sealed record GwToggle(string Id, string Label, bool Value) : GwRow(Id);
public sealed record GwButton(string Id, string Label, IReadOnlyList<string> Sends, bool Danger = false, string? Confirm = null) : GwRow(Id);
public sealed record GwLink(string Id, string Label, string Url, bool Sensitive = false) : GwRow(Id);
public sealed record GwTable(string Id, IReadOnlyList<string> Columns, IReadOnlyList<IReadOnlyList<string>> Rows) : GwRow(Id);

public sealed record GwPage(IReadOnlyList<GwRow> Rows, string? Notice = null);

public sealed record GwReply(bool Ok, string? Message, GwPage? Page = null)
{
    public static GwReply Done(string? message = null, GwPage? page = null) => new(true, message, page);
    public static GwReply Refuse(string message) => new(false, message);
}

/// <summary>An opened secret field (Kiln's ServerUiSecret): UTF-8 bytes in a pinned buffer that Dispose clears; never a string.</summary>
public interface IGwSecret : IDisposable
{
    int ByteLength { get; }
    void CopyUtf8To(Span<byte> destination);
}

/// <summary>What a button sent (Kiln's ServerUiSubmit).</summary>
public sealed class GwSubmit(GameViewer viewer, string button, Func<string, string?> text, Func<string, bool?> toggle, Func<string, IGwSecret?> secret)
{
    public GameViewer Viewer { get; } = viewer;
    public string Button { get; } = button;
    public string? Text(string row) => text(row);
    public bool? Toggle(string row) => toggle(row);
    public IGwSecret? Secret(string row) => secret(row);
}

/// <summary>Kiln's server windows as the engine uses them (ServerUi.Register, Refresh, CanShow, Hint).</summary>
public interface IGameWindowPort
{
    /// <summary>The server half runs (ServerUi.Available).</summary>
    bool Available { get; }

    IDisposable Register(string id, string title, Func<GameViewer, bool> visible, Func<GameViewer, GwPage> page,
        Func<GwSubmit, ValueTask<GwReply>> submit, TimeSpan? refreshEvery);

    void Refresh(string id, uint? player = null);

    /// <summary>The player's game draws server windows (ServerUi.CanShow).</summary>
    bool CanShow(uint player);

    /// <summary>A toast "text (Kiln menu > Server)" on the player's game (ServerUi.Hint); at most one a minute.</summary>
    bool Hint(uint player, string id, string text);
}

/// <summary>A secret's bytes in a pinned buffer of the engine's own, cleared on Dispose (the password paths take it as a span).</summary>
internal sealed class SecretBytes : IDisposable
{
    private byte[]? _b;
    public readonly int Length;

    private SecretBytes(byte[] b, int length)
    {
        _b = b;
        Length = length;
    }

    /// <summary>Copies an opened secret (null: none) and disposes it.</summary>
    public static SecretBytes? From(IGwSecret? s)
    {
        if (s is null) return null;
        using (s)
        {
            var b = GC.AllocateArray<byte>(Math.Max(1, s.ByteLength), pinned: true);
            s.CopyUtf8To(b);
            return new SecretBytes(b, s.ByteLength);
        }
    }

    public ReadOnlyMemory<byte> Memory => _b is null ? ReadOnlyMemory<byte>.Empty : _b.AsMemory(0, Length);

    public bool SameAs(SecretBytes other) =>
        System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(Memory.Span, other.Memory.Span);

    public void Dispose()
    {
        if (_b is null) return;
        System.Security.Cryptography.CryptographicOperations.ZeroMemory(_b);
        _b = null;
    }
}
