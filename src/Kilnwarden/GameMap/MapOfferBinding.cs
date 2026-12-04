// SPDX-License-Identifier: MIT
// (0.2.7) Kilnwarden's entry on the game's own map: "Place a Flame Altar here" for an admin in the game, through Kiln.Map's
// server offers (Kiln 0.2.0-dev.32.17: MapActions.Handle, Offer, OfferProvider, SetMenuTrigger, RefreshOffers). Kiln's game
// shows the entry without Kilnwarden on the player's machine. The engine (who may, what it does) is Kilnwarden.Core's
// Ops/AltarMapOffer.cs; this file binds it to Kiln. Compiled when the referenced Kiln SDK has the offers
// (KILN_MAP_OFFERS; Directory.Build.props WebAdminMapOffers).
#if KILN_MAP_OFFERS
using Kilnwarden.Hosting;
using Kilnwarden.Ops;

namespace Kilnwarden.GameMap;

internal sealed class MapOfferBinding : IMapOfferPort
{
    /// <summary>Kiln.Players' row: Players.All and Players.Find throw KilnUnavailableException when it is off (KILN121).</summary>
    private const string PlayersRow = "kiln.players";

    /// <summary>Starts the entry for <paramref name="host"/> (tick thread, OnLoad); null when this Kiln refuses it (the reason
    /// goes to kiln.log, and the panel's own map still places altars).</summary>
    public static AltarMapOffer? Start(Func<WebAdminHost?> host, Logger log)
    {
        static T? Safe<T>(Func<T?> f) where T : class
        {
            try { return f(); }
            catch (InvalidOperationException) { return null; }
        }
        var offer = new AltarMapOffer(new MapOfferBinding(),
            () => Safe(() => host()?.Services.TryGet<Auth.AuthService>()),
            () => Safe(() => host()?.Services.TryGet<AltarService>()),
            () => Safe(() => host()?.Services.TryGet<Kap.KapClient>()),
            new KilnLog(log));
        try
        {
            offer.Start(host()?.Started ?? Task.CompletedTask);
            return offer;
        }
        catch (Exception e) when (e is InvalidOperationException or ArgumentException or KilnUnavailableException)
        {
            log.Warn($"{Product.Name}: no entry on the game's map ({e.Message}): the panel's map places Flame Altars");
            offer.Dispose();
            return null;
        }
    }

    public IDisposable Offer(string id, string label, IReadOnlyList<MapChoice> choices, Func<MapAsk, IReadOnlyList<MapChoice>> more,
        Func<MapAsk, string?> permission, Func<MapAsk, Task<MapReply>> run)
    {
        var handles = new List<IDisposable>();
        try
        {
            // the action first: an offer of an action not declared yet goes to nobody
            handles.Add(MapActions.Handle(id, MapPermission.Custom(r => permission(Ask(r))), async r => Result(await run(Ask(r)))));
            handles.Add(MapActions.Offer(id, new MapOffer(label) { Scope = MapScope.Ground, Children = [.. choices.Select(Entry)] }));
            handles.Add(MapActions.OfferProvider(id, r => [.. more(Ask(r)).Select(Entry)]));
            // Shift+right-click opens Kiln's map menu where an entry applies, leaving the plain right-click to the game's
            // waypoints; a trigger another mod already set is left as it is
            if (MapActions.MenuTrigger is null) handles.Add(MapActions.SetMenuTrigger(MapTrigger.RightClickWith(KeyMods.Shift)));
        }
        catch
        {
            foreach (var h in handles) h.Dispose();
            throw;
        }
        return new Handles(handles);
    }

    public void Refresh() => MapActions.RefreshOffers();

    public IReadOnlyList<(string Name, ulong SteamId)> Online()
    {
        try
        {
            return Capabilities.Is(PlayersRow) ? [.. Players.All.Select(p => (p.Name, p.SteamId))] : [];
        }
        catch (Exception e) when (e is InvalidOperationException or KilnUnavailableException)
        {
            return [];
        }
    }

    private static MapAsk Ask(MapActionRequest r) =>
        new(r.Player.Value, r.PlayerName, SteamOf(r.Player), r.Position.X, r.Position.Z, r.Argument, r.OfferCheck) { TimeLeft = r.TimeLeft };

    /// <summary>The player's SteamID64 from Kiln.Players (a map action carries the game's account id, not the SteamID), or 0.</summary>
    private static ulong SteamOf(EntityId player)
    {
        try
        {
            return Capabilities.Is(PlayersRow) ? Players.Find(player)?.SteamId ?? 0 : 0;
        }
        catch (Exception e) when (e is InvalidOperationException or KilnUnavailableException)
        {
            return 0;
        }
    }

    private static MapOffer Entry(MapChoice c) => new(c.Label) { Argument = c.Argument };

    private static MapActionResult Result(MapReply r) => r.Kind switch
    {
        MapReplyKind.Done => MapActionResult.Done(r.Text),
        MapReplyKind.Refused => MapActionResult.Refuse(r.Text),
        _ => MapActionResult.Fail(r.Text),
    };

    private sealed class Handles(List<IDisposable> all) : IDisposable
    {
        public void Dispose()
        {
            for (var i = all.Count - 1; i >= 0; i--) all[i].Dispose();
            all.Clear();
        }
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
