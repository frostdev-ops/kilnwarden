// SPDX-License-Identifier: MIT
using System.Globalization;
using Kilnwarden.Auth;
using Kilnwarden.Hosting;
using Kilnwarden.Kap;

namespace Kilnwarden.Ops;

/// <summary>A map click as the engine gets it from the game's map (Kiln.Map's MapActionRequest).</summary>
/// <param name="SteamId">The player's SteamID64 from Kiln's MapActionRequest.SteamId (mod API 0.2.50; 0 when unknown or client-only).</param>
/// <param name="OfferCheck">Kiln asks whether to show the entry, before any click (no spot yet).</param>
internal sealed record MapAsk(uint Player, string PlayerName, ulong SteamId, double X, double Z, string? Argument, bool OfferCheck)
{
    /// <summary>Kiln's remaining reply window, including its network margin.</summary>
    public TimeSpan TimeLeft { get; init; } = TimeSpan.FromSeconds(9);
}

/// <summary>An entry of the offer's submenu: its label and the argument its click runs the action with.</summary>
internal sealed record MapChoice(string Label, string Argument);

/// <summary>A map action's answer (Kiln's toast): done with a message, refused with a reason, or failed.</summary>
internal sealed record MapReply(MapReplyKind Kind, string Text)
{
    public static MapReply Done(string text) => new(MapReplyKind.Done, text);
    public static MapReply Refuse(string text) => new(MapReplyKind.Refused, text);
    public static MapReply Fail(string text) => new(MapReplyKind.Failed, text);
}

internal enum MapReplyKind { Done, Refused, Failed }

/// <summary>Kiln.Map's server map offers (Kiln 0.2.0-dev.32.17), as the engine needs them. The mod binds it
/// (src/Kilnwarden/GameMap); the offline tests fake it.</summary>
internal interface IMapOfferPort
{
    /// <summary>Declares the map action <paramref name="id"/> with its permission (null: allowed, else the reason; tick
    /// thread) and handler, offers it on the ground with <paramref name="choices"/> as its submenu and
    /// <paramref name="more"/> after them (made when a player opens the menu; tick thread), and sets the menu's trigger to
    /// Shift+right-click where no other mod has set one. Disposing takes it all back.</summary>
    IDisposable Offer(string id, string label, IReadOnlyList<MapChoice> choices, Func<MapAsk, IReadOnlyList<MapChoice>> more,
        Func<MapAsk, string?> permission, Func<MapAsk, Task<MapReply>> run);

    /// <summary>Asks Kiln to check every player's offers again (any thread).</summary>
    void Refresh();

    /// <summary>The players in the game now: name and SteamID64 (empty when Kiln.Players is off).</summary>
    IReadOnlyList<(string Name, ulong SteamId)> Online();
}

/// <summary>(0.2.7) "Place a Flame Altar here" on the game's own map, for an admin in the game: Shift+right-click on the
/// map (where no other mod set Kiln's map menu trigger), then "For me", "No owner yet" or "For &lt;player&gt;" (the players
/// online). The same placement as the panel's (<see cref="AltarService"/>: the same checks, one at a time, the same notice
/// and audit log), without the web's choices: no team or another base's owners, never past the world's altar limit, never
/// joining another base (the panel's map has those).
/// <para>Who sees it: a player whose SteamID64 is linked to exactly one enabled panel account whose roles give
/// <see cref="KapPolicy.PlaceAltar"/> now, as a sign-in from the game would (a role that requires two-factor gives it nothing
/// here, as in the in-game window), with the Bases and World editing modules on and Kiln.Admin connected. Kiln checks it
/// again with the click. Nothing is offered until the panel has started.</para></summary>
internal sealed class AltarMapOffer : IDisposable
{
    public const string ActionId = "place-altar";

    /// <summary>The ground search (4.5 s, room for world_ground's second ask on a cold column), the check and each of
    /// Kiln's steps have short waits. RunAsync also enforces Kiln's total reply window, including reads and queuing.</summary>
    internal static readonly AltarService.Waits GameWaits = new(4500, 2500, TimeSpan.FromSeconds(1));

    internal const string Me = "me", Nobody = "none", PlayerPrefix = "p:";

    internal const string Label = "Place a Flame Altar here";

