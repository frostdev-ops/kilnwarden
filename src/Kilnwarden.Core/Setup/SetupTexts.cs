// SPDX-License-Identifier: MIT
using System.Text;

namespace Kilnwarden.Setup;

/// <summary>What kiln.log and the server console say about the setup (0.1.2): short, one thing to do at a time.</summary>
public static class SetupTexts
{
    public const string HostedUsage = "Type: kilnwarden setup hosted <name>, with a name of 3 to 40 letters, digits or dashes (your panel's address becomes https://<name>.kiln.nexus).";
    public const string SetupUsage = "Type kilnwarden setup, or kilnwarden setup hosted <name> for a server you can't open a browser on.";
    public const string Terms = "Going on accepts Let's Encrypt's terms: https://letsencrypt.org/repository/";

    /// <summary>The block kiln.log and <c>kilnwarden setup</c> show while there is no owner: three lines.</summary>
    /// <param name="link">The setup link (kiln.log's, or a new one from the console).</param>
    /// <param name="anyMachine">settings.json remoteSetup is on: the link works from other machines too.</param>
    /// <param name="hostedOn">Hosted access is already set up (relay.json): the console command is plain kilnwarden setup.</param>
    public static IReadOnlyList<string> FirstStart(string link, bool anyMachine, bool hostedOn) =>
    [
        $"{Product.Name}: set up your panel (about 2 minutes).",
        anyMachine ? $"  From any browser, open {link}" : $"  On this computer, open {link}",
        hostedOn
            ? "  No browser on this computer (a rented server)? In the server console, type: kilnwarden setup"
            : "  No browser on this computer (a rented server)? In the server console, type: kilnwarden setup hosted <a name for your panel>",
    ];

    public static string HostedStarted(string host, string? claimUrl, bool ownerExists, string? held = null)
    {
        var s = new StringBuilder();
        s.Append($"Hosted access: your panel's address will be https://{host}/").Append('\n');
        if (claimUrl is not null)
            s.Append($"1. Claim the name with Discord (open it yourself; it works once, for 15 minutes): {claimUrl}").Append('\n')
             .Append("   Already this server's name (its key)? Then no claim is needed: it connects by itself within seconds, and kilnwarden status shows it claimed.")
             .Append('\n');
        else if (held == Relay.RelayClaims.Moving) s.Append("1. The name is moving to this server after the 24-hour wait. The server will connect automatically.").Append('\n');
        else if (held == Relay.RelayClaims.PreviouslyClaimed)
            s.Append("1. This server used the name before. The relay has yet to confirm it. Check kilnwarden status for the next step.").Append('\n');
        else s.Append("1. The name is already this server's: nothing to claim, it is used as it is.").Append('\n');
        s.Append(ownerExists
            ? $"2. Once kilnwarden status shows the address is ready, open https://{host}/ and sign in."
            : "2. Once the address is ready, type kilnwarden setup again for the link to create your account.").Append('\n');
        s.Append(Terms);
        return s.ToString();
    }

    /// <summary><c>kilnwarden setup</c> during the console's hosted setup: where it is, and the account link once ready.
    /// <paramref name="game"/>: the game's <c>/kilnwarden setup</c> (0.1.5), its link on a line of its own, working for
    /// <paramref name="minutes"/>.</summary>
    public static string HostedProgress(string host, IReadOnlyList<SetupStep> steps, string? link, bool game = false, int minutes = 30)
    {
        var s = new StringBuilder();
        if (link is not null)
        {
            s.Append(game
                ? $"Ready. Open this link to create your owner account (it works once, for {minutes} minutes):\n{link}"
                : $"Ready. Open this link to create your owner account (it works once, for {minutes} minutes): {link}").Append('\n');
            s.Append($"Then bookmark https://{host}/");
            return s.ToString();
        }
        s.Append($"Setting up https://{host}/ :").Append('\n');
        foreach (var step in steps) s.Append("  " + Line(step, host)).Append('\n');
        s.Append("Next: " + Next(steps, host, ownerExists: false, game));
        return s.ToString();
    }

    // ------------------------------------------------------------------------ the game's /kilnwarden setup (0.1.5)

