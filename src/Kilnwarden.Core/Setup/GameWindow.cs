// SPDX-License-Identifier: MIT
// The in-game Kilnwarden window (0.2.0; DESIGN.md §3 "In the game", docs/hosting-routes.md section 1). Kiln menu > Server >
// Kilnwarden on a player's game with Kiln 0.2.0-dev.31.33 or later:
//  - No owner yet (settings.json gameSetup on): any player Kiln's admin check passes (kilnwarden.pair, Admin level) sees the
//    route's checklist, hosted access (a panel name, then a one-time claim link shown only to that player) and the owner
//    account form (name, password twice, link to my Steam account). The first to finish becomes the owner; the others
//    then see nothing (owner, 2026-11-29: after the owner exists an admin without a panel account gets nothing for now).
//  - The owner exists: a player whose SteamID64 is linked to an enabled panel account that may manage accounts
//    (users.manage, no restriction) sees the accounts and "Add an account" (roles they cover only, their own password as
//    proof); an owner also the panel's hosted name and a new claim link (their password as proof).
// Every submit is checked again here at handling time (Kiln checked the connection's player, ids, revision, button and
// row shapes, and Visible): the state the button needs, gameSetup, the per-player and overall limits (GameWindowLimit),
// and for password proofs SignInLimiter's lockouts by account and by steam:<id>. Secrets arrive as UTF-8 bytes in pinned
// buffers (SecretBytes), go to PBKDF2 on pool threads, and are cleared right after; no secret and no link is ever logged.
using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json.Nodes;
using Kilnwarden.Auth;
using Kilnwarden.Config;
using Kilnwarden.Hosting;
using Kilnwarden.Relay;

namespace Kilnwarden.Setup;

/// <summary>What the window needs of the panel (resolved at each call: the panel starts in the background).</summary>
public sealed class GameWindowDeps
{
    public required Func<AuthService?> Auth { get; init; }
    public required Func<ServerSettings> Settings { get; init; }
    public Func<SetupComponent?> Setup { get; init; } = () => null;
    public Func<RelayClaims?> Claims { get; init; } = () => null;
    public Func<HostedSetupWindow?> HostedWindow { get; init; } = () => null;
    /// <summary>relay.json's host while hosted access is on, else null.</summary>
    public Func<string?> HostedHost { get; init; } = () => null;
    /// <summary>Where the panel listens on this machine.</summary>
    public Func<IReadOnlyList<Uri>> Endpoints { get; init; } = () => [];
    public required IWebAdminLog Log { get; init; }
    public TimeProvider Time { get; init; } = TimeProvider.System;
}

public sealed class GameWindow
{
    public const string Id = "kilnwarden";
    /// <summary>The Kiln permission node of the window's admin check (registered at Admin level by the mod).</summary>
    public const string PairNode = "kilnwarden.pair";
    /// <summary>How often an open page is built again (the route's checklist follows the relay and the certificate).</summary>
    public static readonly TimeSpan RefreshEvery = TimeSpan.FromSeconds(5);
    /// <summary>How long a claim link is kept for the player it was made for (the relay's own rule: once, 15 minutes).</summary>
    public static readonly TimeSpan ClaimLife = TimeSpan.FromMinutes(15);
    public const int NameBytes = 32, PasswordBytes = 1024, PanelNameBytes = 64;

    private readonly GameWindowDeps _d;
    private readonly GameWindowLimit _limit;
    private sealed record PlayerClaim(string? Url, string Host, DateTimeOffset Until);
    private readonly ConcurrentDictionary<ulong, PlayerClaim> _claims = new();

    public GameWindow(GameWindowDeps deps)
    {
        _d = deps;
        _limit = new GameWindowLimit(deps.Time);
    }

    public string Title => Product.Name;

    // ------------------------------------------------------------------------------------------------ who sees it

    /// <summary>Kiln asks before every list, page and submit (tick thread: nothing slow here).</summary>
    public bool Visible(GameViewer v) => State(v) is not ViewerState.None;

    private enum ViewerState { None, Setup, Manager }

    private ViewerState State(GameViewer v) => State(v, out _);

    private ViewerState State(GameViewer v, out WebPrincipal? manager)
    {
        manager = null;
        if (!_d.Settings().GameSetup || _d.Auth() is not { } auth) return ViewerState.None;
        if (!auth.OwnerExists) return v.IsAdmin ? ViewerState.Setup : ViewerState.None;
        manager = Manager(auth, v);
        return manager is not null ? ViewerState.Manager : ViewerState.None;
    }

