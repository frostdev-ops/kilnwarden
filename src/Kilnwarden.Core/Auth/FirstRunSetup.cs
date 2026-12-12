// SPDX-License-Identifier: MIT
using Kilnwarden.Hosting;

namespace Kilnwarden.Auth;

/// <summary>The first-run setup for the console's <c>kilnwarden setup</c> and, since 0.1.5, the game's
/// <c>/kilnwarden setup</c> (Hosting/ConsoleCommands): a new setup link while no owner exists.</summary>
public sealed class FirstRunSetup
{
    private readonly AuthComponent _auth;

    internal FirstRunSetup(AuthComponent auth) => _auth = auth;

    public bool OwnerExists => _auth.OwnerExists;

    /// <summary>A new one-use setup link (an hour), null once the owner exists; <paramref name="where"/>: where it works.</summary>
    public string? NewLink(out string where) => _auth.NewConsoleSetupLink(out where);

    /// <summary>The first-run block with a new one-use link for this computer (an hour); null once the owner exists.</summary>
    public IReadOnlyList<string>? NewBlock() => _auth.NewConsoleBlock();

    /// <summary><c>kilnwarden owner reset &lt;name&gt;</c> (kw-owner-recovery): the answer with a one-time code and link for a new owner
    /// password, or why not. <paramref name="source"/>: who asked (console, console file, host console).</summary>
    public string OwnerReset(string name, string source) => _auth.OwnerResetAnswer(name, source);

    /// <summary>A one-use link to create the owner over hosted access (30 minutes); null once the owner exists.</summary>
    public string? NewHostedLink(string host) => _auth.NewHostedSetupLink(host);

    /// <summary>The game's link to create the owner over hosted access, for <paramref name="caller"/> alone
    /// (<see cref="ConsoleCommands.GameLinkLife"/>); null once the owner exists.</summary>
    public string? NewHostedLink(string host, GameCaller caller) => _auth.NewHostedSetupLink(host, caller);

    /// <summary>The game's answer with a new one-use link where kiln.log's works (this computer, or any with
    /// remoteSetup), for <paramref name="caller"/> alone (<see cref="ConsoleCommands.GameLinkLife"/>); null once the owner
    /// exists.</summary>
    public IReadOnlyList<string>? NewGameBlock(GameCaller caller) => _auth.NewGameBlock(caller);

    /// <summary>kw-claim-flow: whether <paramref name="caller"/>'s last game setup link has expired (they got one, and its
    /// minutes are over), so the next answer can say so.</summary>
    public bool LastGameLinkExpired(GameCaller caller) => _auth.LastGameLinkUntil(caller) is { } u && u <= _auth.Now;

    /// <summary>Null when <paramref name="caller"/> may ask in the game now (the ask counts), else how long to wait.</summary>
    public TimeSpan? GameWait(GameCaller caller) => _auth.GameWait(caller);

    /// <summary>The audit log's entry for a refused ask in the game (<paramref name="why"/>: owner_exists, rate_limited).</summary>
    public void AuditGame(GameCaller caller, string why) => _auth.AuditGame(caller, why);
}