    /// <summary>The game's <c>/kilnwarden setup</c> while no owner exists and hosted access is not set up: the link (on a
    /// line of its own, to type into a browser), where it works, and the way for a rented server.</summary>
    public static IReadOnlyList<string> GameFirstStart(string link, int minutes, bool anyMachine)
    {
        if (anyMachine) return [$"{Product.Name}: open this link in any browser to create your owner account. It works once, for {minutes} minutes:", link];
        return
        [
            $"{Product.Name}: open this link in a browser on the server's own computer to create your owner account. It works once, for {minutes} minutes:",
            link,
            "A rented server? Set up hosted access first: upload a text file kiln/control/console/setup.txt holding " +
            "kilnwarden setup hosted <a name for your panel>, read setup.result.txt (or .json) next to it, then type /kilnwarden setup again.",
        ];
    }

    /// <summary>The game's <c>/kilnwarden setup</c> once the owner exists: no link, the panel's own way in instead.</summary>
    public static string GameOwnerExists(string? address) =>
        $"{Product.Name} is set up: it has an owner account, so it makes no more setup links. For an account of your own, ask the owner " +
        "to add you in the panel (Users and roles > New account), or to switch on Discord sign-in for helpers." +
        (address is null ? "" : $" The panel: {address}") + " " + OwnerLostPassword;

    /// <summary>kw-owner-recovery: where an owner who lost the password gets a new one (the game's answers, the in-game window, the
    /// console's <c>kilnwarden setup</c>).</summary>
    public const string OwnerLostPassword =
        "Owner lost the password? Run kilnwarden owner reset <name> in the server console (or upload it in a text file to " +
        "kiln/control/console over FTP): the answer has a one-time link for a new password.";

    /// <summary><c>kilnwarden owner reset</c> typed in the game's chat or run from the panel's own Commands page: the
    /// server console only (kw-owner-recovery).</summary>
    public const string OwnerResetConsoleOnly =
        "kilnwarden owner reset works in the server console only (a text file uploaded to kiln/control/console over FTP, the " +
        "Kiln Launcher's server console, another tool with the server's admin token, or the console of a game that hosts the " +
        "world): running the server is the proof that " +
        "replaces the lost password.";

    /// <summary>The answer of <c>kilnwarden owner reset &lt;name&gt;</c> (kw-owner-recovery) with its code: the links (each on a line
    /// of its own), the code itself for the /reset page, how long it works, and that it is private.</summary>
    public static IReadOnlyList<string> OwnerReset(string account, IReadOnlyList<string> links, string code, int minutes, bool twoFactor)
    {
        var lines = new List<string>
        {
            $"A one-time link to set a new password for the owner account '{account}'. It works once, for {minutes} minutes. " +
            "Keep it private: whoever opens it can set that password.",
        };
        for (var i = 0; i < links.Count; i++) lines.Add((i == 0 ? "Open: " : "Or: ") + links[i]);
        lines.Add($"{(links.Count == 0 ? "Open" : "Or open")} /reset on the panel and paste this code: {code}");
        lines.Add("Setting the new password signs the account out everywhere; then sign in with it." +
                  (twoFactor ? " Two-factor stays on: you still need the code from your app (or a recovery code)." : ""));
        return lines;
    }

    /// <summary>kw-claim-flow: the first line of the game's answer when the player's last link expired before they used it.</summary>
    public static readonly string GameLinkExpired =
        $"Your last link expired (links from the game work {(int)Hosting.ConsoleCommands.GameLinkLife.TotalMinutes} minutes). Here is a fresh one:";

    /// <summary>The game's <c>/kilnwarden setup</c> asked again too soon.</summary>
    public static string GameWait(TimeSpan wait) =>
        $"Wait {Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds))} seconds, then type /kilnwarden setup again.";

    /// <summary>The game's <c>/kilnwarden setup</c> with words after it.</summary>
    public const string GameUsage = "In the game, type just /kilnwarden setup.";

    /// <summary><c>kilnwarden setup hosted</c> from where it may not run: the game (its claim link is far too long to type
    /// from the chat), or a remote tool without the console's rights.</summary>
    public const string HostedConsoleOnly =
        "kilnwarden setup hosted <name> runs from the server console only, or from a console file: upload a text file " +
        "kiln/control/console/setup.txt holding that line, then read setup.result.txt (or .json) next to it.";