    /// <summary>The enabled panel account linked to the viewer's SteamID64 that may manage accounts now, as a principal
    /// with no session (two-factor not done: a role that requires it leaves it without rights, as a sign-in would).</summary>
    internal static WebPrincipal? Manager(AuthService auth, GameViewer v)
    {
        if (v.SteamId == 0) return null;
        var steam = v.SteamId.ToString(CultureInfo.InvariantCulture);
        var linked = auth.Accounts.All.Where(a => a.Links.TryGetValue("steam", out var s) && s == steam).Take(2).ToList();
        if (linked is not [{ Disabled: false } a]) return null;  // none, disabled, or linked twice (never pick one)
        var roles = a.Roles.Select(auth.Roles.Find).OfType<RoleDef>().ToList();
        var session = new SessionRecord { AccountId = a.Id, CredentialStamp = a.CredentialStamp, PrivilegeStamp = a.PrivilegeStamp, Via = "game" };
        var p = new WebPrincipal(a, roles, session, auth.Registry);
        return p.Restriction == Restriction.None && p.Has(UserRoutes.Manage) ? p : null;
    }

    // ------------------------------------------------------------------------------------------------ pages

    /// <summary>The page for this viewer now (tick thread).</summary>
    public GwPage Page(GameViewer v) => Page(v, null);

    private GwPage Page(GameViewer v, string? notice)
    {
        var state = State(v, out var manager);
        return state switch
        {
            ViewerState.Setup => SetupPage(v, notice),
            ViewerState.Manager => ManagerPage(v, manager!, notice),
            _ => new GwPage([new GwText("gone", GameWindowTexts.NotForYou, GwStyle.Muted)], notice),
        };
    }