    private readonly IMapOfferPort _port;
    private readonly Func<AuthService?> _auth;
    private readonly Func<AltarService?> _altars;
    private readonly Func<KapClient?> _kap;
    private readonly IWebAdminLog _log;
    private readonly object _gate = new();
    private IDisposable? _offer;
    private Action? _unsubscribe;
    private bool _disposed;

    internal AltarMapOffer(IMapOfferPort port, Func<AuthService?> auth, Func<AltarService?> altars, Func<KapClient?> kap, IWebAdminLog log)
    {
        _port = port;
        _auth = auth;
        _altars = altars;
        _kap = kap;
        _log = log;
    }

    /// <summary>Offers the entry (tick thread, OnLoad) and, once <paramref name="started"/> completes (the panel's start), asks
    /// Kiln to check the players' offers again whenever accounts, roles, modules or Kiln.Admin's connection change.</summary>
    public void Start(Task started)
    {
        _offer = _port.Offer(ActionId, Label,
            [new MapChoice("For me", Me), new MapChoice("No owner yet", Nobody)], Others, Permission, RunAsync);
        _ = started.ContinueWith(t =>
        {
            if (t.IsCompletedSuccessfully) Subscribe();
        }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
    }

    private void Subscribe()
    {
        if (_auth() is not { } auth || _kap() is not { } kap) return;
        Action changed = _port.Refresh;
        Action<Account?, Account?> account = (_, _) => _port.Refresh();
        Action<KapSession> connected = _ => _port.Refresh();
        Action<string> disconnected = _ => _port.Refresh();
        lock (_gate)
        {
            if (_disposed || _unsubscribe is not null) return;
            auth.Accounts.AccountChanged += account;
            auth.Roles.Changed += changed;
            auth.Registry.Changed += changed;
            kap.Connected += connected;
            kap.Disconnected += disconnected;
            _unsubscribe = () =>
            {
                auth.Accounts.AccountChanged -= account;
                auth.Roles.Changed -= changed;
                auth.Registry.Changed -= changed;
                kap.Connected -= connected;
                kap.Disconnected -= disconnected;
            };
        }
        _port.Refresh();
    }

    /// <summary>The panel account the player acts as here, or null with why (in the player's words).</summary>
    internal (WebPrincipal? P, string? Why) Principal(MapAsk a)
    {
        if (_auth() is not { } auth || _altars() is null) return (null, "Kilnwarden has not started yet");
        if (a.SteamId == 0) return (null, "Kilnwarden does not know your Steam account here");
        var steam = a.SteamId.ToString(CultureInfo.InvariantCulture);
        var linked = auth.Accounts.All.Where(x => x.Links.TryGetValue("steam", out var s) && s == steam).Take(2).ToList();
        if (linked is not [{ Disabled: false } account])
            return (null, "link your Steam account to one Kilnwarden account (My account on the panel) to place Flame Altars from the map");
        var roles = account.Roles.Select(auth.Roles.Find).OfType<RoleDef>().ToList();
        var session = new SessionRecord
        {
            AccountId = account.Id, CredentialStamp = account.CredentialStamp, PrivilegeStamp = account.PrivilegeStamp, Via = "game",
        };
        var p = new WebPrincipal(account, roles, session, auth.Registry);
        if (p.Restriction != Restriction.None) return (null, "your Kilnwarden account needs a sign-in on the panel first (two-factor or a new password)");
        return p.Has(KapPolicy.PlaceAltar) ? (p, null) : (null, "your Kilnwarden account may not place Flame Altars");
    }

    /// <summary>Kiln's permission check (tick thread): null lets the player through.</summary>
    internal string? Permission(MapAsk a)
    {
        try
        {
            var (_, why) = Principal(a);
            if (why is not null) return why;
            return _altars()?.Refusal() is { } no ? no.Message : null;
        }
        catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException)
        {
            return "Kilnwarden is not ready";
        }
    }

    /// <summary>The players online, other than the one asking: "For &lt;name&gt;".</summary>
    internal IReadOnlyList<MapChoice> Others(MapAsk a) =>
    [
        .. _port.Online().Where(o => o.SteamId != 0 && o.SteamId != a.SteamId)
            .OrderBy(o => o.Name, StringComparer.OrdinalIgnoreCase)
            .Select(o => new MapChoice($"For {o.Name}", PlayerPrefix + o.SteamId.ToString(CultureInfo.InvariantCulture))),
    ];

