// SPDX-License-Identifier: MIT
using System.Text;
using Kilnwarden.Config;
using Kilnwarden.Setup;

namespace Kilnwarden.Hosting;

/// <summary>A player who typed <c>/kilnwarden setup</c> in the game's chat (0.1.5): their name and SteamID64 (0 when
/// Kiln does not know it), for the rate limit and the audit log.</summary>
public sealed record GameCaller(string Name, ulong SteamId)
{
    /// <summary>The rate limit's key: the Steam id, else the name.</summary>
    internal string Key => SteamId != 0 ? $"steam:{SteamId}" : $"name:{Name}";

    /// <summary>A player's name for a log line or the audit log: control characters become '?', so it can't forge a line.</summary>
    internal static string Clean(string name) => string.Concat(name.Select(c => char.IsControl(c) ? '?' : c));
}

/// <summary>One console line's answer, as an entry of Kiln's &lt;name&gt;.result.json: whether it ran to its end, the
/// lines it sent back, and why not (<c>ParseError</c>: the line did not match the command).</summary>
public sealed record ConsoleAnswer(bool Ok, IReadOnlyList<string> Output, string? Error = null, bool ParseError = false);

/// <summary>The server console's <c>kilnwarden</c> command (<c>webadmin</c> is its old name). On a rented game server it
/// works with file access alone: a text file <c>kiln/control/console/&lt;name&gt;.cmd</c> (Kiln's console folder) or,
/// since 0.1.5, <c>&lt;name&gt;.txt</c> (<see cref="ConsoleFolder"/>, for hosts that refuse <c>.cmd</c> uploads) holding
/// <c>kilnwarden setup</c>, uploaded over FTP, and its answer in <c>&lt;name&gt;.result.json</c> next to it; also the
/// host's web console and <c>kilnctl cmd</c>. Since 0.1.5 a player with the server's admin rights may type
/// <c>/kilnwarden setup</c> in the game while no owner exists (<see cref="GameSetup(WebAdminHost?, GameCaller, bool)"/>). These build the answers' text.</summary>
public static class ConsoleCommands
{
    /// <summary>How long the game's setup link works (0.1.5): shorter than the console's, as it is shown on a game screen
    /// (which may be streamed or captured) and reaches the player over the game's own connection.</summary>
    public static readonly TimeSpan GameLinkLife = TimeSpan.FromMinutes(15);

    /// <summary>Why the panel is off when the mod did not start it (0.1.2: the old name's copy is still installed), so
    /// the console says exactly what to do instead of "not running".</summary>
    public static string? Off { get; set; }

    private static string NotRunning => Off ?? $"{Product.Name} is not running (see kiln.log)";

    /// <summary><c>kilnwarden setup</c>: what to do next. While no owner exists: the first-run block with a new link for
    /// this computer (an hour; the one in kiln.log keeps working), or during the hosted setup its checklist and, once
    /// the name is secure, the link to create the owner there. <c>kilnwarden setup hosted &lt;name&gt;</c>: hosted access
    /// for that name, with the claim link.</summary>
    public static string Setup(WebAdminHost? host, string what = "", string name = "") =>
        SetupAsync(host, what, name).GetAwaiter().GetResult();

    public static async Task<string> SetupAsync(WebAdminHost? host, string what, string name)
    {
        try
        {
            return what.Trim().ToLowerInvariant() switch
            {
                "" => SetupText(host),
                "hosted" => host?.Services.TryGet<SetupComponent>() is { } setup ? await setup.ConsoleHostedAsync(name).ConfigureAwait(false) : NotRunning,
                _ => SetupTexts.SetupUsage,
            };
        }
        catch (InvalidOperationException) { return $"{Product.Name} is still starting; try again in a few seconds."; }
        catch (ArgumentException e) { return $"Not saved: {e.Message}"; }
        catch (Http.HttpError e) { return e.Message; }
    }