    private GwPage SetupPage(GameViewer v, string? notice)
    {
        var rows = new List<GwRow>
        {
            new GwText("intro", GameWindowTexts.SetupIntro),
            new GwChecklist("route", Route()),
            new GwText("hosted-head", GameWindowTexts.HostedHeading, GwStyle.Heading),
            new GwField("panel_name", GameWindowTexts.PanelName, Value: CurrentLabel(), MaxBytes: PanelNameBytes, Hint: GameWindowTexts.PanelNameHint),
            new GwButton("setup_hosted", GameWindowTexts.SetUpHosted, ["panel_name"]),
        };
        if (KnownName() is { } known) rows.Add(new GwButton("use_hosted", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.UseHosted, known), []));
        AddClaim(rows, v, fresh: true);
        rows.Add(new GwText("this-pc", GameWindowTexts.ThisPcNote, GwStyle.Muted));
        rows.Add(new GwText("owner-head", GameWindowTexts.OwnerHeading, GwStyle.Heading));
        rows.Add(new GwField("name", GameWindowTexts.Name, MaxBytes: NameBytes));
        rows.Add(new GwField("password", GameWindowTexts.Password, GwFieldKind.Secret, MaxBytes: PasswordBytes));
        rows.Add(new GwField("password2", GameWindowTexts.PasswordAgain, GwFieldKind.Secret, MaxBytes: PasswordBytes));
        rows.Add(new GwToggle("link_steam", GameWindowTexts.LinkSteam, v.SteamId != 0));
        rows.Add(new GwButton("create_owner", GameWindowTexts.CreateOwner, ["name", "password", "password2", "link_steam"]));
        return new GwPage(rows, notice);
    }

    private GwPage ManagerPage(GameViewer v, WebPrincipal p, string? notice)
    {
        var auth = _d.Auth()!;
        var rows = new List<GwRow>
        {
            new GwText("intro", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.ManagerIntro, p.Name)),
        };
        if (AddressLink() is { } signIn) rows.Add(new GwLink("sign-in", GameWindowTexts.SignInLink, signIn));
        // kw-owner-recovery: the buttons below take the panel password; an owner who lost it learns the way back here
        if (p.IsOwner) rows.Add(new GwText("lost-password", GameWindowTexts.LostPassword, GwStyle.Muted));
        rows.Add(new GwChecklist("route", Route()));
        rows.Add(new GwText("accounts-head", GameWindowTexts.AccountsHeading, GwStyle.Heading));
        rows.Add(new GwTable("accounts", [GameWindowTexts.ColName, GameWindowTexts.ColRoles, GameWindowTexts.ColTwoFactor, GameWindowTexts.ColLastSignIn],
            [.. auth.Accounts.All.OrderBy(a => a.Name, StringComparer.OrdinalIgnoreCase).Take(256).Select(a => (IReadOnlyList<string>)
            [
                a.Name + (a.Disabled ? " (off)" : ""), string.Join(", ", a.Roles), a.TwoFactor ? "on" : "off",
                a.LastSignIn is { } at ? at.UtcDateTime.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture) : "never",
            ])]));
        var roles = auth.Roles.All.Where(r => Delegation.Covers(p, [r], auth.Registry)).Take(64).ToList();
        rows.Add(new GwText("add-head", GameWindowTexts.AddHeading, GwStyle.Heading));
        if (roles.Count == 0) rows.Add(new GwText("no-roles", GameWindowTexts.NoRolesToGive, GwStyle.Muted));
        else
        {
            rows.Add(new GwField("new_name", GameWindowTexts.Name, MaxBytes: NameBytes));
            rows.Add(new GwField("new_password", GameWindowTexts.Password, GwFieldKind.Secret, MaxBytes: PasswordBytes));
            rows.Add(new GwChoice("new_role", GameWindowTexts.Role, [.. roles.Select(r => new GwOption(r.Id, string.IsNullOrWhiteSpace(r.Name) ? r.Id : r.Name))],
                roles.FirstOrDefault(r => r.Id == BuiltinRoles.Admin)?.Id ?? roles[0].Id));
            rows.Add(new GwField("your_password", GameWindowTexts.YourPassword, GwFieldKind.Secret, MaxBytes: PasswordBytes));
            rows.Add(new GwButton("add_account", GameWindowTexts.Add, ["new_name", "new_password", "new_role", "your_password"]));
            rows.Add(new GwText("add-note", GameWindowTexts.AddNote, GwStyle.Muted));
        }
        if (p.IsOwner)
        {
            rows.Add(new GwText("address-head", GameWindowTexts.AddressHeading, GwStyle.Heading));
            rows.Add(new GwField("panel_name", GameWindowTexts.PanelName, Value: CurrentLabel(), MaxBytes: PanelNameBytes, Hint: GameWindowTexts.PanelNameHint));
            rows.Add(new GwField("owner_password", GameWindowTexts.YourPassword, GwFieldKind.Secret, MaxBytes: PasswordBytes));
            rows.Add(new GwButton("change_hosted", GameWindowTexts.ChangeHosted, ["panel_name", "owner_password"], Confirm: GameWindowTexts.ChangeHostedConfirm));
            rows.Add(new GwButton("new_claim", GameWindowTexts.NewClaim, ["owner_password"]));
            if (KnownName() is { } known) rows.Add(new GwButton("use_hosted", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.UseHosted, known), ["owner_password"]));
            AddClaim(rows, v, fresh: false);
            rows.Add(new GwText("undo-note", GameWindowTexts.UndoNote, GwStyle.Muted));
        }
        return new GwPage(rows, notice);
    }

    /// <param name="fresh">Before the owner exists: an expired link gets a button for a fresh one (no proof, as Set up
    /// hosted access needs none then); after, the owner's Make a new claim link (with the password) is right above.</param>
    private void AddClaim(List<GwRow> rows, GameViewer v, bool fresh)
    {
        if (CurrentClaim(v) is not { } c) return;
        if (c.Url is null)
        {
            if (_d.Setup()?.HeldNow(c.Host) != true)
            {
                rows.Add(new GwText("claim-expired", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.ClaimExpired, c.Host), GwStyle.Warning));
                if (fresh) rows.Add(new GwButton("fresh_claim", GameWindowTexts.FreshClaim, []));
            }
            return;
        }
        rows.Add(new GwLink("claim", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.ClaimLabel, c.Host), c.Url, Sensitive: true));
        rows.Add(new GwText("claim-note", GameWindowTexts.ClaimNote, GwStyle.Muted));
    }

    private PlayerClaim? CurrentClaim(GameViewer v)
    {
        while (_claims.TryGetValue(v.SteamId, out var claim) && claim.Host == _d.HostedHost())
        {
            if (claim.Url is null || claim.Until > _d.Time.GetUtcNow()) return claim;
            var expired = claim with { Url = null };
            if (_claims.TryUpdate(v.SteamId, expired, claim)) return expired;
        }
        return null;
    }

    /// <summary>The route's checklist: hosted access's steps while it is on, else this PC's address.</summary>
    private IReadOnlyList<GwCheck> Route()
    {
        if (_d.Setup()?.HostedSteps(out var host) is { } steps)
            return [.. steps.Select(s => new GwCheck(GameWindowTexts.StepLabel(s.Id, host), s.State switch
            {
                "done" => GwCheckState.Done, "working" => GwCheckState.Working, "failed" => GwCheckState.Failed, _ => GwCheckState.Waiting,
            }, s.Problem?.Title ?? (s.Note == "claim" ? GameWindowTexts.ClaimStepNote : null)))];
        var local = _d.Endpoints().FirstOrDefault();
        return
        [
            local is null ? new GwCheck(GameWindowTexts.ThisPcWaiting, GwCheckState.Working)
                : new GwCheck(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.ThisPcListening, local.Host, local.Port), GwCheckState.Done),
            new GwCheck(GameWindowTexts.HostedNotSet, GwCheckState.Waiting, GameWindowTexts.HostedNotSetDetail),
        ];
    }

    private string? CurrentLabel() => PanelNames.LabelOf(_d.HostedHost());

    /// <summary>The hosted name this server's relay link was up for once (setup.json), if any.</summary>
    private string? Claimed() => _d.Setup()?.Progress.ClaimedHost;

    /// <summary>A previously connected name to offer when hosted access is off or points somewhere else.</summary>
    private string? KnownName() => Claimed() is { Length: > 0 } c && c != _d.HostedHost() && PanelNames.LabelOf(c) is { } l && PanelNames.Problem(l) is null ? c : null;

    private string? AddressLink() => _d.HostedHost() is { Length: > 0 } h ? $"https://{h}/" : null;

    // ------------------------------------------------------------------------------------------------ submits

    /// <summary>A button (Kiln called it on the tick thread): everything after the first checks runs on a pool thread
    /// (password hashing never runs on the tick thread).</summary>
    public ValueTask<GwReply> SubmitAsync(GwSubmit s)
    {
        // copy the secrets out of Kiln's buffers now (Kiln disposes its own when the task completes)
        var secrets = new Dictionary<string, SecretBytes?>(StringComparer.Ordinal);
        foreach (var row in (string[])["password", "password2", "new_password", "your_password", "owner_password"])
            secrets[row] = SecretBytes.From(s.Secret(row));
        return new ValueTask<GwReply>(Task.Run(async () =>
        {
            try { return await HandleAsync(s, secrets).ConfigureAwait(false); }
            catch (Http.HttpError e) { return GwReply.Refuse(e.Message); }
            finally
            {
                foreach (var b in secrets.Values) b?.Dispose();
            }
        }));
    }

    private async Task<GwReply> HandleAsync(GwSubmit s, IReadOnlyDictionary<string, SecretBytes?> secrets)
    {
        var v = s.Viewer;
        var caller = v.Caller;
        var auth = _d.Auth();
        // the state the button needs, again, now (Kiln checked Visible a moment ago; a right or the owner may have changed)
        var state = State(v, out var manager);
        if (auth is null || state == ViewerState.None) return Refused(auth, caller, "game.window", "not allowed", GameWindowTexts.NotForYou);
        var needed = s.Button switch
        {
            "create_owner" => ViewerState.Setup,
            "setup_hosted" or "fresh_claim" => ViewerState.Setup,
            "add_account" or "change_hosted" or "new_claim" => ViewerState.Manager,
            // either page: before the owner with no proof, after it the owner's password
            "use_hosted" => state,
            _ => ViewerState.None,
        };
        if (needed == ViewerState.None || needed != state)
            return Refused(auth, caller, "game.window", $"button {s.Button} in the wrong state", state == ViewerState.Manager && needed == ViewerState.Setup
                ? GameWindowTexts.OwnerExistsNow : GameWindowTexts.NotForYou);
        if ((s.Button is "change_hosted" or "new_claim" || s.Button == "use_hosted" && state == ViewerState.Manager) && manager?.IsOwner != true)
            return Refused(auth, caller, "setup.hosted", "not an owner", GameWindowTexts.OwnerOnly);
        if (_limit.Take(caller.Key) is { } wait)
            return Refused(auth, caller, "game.window", "rate limited", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.Wait, Seconds(wait)));
        return s.Button switch
        {
            "create_owner" => await CreateOwnerAsync(auth, s, secrets).ConfigureAwait(false),
            "setup_hosted" => await SetUpHostedAsync(auth, s, s.Text("panel_name"), null).ConfigureAwait(false),
            "fresh_claim" => HostedAction(auth, v, null, () => FreshClaim(auth, v)),
            "use_hosted" when state == ViewerState.Setup => await UseKnownAsync(auth, s, null).ConfigureAwait(false),
            "use_hosted" => await OwnerProofThen(auth, manager!, s, secrets["owner_password"], "setup.hosted", () => UseKnownAsync(auth, s, manager)).ConfigureAwait(false),
            "add_account" => await AddAccountAsync(auth, manager!, s, secrets).ConfigureAwait(false),
            "change_hosted" => await OwnerProofThen(auth, manager!, s, secrets["owner_password"], "setup.hosted", () => SetUpHostedAsync(auth, s, s.Text("panel_name"), manager)).ConfigureAwait(false),
            _ => await OwnerProofThen(auth, manager!, s, secrets["owner_password"], "core.relay.claim_link", () => Task.FromResult(NewClaim(auth, s.Viewer))).ConfigureAwait(false),
        };
    }

    private async Task<GwReply> CreateOwnerAsync(AuthService auth, GwSubmit s, IReadOnlyDictionary<string, SecretBytes?> secrets)
    {
        var v = s.Viewer;
        var name = (s.Text("name") ?? "").Trim();
        var pw = secrets["password"];
        var again = secrets["password2"];
        if (pw is null || again is null) return Refused(auth, v.Caller, "auth.setup", "no password", GameWindowTexts.TypePasswordTwice);
        if (!pw.SameAs(again)) return Refused(auth, v.Caller, "auth.setup", "the passwords differ", GameWindowTexts.PasswordsDiffer);
        var r = await auth.CreateOwnerFromGameAsync(v.Caller, name, pw.Memory, s.Toggle("link_steam") == true, CancellationToken.None).ConfigureAwait(false);
        if (r.Owner is null) return GwReply.Refuse(r.Refusal ?? GameWindowTexts.NotForYou);
        var message = string.Format(CultureInfo.InvariantCulture, GameWindowTexts.OwnerCreated, r.Owner.Name) + (r.LinkNote is { } note ? $" ({note})" : "");
        // the creator, linked, now sees the accounts; anyone else no longer sees the window
        return GwReply.Done(message, OwnerCreatedPage(message));
    }

    /// <summary>What the new owner sees right after: where to sign in, and two-factor.</summary>
    private GwPage OwnerCreatedPage(string message)
    {
        var rows = new List<GwRow> { new GwText("done", message, GwStyle.Success) };
        if (AddressLink() is { } link)
        {
            rows.Add(new GwText("sign-in-text", string.Format(CultureInfo.InvariantCulture, GameWindowTexts.SignInWhenReady, link)));
            rows.Add(new GwLink("sign-in", GameWindowTexts.SignInLink, link));
        }
        else rows.Add(new GwText("sign-in-text", GameWindowTexts.SignInThisPc));
        rows.Add(new GwText("two-factor", GameWindowTexts.TurnOnTwoFactor, GwStyle.Warning));
        return new GwPage(rows);
    }

    /// <summary>"Use it" (kw-claim-flow): hosted access for the name this server already holds, with no claim step.</summary>
    private Task<GwReply> UseKnownAsync(AuthService auth, GwSubmit s, WebPrincipal? owner) =>
        KnownName() is { } known ? SetUpHostedAsync(auth, s, PanelNames.LabelOf(known), owner)
            : Task.FromResult(Refused(auth, s.Viewer.Caller, "setup.hosted", "no known name", GameWindowTexts.NoKnownName));

    /// <summary>Hosted access for the typed name. kw-claim-flow: then the relay link is tried at once, so a name this server
    /// holds already (its own key: a name used before, or set again) is simply used, and a name moving here is said so;
    /// only otherwise does the player get a claim link.</summary>
    private async Task<GwReply> SetUpHostedAsync(AuthService auth, GwSubmit s, string? typed, WebPrincipal? owner)
    {
        var v = s.Viewer;
        var setup = _d.Setup();
        if (setup is null) return Refused(auth, v.Caller, "setup.hosted", "no setup component", GameWindowTexts.HostedNotInBuild);
        var label = PanelNames.Normalize(typed);
        if (label.Length == 0) return Refused(auth, v.Caller, "setup.hosted", "no name", GameWindowTexts.TypePanelName);
        if (PanelNames.Problem(label) is { } problem) return Refused(auth, v.Caller, "setup.hosted", "bad name", problem);
        string host;
        try
        {
            host = HostedAction(auth, v, owner, () => setup.ConfigureHosted(label));
        }
        catch (Http.HttpError e)
        {
            return Refused(auth, v.Caller, "setup.hosted", e.Message, e.Message);
        }
        if (!auth.OwnerExists) _d.HostedWindow()?.Extend();
        setup.MaybeProbe();
        auth.Audit.Record(AuditLog.Entry("setup.hosted", null, null, true, args: AuthService.GameArgs(v.Caller, new JsonObject { ["host"] = host }), userName: v.Name));
        _d.Log.Info($"{Product.Name}: {GameCaller.Clean(v.Name)} (Steam {v.SteamId}) set up hosted access for {host} in the game");
        var held = await HostedAction(auth, v, owner, () => setup.HeldAsync(host, CancellationToken.None)).ConfigureAwait(false);
        return HostedAction(auth, v, owner, () => HostedReply(setup, v, host, held));
    }

    private T HostedAction<T>(AuthService auth, GameViewer v, WebPrincipal? owner, Func<T> action)
    {
        if (owner is null)
            return auth.BeforeOwner(() => State(v) == ViewerState.Setup ? action() : throw new Http.HttpError(403, GameWindowTexts.NotForYou));
        if (State(v, out var current) != ViewerState.Manager || current is not { IsOwner: true } || current.Id != owner.Id ||
            current.Account.CredentialStamp != owner.Account.CredentialStamp)
            throw new Http.HttpError(403, GameWindowTexts.OwnerOnly);
        return action();
    }

    private GwReply HostedReply(SetupComponent setup, GameViewer v, string host, string held)
    {
        setup.RequireHosted(host);
        if (held == RelayClaims.Mine)
        {
            if (CurrentClaim(v) is { } previous) _claims.TryRemove(new KeyValuePair<ulong, PlayerClaim>(v.SteamId, previous));
            _d.Log.Info($"{Product.Name}: {host} is already this server's name: no claim needed");
            return GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.HostedSetClaimed, host));
        }
        if (held == RelayClaims.PreviouslyClaimed)
            return GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.HostedPreviouslyClaimed, host));
        if (held == RelayClaims.Moving) return GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.HostedMovingHere, host));
        var claim = MakeClaim(v, host);
        return claim is null
            ? GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.HostedSetNoClaim, host))
            : GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.HostedSet, host));
    }

    private GwReply FreshClaim(AuthService auth, GameViewer v) =>
        CurrentClaim(v) is { Url: null } claim && _d.Setup()?.HeldNow(claim.Host) != true
            ? NewClaim(auth, v, claim.Host)
            : Refused(auth, v.Caller, "core.relay.claim_link", "no expired link for this name", GameWindowTexts.NoClaimNow);

    private GwReply NewClaim(AuthService auth, GameViewer v, string? expectedHost = null)
    {
        if (_d.HostedHost() is not { } current) return Refused(auth, v.Caller, "core.relay.claim_link", "hosted access is off", GameWindowTexts.HostedOffForClaim);
        return MakeClaim(v, expectedHost ?? current) is { } host
            ? GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.ClaimMade, host))
            : GwReply.Refuse(GameWindowTexts.NoClaimNow);
    }

    /// <summary>A one-time claim link for the viewer alone, kept in memory for <see cref="ClaimLife"/> and shown only on
    /// their pages (sealed to their game's key on the wire). Owner, 2026-11-29: the claim needs no audit entry; never in a
    /// log either (kiln.log says a link was made, not the link).</summary>
    private string? MakeClaim(GameViewer v, string expectedHost)
    {
        if (v.SteamId == 0 || _d.Claims() is not { } claims) return null;
        if (_d.HostedHost() != expectedHost) throw new Http.HttpError(409, SetupComponent.HostedChanged);
        var link = claims.Make("game");
        if (_d.HostedHost() != expectedHost || link.Host != expectedHost) throw new Http.HttpError(409, SetupComponent.HostedChanged);
        if (link.Error is not null || link.Url is null) return null;
        _claims[v.SteamId] = new(link.Url, link.Host, _d.Time.GetUtcNow() + ClaimLife);
        _d.Log.Info($"{Product.Name}: a claim link for {link.Host} (one use, 15 minutes) went to {GameCaller.Clean(v.Name)} (Steam {v.SteamId}) in the game window");
        return link.Host;
    }

    private async Task<GwReply> AddAccountAsync(AuthService auth, WebPrincipal actor, GwSubmit s, IReadOnlyDictionary<string, SecretBytes?> secrets)
    {
        var v = s.Viewer;
        var name = (s.Text("new_name") ?? "").Trim();
        var role = s.Text("new_role") ?? "";
        var pw = secrets["new_password"];
        var proof = secrets["your_password"];
        if (proof is null) return Refused(auth, v.Caller, "users.create", "no proof", GameWindowTexts.TypeYourPassword);
        if (pw is null) return Refused(auth, v.Caller, "users.create", "no password", GameWindowTexts.TypeNewPassword);
        // the proof first: a wrong password costs a sign-in attempt, by the account and by steam:<id>
        if (await auth.ConfirmPasswordFromGameAsync(v.Caller, actor.Account, proof.Memory, "users.create", CancellationToken.None).ConfigureAwait(false) is { } wrong)
            return GwReply.Refuse(wrong);
        // the actor as of now (the proof took time): still linked, still allowed
        if (Manager(auth, v) is not { } now || now.Id != actor.Id) return Refused(auth, v.Caller, "users.create", "rights changed", GameWindowTexts.NotForYou);
        if (auth.NewAccountProblem(now, name, [role], out var roles) is { } refused) return Refused(auth, v.Caller, "users.create", refused.Message, Capital(refused.Message) + ".");
        if (auth.PasswordProblem(name, pw.Memory.Span) is { } weak) return Refused(auth, v.Caller, "users.create", "weak password", Capital(weak) + ".");
        var hash = await auth.Hasher.HashAsync(pw.Memory.Span, CancellationToken.None).ConfigureAwait(false);
        if (Manager(auth, v) is not { } after || after.Account.PrivilegeStamp != now.Account.PrivilegeStamp)
            return Refused(auth, v.Caller, "users.create", "rights changed", GameWindowTexts.NotForYou);
        Account a;
        try
        {
            a = auth.AddAccount(after.Name, name, hash, roles);
        }
        catch (InvalidOperationException e)
        {
            return Refused(auth, v.Caller, "users.create", e.Message, Capital(e.Message) + ".");
        }
        auth.Audit.Record(AuditLog.Entry("users.create", after, null, true,
            args: AuthService.GameArgs(v.Caller, new JsonObject { ["account"] = a.Id, ["name"] = a.Name, ["roles"] = new JsonArray([.. a.Roles.Select(r => (JsonNode)r)]) })));
        _d.Log.Info($"{Product.Name}: {GameCaller.Clean(v.Name)} (Steam {v.SteamId}, panel account '{after.Name}') added the account '{a.Name}' ({string.Join(", ", a.Roles)}) in the game");
        return GwReply.Done(string.Format(CultureInfo.InvariantCulture, GameWindowTexts.AccountAdded, a.Name));
    }

    private async Task<GwReply> OwnerProofThen(AuthService auth, WebPrincipal owner, GwSubmit s, SecretBytes? proof, string op, Func<Task<GwReply>> then)
    {
        if (proof is null) return Refused(auth, s.Viewer.Caller, op, "no proof", GameWindowTexts.TypeYourPassword);
        if (await auth.ConfirmPasswordFromGameAsync(s.Viewer.Caller, owner.Account, proof.Memory, op, CancellationToken.None).ConfigureAwait(false) is { } wrong)
            return GwReply.Refuse(wrong);
        if (Manager(auth, s.Viewer) is not { IsOwner: true } now || now.Id != owner.Id) return Refused(auth, s.Viewer.Caller, op, "rights changed", GameWindowTexts.OwnerOnly);
        return await then().ConfigureAwait(false);
    }

    /// <summary>A refusal: its plain reason to the player, and an audit line (source game) for the panel's owner.</summary>
    private static GwReply Refused(AuthService? auth, GameCaller caller, string op, string why, string message)
    {
        auth?.Audit.Record(AuditLog.Entry(op, null, null, false, why, AuthService.GameArgs(caller, new JsonObject()), userName: GameCaller.Clean(caller.Name)));
        return GwReply.Refuse(message);
    }

    private static int Seconds(TimeSpan t) => Math.Max(1, (int)Math.Ceiling(t.TotalSeconds));

    private static string Capital(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];

    // ------------------------------------------------------------------------------------------------ the chat command and joins

    /// <summary>A player who joins while no owner exists and whom the window would show gets one hint a session.</summary>
    public bool WantsHint(GameViewer v) => State(v) == ViewerState.Setup;
}