    /// <summary><c>kilnwarden status</c>: the checklist and the next step's exact action.</summary>
    public static string Status(string running, IReadOnlyList<SetupStep>? steps, string route, string host, bool ownerExists, bool done, string? extra)
    {
        var s = new StringBuilder($"{Product.Name} {Product.Version}");
        s.Append('\n');
        s.Append($"  [x] Running: {running}").Append('\n');
        if (steps is not null)
            foreach (var step in steps) s.Append("  " + Line(step, host)).Append('\n');
        else if (route == "launcher") s.Append("  [x] Opened with the Kiln Launcher (Servers > your server > Open web panel)").Append('\n');
        s.Append(ownerExists ? "  [x] Owner account" : "  [ ] Owner account").Append('\n');
        if (extra is not null) s.Append("  " + extra).Append('\n');
        string next;
        if (steps is not null && steps.Any(x => x.State != "done")) next = Next(steps, host, ownerExists);
        else if (!ownerExists) next = steps is null ? "type kilnwarden setup for your setup link." : "type kilnwarden setup for the link to create your owner account.";
        else if (!done) next = $"finish the setup in the panel{(host.Length > 0 ? $" at https://{host}/" : "")}.";
        else next = "nothing. Everything is set up.";
        s.Append("Next: " + next);
        return s.ToString();
    }

    private static string Label(SetupStep step, string host) => step.Id switch
    {
        "connected" => "Connected to hosted access",
        "claimed" => $"Name claimed ({host})",
        "secure" => "Secure",
        "ready" => $"Ready at https://{host}/",
        "found" => $"Address found ({host})",
        "reachable" => "Reachable",
        _ => step.Id,
    };

    private static string Line(SetupStep step, string host)
    {
        var label = Label(step, host);
        return step.State switch
        {
            "done" => $"[x] {label}",
            "failed" => $"[!] {label}: {step.Problem?.Title} {step.Problem?.Fix}" + (step.Problem?.Detail is { } d ? $" (details: {d})" : ""),
            "working" => $"[ ] {label}: working on it...",
            _ when step.Note == "claim" => $"[ ] {label}: waiting for your claim",
            _ when step.Note == "moving" => $"[ ] {label}: the name moves to this server after its 24 hours",
            _ => $"[ ] {label}",
        };
    }

    private static string Next(IReadOnlyList<SetupStep> steps, string host, bool ownerExists, bool game = false)
    {
        var first = steps.First(x => x.State != "done");
        if (first.State == "failed") return first.Problem?.Fix ?? "see above.";
        if (game)
            return first.Id switch
            {
                "claimed" when first.Note == "claim" =>
                    "open the claim link and sign in with Discord. No link, or it expired? Open Kiln menu > Server > Kilnwarden in the game for a fresh one in " +
                    $"one step, or run kilnwarden setup hosted {PanelNames.LabelOf(host)} in the server console (or upload it as kiln/control/console/setup.txt).",
                "claimed" when first.Note == "moving" => "wait: the name switches to this server by itself.",
                "secure" or "ready" => "wait about a minute, then type /kilnwarden setup again.",
                _ => "wait a few seconds, then type /kilnwarden setup again.",
            };
        return first.Id switch
        {
            "claimed" when first.Note == "claim" => $"open the claim link and sign in with Discord. No link, or it expired? Type kilnwarden setup hosted {PanelNames.LabelOf(host)}",
            "claimed" when first.Note == "moving" => "wait: the name switches to this server by itself.",
            "secure" or "ready" => ownerExists ? "wait about a minute, then type kilnwarden status again." : "wait about a minute, then type kilnwarden setup again.",
            _ => "wait a few seconds, then type kilnwarden status again.",
        };
    }

    /// <summary>The old name's copy is still installed (0.1.2: said in the console and on the panel's address).</summary>
    public static string OldCopy(string where) =>
        $"{Product.Name} is off: Kiln Web Admin, its old name, is still installed. Stop the server, delete the folder {where}, then start the server again. " +
        $"Your accounts and settings are kept: {Product.Name} moves them over.";

    /// <summary>0.2.0: the first line of /kilnwarden setup's answer on a game that shows Kilnwarden's window.</summary>
    public const string GameWindowFirst = "Kilnwarden: open Kiln menu > Server > Kilnwarden to set it up in the game (no browser needed). Or, as before:";
}