    private static string SetupText(WebAdminHost? host)
    {
        if (host?.Services.TryGet<Auth.FirstRunSetup>() is not { } first) return NotRunning;
        var setup = host.Services.TryGet<SetupComponent>();
        if (first.OwnerExists)
            return setup?.Progress.Done == false
                ? $"Your owner account exists. Finish the setup in the panel: {Addresses(host)}"
                : $"Set up. Sign in at {Addresses(host)}. Lost the owner's password? kilnwarden owner reset <name> gives a one-time link for a new one.";
        if (host.Endpoints.Count == 0) return $"{Product.Name} is not listening yet; try again in a few seconds.";
        if (setup?.ConsoleHostedProgress(h => first.NewHostedLink(h)) is { } hosted) return hosted;
        if (first.NewBlock() is { } block) return string.Join("\n", block);
        return first.OwnerExists ? SetupText(host) : $"{Product.Name} cannot make a setup link now (see kiln.log).";
    }

    /// <summary><c>/kilnwarden setup</c> typed in the game by <paramref name="caller"/>, whom Kiln has checked for the
    /// server's admin rights (CommandPermission.Admin: the user group's kick/ban right, or permissions.json). The mod sends
    /// the answer to that player alone, in a private chat line. While no owner exists: the link to create the owner (one
    /// use, <see cref="GameLinkLife"/>), or during the hosted setup its checklist and, once the name is secure, the link
    /// there. Once the owner exists it makes no link and points to the panel's own way in (Users and roles). Rate limited
    /// (one ask every 30 seconds per player, 10 every 10 minutes in all) and audited; the link is never written to
    /// kiln.log or any other log.</summary>
    public static string GameSetup(WebAdminHost? host, GameCaller caller) => GameSetup(host, caller, window: false);

    /// <summary>0.2.0: with <paramref name="window"/> (the player's game shows Kilnwarden's window to them: Kiln
    /// 0.2.0-dev.31.33 or later there) the answer starts with a line pointing to Kiln menu > Server > Kilnwarden; the rest
    /// is 0.1.5's answer, link included, unchanged (vanilla and older clients get exactly that).</summary>
    public static string GameSetup(WebAdminHost? host, GameCaller caller, bool window)
    {
        string text;
        try { text = GameSetupText(host, caller); }
        catch (InvalidOperationException) { text = $"{Product.Name} is still starting; try again in a few seconds."; }
        return window ? SetupTexts.GameWindowFirst + "\n" + text : text;
    }

    private static string GameSetupText(WebAdminHost? host, GameCaller caller)
    {
        if (host?.Services.TryGet<Auth.FirstRunSetup>() is not { } first) return NotRunning;
        if (first.OwnerExists)
        {
            first.AuditGame(caller, "owner_exists");
            return SetupTexts.GameOwnerExists(PublicAddress(host));
        }
        if (host.Endpoints.Count == 0) return $"{Product.Name} is not listening yet; try again in a few seconds.";
        if (first.GameWait(caller) is { } wait)
        {
            first.AuditGame(caller, "rate_limited");
            return SetupTexts.GameWait(wait);
        }
        var setup = host.Services.TryGet<SetupComponent>();
        // kw-claim-flow (JaceTheGrayOne): a link typed in too late; this answer says so when it carries a fresh one
        var expired = first.LastGameLinkExpired(caller);
        string? fresh = null;
        if (setup?.ConsoleHostedProgress(h => fresh = first.NewHostedLink(h, caller), game: true) is { } hosted)
            return fresh is not null && expired ? SetupTexts.GameLinkExpired + "\n" + hosted : hosted;
        if (first.NewGameBlock(caller) is not { } block)
        {
            if (!first.OwnerExists) return $"{Product.Name} cannot make a setup link now (see kiln.log).";
            first.AuditGame(caller, "owner_exists");
            return SetupTexts.GameOwnerExists(PublicAddress(host));
        }
        return expired ? SetupTexts.GameLinkExpired + "\n" + string.Join("\n", block) : string.Join("\n", block);
    }

    /// <summary>The panel's hosted address (relay.json's host while hosted access is on), or null.</summary>
    private static string? PublicAddress(WebAdminHost host) =>
        host.Services.TryGet<Relay.RelayStatus>()?.Describe() is { Enabled: true, Host.Length: > 0 } r ? $"https://{r.Host}/" : null;