    /// <summary>The click: places the altar at the spot with the chosen owner.</summary>
    internal async Task<MapReply> RunAsync(MapAsk a)
    {
        var (p, why) = Principal(a);
        if (p is null) return MapReply.Refuse(why!);
        if (_altars() is not { } altars) return MapReply.Fail("Kilnwarden has not started yet");
        AltarService.Owner? owner;
        string ownerText;
        switch (a.Argument)
        {
            case Me:
                owner = new AltarService.Owner("player", a.SteamId.ToString(CultureInfo.InvariantCulture), null, null);
                ownerText = "for you";
                break;
            case Nobody:
                owner = null;
                ownerText = "with no owner yet";
                break;
            case { } arg when arg.StartsWith(PlayerPrefix, StringComparison.Ordinal) && AltarService.IsSteamId(arg[PlayerPrefix.Length..]):
                var id = arg[PlayerPrefix.Length..];
                owner = new AltarService.Owner("player", id, null, null);
                var name = _port.Online().FirstOrDefault(o => o.SteamId.ToString(CultureInfo.InvariantCulture) == id).Name;
                ownerText = "for " + (string.IsNullOrEmpty(name) ? "that player" : name);
                break;
            default:
                return MapReply.Refuse("choose who owns it: For me, No owner yet, or a player");
        }
        var req = new AltarService.PlaceRequest(Math.Round(a.X, 2), Math.Round(a.Z, 2), null, 0, owner, false, false);
        if (a.TimeLeft <= TimeSpan.Zero) return MapReply.Refuse("the map request expired: nothing was placed; try again");
        using var deadline = new CancellationTokenSource(a.TimeLeft);
        Task<AltarOutcome>? work = null;
        AltarOutcome r;
        try
        {
            work = altars.PlaceAsync(p, null, req, GameWaits, "game: " + a.PlayerName, deadline.Token);
            r = await work.WaitAsync(deadline.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (deadline.IsCancellationRequested)
        {
            // Checks stop at the deadline, but a write already sent must finish with its journal and audit intact.
            // Observe a later exception as well: this reply may already have reached the player's game.
            if (work is not null) _ = work.ContinueWith(t =>
            {
                if (t.Exception is { } error) _log.Error($"{Product.Name}: a map placement failed after its reply window", error);
            }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            return MapReply.Refuse("the map request ran out of time. Check Bases before trying again: an altar already being placed may still appear");
        }
        catch (Exception e)
        {
            _log.Error($"{Product.Name}: placing a Flame Altar from the game's map failed", e);
            return MapReply.Fail("Kilnwarden could not place it: see the server's log");
        }
        if (!r.Ok)
        {
            var text = r.Code switch
            {
                "joins_base" or "joins_many" => r.Message + " (the panel's map can do this)",
                "altar_limit" => "the world has all the Flame Altars its Flame level allows: the panel's map can place past it",
                _ => r.Message ?? "not placed",
            };
            return r.Status >= 500 && r.Code != "placement_unknown" ? MapReply.Fail(text) : MapReply.Refuse(text);
        }
        var d = r.Data!;
        var pos = d["pos"] as System.Text.Json.Nodes.JsonObject;
        var x = pos?["x"]?.GetValue<double>() ?? req.X;
        var z = pos?["z"]?.GetValue<double>() ?? req.Z;
        var at = string.Create(CultureInfo.InvariantCulture, $"X {Math.Round(x)} · Z {Math.Round(z)}");
        if (OpsHttp.Bool(d, "ownerSet") == false)
            return MapReply.Done($"Flame Altar placed at {at}, but its owner was not recorded yet: set it on the panel's Bases page");
        return MapReply.Done($"Flame Altar placed at {at} {ownerText}");
    }

    public void Dispose()
    {
        Action? off;
        lock (_gate)
        {
            _disposed = true;
            off = _unsubscribe;
            _unsubscribe = null;
        }
        off?.Invoke();
        _offer?.Dispose();
        _offer = null;
    }
}
