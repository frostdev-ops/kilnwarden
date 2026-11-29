// SPDX-License-Identifier: MIT
// The engine's game window (Kilnwarden.Core Setup/GameWindow) on Kiln's server windows (Kiln.ServerUi, Kiln
// 0.2.0-dev.31.33, mod API 0.2.30; docs/kiln/services/server-ui.md): each engine row maps to the Kiln row of the same
// name, the viewer comes from Kiln's ServerUiViewer (the connection's own player) plus Kiln's admin check of the node
// kilnwarden.pair, and opened secrets go to the engine as IGwSecret (Kiln disposes its own when the task completes).
// Compiled when the referenced Kiln SDK has Kiln.ServerUi (KILN_SERVER_UI, Directory.Build.props WebAdminServerUi).
#if KILN_SERVER_UI
// KILN108 ("ServerUi comes from Kiln.Blocks, but KilnServices does not list Blocks"): the reference is KilnServices'
// Stations, which the SDK resolves to Kiln.Blocks' assembly without what listing Blocks brings (the side and clients
// defaults, the bake of Blocks content this mod does not have). The Kiln 0.2.0-dev.31.33 analyzer counts only the
// stations' and bases' own types as Stations (ModProjectAnalyzer.StationsTypes), not Kiln.ServerUi's.
#pragma warning disable KILN108
using Kilnwarden.Setup;

namespace Kilnwarden.GameWindowHost;

internal sealed class ServerUiBinding : IGameWindowPort
{
    private readonly Func<EntityId, bool> _isAdmin;

    /// <param name="isAdmin">Kiln's admin check for a player now (Permissions.Has(player, GameWindow.PairNode)).</param>
    public ServerUiBinding(Func<EntityId, bool> isAdmin) => _isAdmin = isAdmin;

    public bool Available => ServerUi.Available;

    public IDisposable Register(string id, string title, Func<GameViewer, bool> visible, Func<GameViewer, GwPage> page,
        Func<GwSubmit, ValueTask<GwReply>> submit, TimeSpan? refreshEvery) =>
        ServerUi.Register(new ServerWindow
        {
            Id = id,
            Title = title,
            Visible = v => visible(Viewer(v)),
            Page = v => Map(page(Viewer(v))),
            Submit = async s =>
            {
                var viewer = Viewer(s.Viewer);
                var reply = await submit(new GwSubmit(viewer, s.Button, s.Text, s.Toggle, row => s.Secret(row) is { } secret ? new Secret(secret) : null)).ConfigureAwait(false);
                return new ServerUiReply(reply.Ok, reply.Message) { Page = reply.Page is null ? null : Map(reply.Page) };
            },
            RefreshEvery = refreshEvery,
        });

    public void Refresh(string id, uint? player = null) => ServerUi.Refresh(id, player is { } p ? new EntityId(p) : null);

    public bool CanShow(uint player) => ServerUi.CanShow(new EntityId(player));

    public bool Hint(uint player, string id, string text) => ServerUi.Hint(new EntityId(player), id, text);

    private GameViewer Viewer(ServerUiViewer v) => new(v.Player.Value, v.Name, v.SteamId, _isAdmin(v.Player), v.Hosted);

    private sealed class Secret(ServerUiSecret s) : IGwSecret
    {
        public int ByteLength => s.ByteLength;
        public void CopyUtf8To(Span<byte> destination) => s.CopyUtf8To(destination);
        public void Dispose() => s.Dispose();
    }

    internal static ServerPage Map(GwPage page) => new([.. page.Rows.Select(Map)]) { Notice = page.Notice };

    internal static ServerRow Map(GwRow row) => row switch
    {
        GwText t => new ServerTextRow { Id = t.Id, Text = t.Text, Style = (ServerTextStyle)(int)t.Style },
        GwChecklist c => new ServerChecklistRow { Id = c.Id, Items = [.. c.Items.Select(i => new ServerCheck(i.Label, (ServerCheckState)(int)i.State, i.Detail))] },
        GwField f => new ServerFieldRow { Id = f.Id, Label = f.Label, Kind = (ServerFieldKind)(int)f.Kind, Value = f.Value, MaxBytes = f.MaxBytes, Hint = f.Hint },
        GwChoice c => new ServerChoiceRow { Id = c.Id, Label = c.Label, Options = [.. c.Options.Select(o => new ServerChoice(o.Value, o.Label))], Value = c.Value },
        GwToggle g => new ServerToggleRow { Id = g.Id, Label = g.Label, Value = g.Value },
        GwButton b => new ServerButtonRow { Id = b.Id, Label = b.Label, Sends = b.Sends, Danger = b.Danger, Confirm = b.Confirm },
        GwLink l => new ServerLinkRow { Id = l.Id, Label = l.Label, Url = l.Url, Sensitive = l.Sensitive },
        GwTable t => new ServerTableRow { Id = t.Id, Columns = t.Columns, Rows = t.Rows },
        _ => throw new ArgumentException($"no server row for {row.GetType().Name}"),
    };
}
#endif