    /// <summary><c>kilnwarden claim</c>: a claim link for relay.json's host, for the relay's Discord claim pages (a rented
    /// game server's owner, who can't reach the panel before the name is registered, gets it from the answer file over
    /// FTP). Never written to kiln.log: whoever opens the link first may claim the name for this server.</summary>
    public static string Claim(WebAdminHost? host)
    {
        try { return ClaimText(host); }
        catch (InvalidOperationException) { return $"{Product.Name} is still starting; try again in a few seconds."; }
    }

    private static string ClaimText(WebAdminHost? host)
    {
        if (host?.Services.TryGet<Relay.RelayClaims>() is not { } claims) return NotRunning;
        var link = claims.Make("console");
        if (link.Error is { } error) return $"No claim link: {error} (kilnwarden setup hosted <name> sets the name).";
        host.Services.TryGet<Security.IAuditSink>()?.Record(new Security.AuditEntry(DateTimeOffset.UtcNow, "", "console", "core.relay.claim_link",
            new System.Text.Json.Nodes.JsonObject { ["host"] = link.Host, ["fingerprint"] = link.Fingerprint, ["source"] = "console" }, true, null, 0, null));
        var s = new StringBuilder();
        // kw-claim-flow: a name this server holds already needs no claim; the link is still given (to tie the name to a
        // Discord account, or manage it on the claim pages)
        if (host.Services.TryGet<SetupComponent>()?.HeldNow(link.Host) == true)
            s.Append($"{link.Host} is already this server's name: no claim is needed. A link anyway, to manage it on the claim pages: ");
        s.Append($"Claim {link.Host} for this server: open this link yourself and sign in with the Discord account that should own " +
                 $"the name (a member of the Kiln Discord; one name per account; a name you hold for another server is given up in the same step). " +
                 $"It works once, for 15 minutes: {link.Url}");
        s.Append($" -- This server's relay key: SHA-256 {link.Fingerprint}.");
        foreach (var w in link.Warnings) s.Append($" -- Note: {w}.");
        return s.ToString();
    }

    /// <summary><c>kilnwarden owner reset &lt;name&gt;</c> (kw-owner-recovery): a one-time link and code that set a new password on
    /// that owner account, for an owner who lost it (AuthService.NewOwnerReset). The server console only: the console
    /// itself, a hosting game's console, a console file over FTP; whoever runs those controls the server. Never written
    /// to kiln.log.</summary>
    public static string OwnerReset(WebAdminHost? host, string name, string source)
    {
        try
        {
            return host?.Services.TryGet<Auth.FirstRunSetup>() is { } first ? first.OwnerReset(name, source) : NotRunning;
        }
        catch (InvalidOperationException) { return $"{Product.Name} is still starting; try again in a few seconds."; }
    }

    /// <summary><c>kilnwarden status</c>: a checklist of what is done and what is left, with the next step's exact action.</summary>
    public static string Status(WebAdminHost? host)
    {
        try { return StatusText(host); }
        catch (InvalidOperationException) { return $"{Product.Name} is still starting; try again in a few seconds."; }
    }

    private static string StatusText(WebAdminHost? host)
    {
        if (host is null) return NotRunning;
        // the addresses only: the certificate's fingerprint is in kiln.log's "panel at" line and in Panel settings
        var running = host.Endpoints.Count == 0 ? "not listening yet" : Addresses(host);
        var owner = host.Services.TryGet<Auth.FirstRunSetup>()?.OwnerExists == true;
        var setup = host.Services.TryGet<SetupComponent>();
        var steps = setup?.StatusSteps(out _, out _);
        var route = setup?.Progress.Route ?? "";
        var hostName = host.Services.TryGet<Relay.RelayStatus>()?.Describe() is { Enabled: true } r ? r.Host : setup?.Progress.OwnHost ?? "";
        var extra = host.Services.TryGet<Relay.RelayMoves>()?.Describe();
        if (host.Settings.Current.RemoteSetup && !owner) extra = (extra is null ? "" : extra + "; ") + "settings.json remoteSetup is on";
        return SetupTexts.Status(running, steps, route, hostName, owner, setup?.Progress.Done ?? owner, extra);
    }

