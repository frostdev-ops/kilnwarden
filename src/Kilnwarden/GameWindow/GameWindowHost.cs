// SPDX-License-Identifier: MIT
// The in-game Kilnwarden window in the mod (0.2.0; DESIGN.md §3 "In the game"): registers Kiln's permission node
// kilnwarden.pair (Admin level: the user group's kick/ban right or a permissions.json grant, Kiln's own admin check),
// offers the engine's window (Kilnwarden.Core Setup/GameWindow) through Kiln's server windows, and greets an admin who
// joins while no owner exists with one hint a session ("Set up Kilnwarden (Kiln menu > Server)"). Nothing here when the
// server's Kiln has no server windows (ServerUi.Available false): /kilnwarden setup and the console keep working as in
// 0.1.5. Compiled when the referenced Kiln SDK has Kiln.ServerUi (KILN_SERVER_UI).
#if KILN_SERVER_UI
using Kilnwarden.Hosting;
using Kilnwarden.Setup;

namespace Kilnwarden.GameWindowHost;

internal sealed class GameWindowHost : IDisposable
{
    private readonly IGameWindowPort _port;
    private readonly Setup.GameWindow _window;
    private IDisposable? _registration;
    private readonly HashSet<ulong> _hinted = [];
    private readonly Action<Player> _joined;
    private bool _joinedOn;

    /// <summary>Kiln.Players' row: Players.Joined throws KilnUnavailableException when it is off (KILN121).</summary>
    private const string PlayersRow = "kiln.players";

    private readonly Scheduler _scheduler;

    private GameWindowHost(IGameWindowPort port, Setup.GameWindow window, Scheduler scheduler)
    {
        _port = port;
        _window = window;
        _scheduler = scheduler;
        _joined = OnJoined;
    }

    /// <summary>Kiln's admin check for a player now.</summary>
    internal static bool IsAdmin(EntityId player)
    {
        try { return Permissions.Has(player, Setup.GameWindow.PairNode); }
        catch (Exception e) when (e is InvalidOperationException or KilnUnavailableException) { return false; }
    }

    /// <summary>Starts the window for <paramref name="host"/> (tick thread, OnLoad); null when this Kiln has no server windows.</summary>
    public static GameWindowHost? Start(Func<WebAdminHost?> host, Logger log, Scheduler scheduler)
    {
        Permissions.Register(Setup.GameWindow.PairNode, PermissionLevel.Admin,
            "Kilnwarden's in-game window: create the owner account and set up hosted access while no owner exists");
        var port = new ServerUiBinding(IsAdmin);
        if (!port.Available)
        {
            log.Info($"{Product.Name}: this Kiln has no server windows (Kiln 0.2.0-dev.31.33 or later): /kilnwarden setup and the console set the panel up");
            return null;
        }
        // the panel starts in the background: until it has, every answer is "not yet" (the window then offers nothing)
        static T? Safe<T>(Func<T?> f) where T : class
        {
            try { return f(); }
            catch (InvalidOperationException) { return null; }
        }
        var window = new Setup.GameWindow(new GameWindowDeps
        {
            Auth = () => Safe(() => host()?.Services.TryGet<Auth.AuthService>()),
            Settings = () => Safe(() => host()?.Settings.Current) ?? new Config.ServerSettings { GameSetup = false },
            Setup = () => Safe(() => host()?.Services.TryGet<SetupComponent>()),
            Claims = () => Safe(() => host()?.Services.TryGet<Relay.RelayClaims>()),
            HostedWindow = () => Safe(() => host()?.Services.TryGet<HostedSetupWindow>()),
            HostedHost = () => Safe(() => host()?.Services.TryGet<Relay.RelayStatus>()?.Describe() is { Enabled: true, Host.Length: > 0 } r ? r.Host : null),
            Endpoints = () => Safe(() => host()?.Endpoints) ?? [],
            Log = new KilnLog(log),
        });
        var h = new GameWindowHost(port, window, scheduler);
        h._registration = port.Register(Setup.GameWindow.Id, window.Title, window.Visible, window.Page, window.SubmitAsync, Setup.GameWindow.RefreshEvery);
        // the join hint only: without Kiln.Players the window still works, and OnLoad must not throw
        if (Capabilities.Is(PlayersRow))
        {
            Players.Joined += h._joined;
            h._joinedOn = true;
        }
        else log.Info($"{Product.Name}: this Kiln has no {PlayersRow}: no hint at join (the window is in Kiln menu > Server)");
        return h;
    }

    /// <summary>Whether the player's game shows the window to them now (for /kilnwarden setup's first line).</summary>
    public bool Shows(EntityId player, string name, ulong steamId) =>
        _port.CanShow(player.Value) && _window.Visible(new GameViewer(player.Value, name, steamId, IsAdmin(player)));

    private void OnJoined(Player p)
    {
        if (p.SteamId == 0 || !_hinted.Add(p.SteamId)) return;  // once a session (this load of the mod)
        var v = new GameViewer(p.Entity.Value, p.Name, p.SteamId, IsAdmin(p.Entity));
        if (!_window.WantsHint(v)) return;
        // the player's Kiln answers the server's hello a moment after the join: ask again for a few steps
        _ = HintSoon(p.Entity);
    }

    private async Task HintSoon(EntityId player)
    {
        // up to about 30 s (the game's 60 steps a second): the hello goes out once the player is in the world
        for (var i = 0; i < 1800; i++)
        {
            await _scheduler.NextTick();
            if (i % 30 != 29) continue;
            if (_port.CanShow(player.Value))
            {
                _port.Hint(player.Value, Setup.GameWindow.Id, $"Set up {Product.Name}: no owner account yet");
                return;
            }
        }
    }

    public void Dispose()
    {
        if (_joinedOn)
        {
            _joinedOn = false;
            try { Players.Joined -= _joined; }
            catch (KilnUnavailableException) { }  // the row is off now: nothing to take the handler off
        }
        _registration?.Dispose();
        _registration = null;
    }

    private sealed class KilnLog(Logger log) : IWebAdminLog
    {
        public void Debug(string message) => log.Debug(message);
        public void Info(string message) => log.Info(message);
        public void Warn(string message) => log.Warn(message);

        public void Error(string message, Exception? error = null)
        {
            if (error is null) log.Error(message);
            else log.Error(error, message);
        }
    }
}
#endif