/// <summary>The window's words (English; Kiln draws them as they are).</summary>
internal static class GameWindowTexts
{
    public const string NotForYou = "This window is not available to you.";
    public const string SetupIntro = "Kilnwarden has no owner account yet. As a server admin you can create it here: the first admin to finish becomes the owner.";
    public const string HostedHeading = "Hosted access (https://<name>.kiln.nexus)";
    public const string PanelName = "Panel name";
    public const string PanelNameHint = "3 to 40 of a-z 0-9 and -";
    public const string SetUpHosted = "Set up hosted access";
    public const string ThisPcNote = "This PC needs nothing: the panel already listens on this computer. An own address is set up in the panel once the owner exists.";
    public const string OwnerHeading = "Owner account";
    public const string Name = "Name";
    public const string Password = "Password";
    public const string PasswordAgain = "Password again";
    public const string LinkSteam = "Link this account to my Steam account";
    public const string CreateOwner = "Create the owner account";
    public const string LostPassword = SetupTexts.OwnerLostPassword;
    public const string ManagerIntro = "Signed in as {0} (your panel account linked to your Steam account).";
    public const string SignInLink = "Sign in to the panel";
    public const string AccountsHeading = "Accounts";
    public const string ColName = "Name", ColRoles = "Roles", ColTwoFactor = "Two-factor", ColLastSignIn = "Last sign-in";
    public const string AddHeading = "Add an account";
    public const string NoRolesToGive = "There is no role you can give.";
    public const string Role = "Role";
    public const string YourPassword = "Your password";
    public const string Add = "Add";
    public const string AddNote = "The new account changes its password at its first sign-in.";
    public const string AddressHeading = "Panel address";
    public const string ChangeHosted = "Change the hosted name";
    public const string ChangeHostedConfirm = "Move the panel to this name? People who use the old address need the new one.";
    public const string NewClaim = "Make a new claim link";
    public const string UndoNote = "A move of the name to another server can be undone in the panel: Panel settings > Hosted access > Undo.";
    public const string ClaimLabel = "Claim {0}";
    public const string ClaimNote = "Works once, for 15 minutes. Sign in with your Discord account in the Kiln Discord.";
    public const string ClaimStepNote = "Claim the name with the link below (Discord sign-in).";
    public const string ThisPcWaiting = "This PC: the panel is starting";
    public const string ThisPcListening = "This PC: listening on {0}:{1}";
    public const string HostedNotSet = "Hosted access: not set up";
    public const string HostedNotSetDetail = "Optional: a panel name below gives you https://<name>.kiln.nexus from anywhere.";
    public const string OwnerExistsNow = "The owner account exists now: sign in to the panel.";
    public const string OwnerOnly = "Only an owner can change the panel's address.";
    public const string Wait = "Too many actions: try again in {0} s.";
    public const string TypePasswordTwice = "Type the password twice.";
    public const string PasswordsDiffer = "The two passwords are not the same.";
    public const string OwnerCreated = "Owner created: {0}.";
    public const string SignInWhenReady = "Sign in at {0} once the checklist is all done.";
    public const string SignInThisPc = "Sign in to the panel on the server's own computer, or set up hosted access in the panel.";
    public const string TurnOnTwoFactor = "Turn on two-factor sign-in in My account.";
    public const string HostedNotInBuild = "Hosted access is not part of this build.";
    public const string TypePanelName = "Type a panel name.";
    public const string HostedSet = "Hosted access is set up for {0}. Claim the name with the link below.";
    public const string HostedSetNoClaim = "Hosted access is set up for {0}. No claim link right now: make one in the panel or with kilnwarden claim in the console.";
    public const string HostedSetClaimed = "Hosted access is set up for {0}: the relay confirmed this server already holds it. There is nothing to claim.";
    public const string HostedPreviouslyClaimed = "Hosted access is set up for {0}. This server used the name before. Check the hosted access steps for the relay's confirmation.";
    public const string HostedMovingHere = "Hosted access is set up for {0}: the name moves to this server once its 24 hours are up (asked on the claim pages). Nothing to claim.";
    public const string UseHosted = "Use {0} (previously used)";
    public const string NoKnownName = "This server holds no hosted name to use: type a panel name.";
    public const string ClaimExpired = "Your claim link for {0} expired: links work for 15 minutes.";
    public const string FreshClaim = "Make a fresh claim link";
    public const string HostedOffForClaim = "Hosted access is off: set a panel name first.";
    public const string ClaimMade = "A new claim link for {0} is below.";
    public const string NoClaimNow = "No claim link right now: try again in a moment.";
    public const string TypeYourPassword = "Type your own panel password as proof.";
    public const string TypeNewPassword = "Type a password for the new account.";
    public const string AccountAdded = "Account {0} added. It changes its password at its first sign-in.";

    public static string StepLabel(string id, string host) => id switch
    {
        "connected" => "Connected to the relay",
        "claimed" => $"{host} claimed",
        "secure" => "Secure (a trusted certificate)",
        "ready" => $"Ready at https://{host}/",
        _ => id,
    };
}