    /// <summary>A console line for the dev host (tools/devhost reads kiln/control/console like Kiln does): the
    /// <c>kilnwarden</c> commands with their arguments; null for anything else.</summary>
    public static string? Run(WebAdminHost? host, string line)
    {
        var words = line.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (words.Length < 2 || words[0] is not ("kilnwarden" or "webadmin")) return null;
        return words[1] switch
        {
            "setup" => Setup(host, words.ElementAtOrDefault(2) ?? "", words.ElementAtOrDefault(3) ?? ""),
            "status" => Status(host),
            "claim" => Claim(host),
            "owner" when words.ElementAtOrDefault(2) == "reset" => OwnerReset(host, words.ElementAtOrDefault(3) ?? "", "console"),
            _ => null,
        };
    }

    /// <summary>One line of a console file (<see cref="ConsoleFolder"/>'s <c>&lt;name&gt;.txt</c>, 0.1.5) if it is one of
    /// Kilnwarden's commands, read as Kiln reads it in a <c>.cmd</c> file: an optional leading <c>/</c>, the words in any
    /// case, <c>kilnwarden</c> or <c>webadmin</c> then <c>setup [hosted &lt;name&gt;]</c>, <c>status</c> or
    /// <c>claim</c>, or (kw-owner-recovery) <c>owner reset &lt;name&gt;</c>; the answer's lines as Kiln splits a reply. Null for any other
    /// line (Kiln's own commands, other mods'). <paramref name="source"/>: who ran it, for owner reset's audit entry.</summary>
    public static ConsoleAnswer? RunLine(WebAdminHost? host, string line, string source = "console file")
    {
        var words = Words(line);
        if (words.Count == 0 || !(words[0].Equals("kilnwarden", StringComparison.OrdinalIgnoreCase) || words[0].Equals("webadmin", StringComparison.OrdinalIgnoreCase)))
            return null;
        const string expected = "setup | status | claim | owner reset <name>";
        if (words.Count == 1) return new ConsoleAnswer(false, [], $"incomplete command, expected {expected}", ParseError: true);
        var sub = words[1].ToLowerInvariant();
        var most = sub is "setup" or "owner" ? 4 : 2;  // setup [what] [name]; owner reset <name>; status and claim take nothing
        if (sub is not ("setup" or "status" or "claim" or "owner")) return new ConsoleAnswer(false, [], $"unknown '{words[1]}', expected {expected}", ParseError: true);
        if (sub == "owner" && !string.Equals(words.ElementAtOrDefault(2), "reset", StringComparison.OrdinalIgnoreCase))
            return new ConsoleAnswer(false, [], "expected kilnwarden owner reset <name>", ParseError: true);
        if (words.Count > most) return new ConsoleAnswer(false, [], $"too many arguments: '{string.Join(' ', words.Skip(most))}'", ParseError: true);
        var text = sub switch
        {
            "setup" => Setup(host, words.ElementAtOrDefault(2) ?? "", words.ElementAtOrDefault(3) ?? ""),
            "status" => Status(host),
            "owner" => OwnerReset(host, words.ElementAtOrDefault(3) ?? "", source),
            _ => Claim(host),
        };
        return new ConsoleAnswer(true, [.. text.Replace("\r\n", "\n").Split('\n').Select(l => l.TrimEnd()).Where(l => l.Length > 0)]);
    }

    /// <summary>The words of a command line: an optional leading <c>/</c> (Kiln's prefix), split at white space, a
    /// "quoted word" as one.</summary>
    private static List<string> Words(string line)
    {
        var s = line.Trim();
        if (s.StartsWith('/')) s = s[1..];
        var words = new List<string>();
        var i = 0;
        while (i < s.Length)
        {
            if (char.IsWhiteSpace(s[i]))
            {
                i++;
                continue;
            }
            if (s[i] == '"')
            {
                var end = s.IndexOf('"', i + 1);
                if (end < 0) end = s.Length;
                words.Add(s[(i + 1)..end]);
                i = end + 1;
                continue;
            }
            var start = i;
            while (i < s.Length && !char.IsWhiteSpace(s[i])) i++;
            words.Add(s[start..i]);
        }
        return words;
    }

    private static string Addresses(WebAdminHost host)
    {
        var all = host.Endpoints.Select(e => e.ToString()).ToList();
        if (host.Services.TryGet<Relay.RelayStatus>()?.Describe() is { Enabled: true, Host.Length: > 0 } r) all.Insert(0, $"https://{r.Host}/");
        return string.Join(" ", all.Distinct());
    }
}
