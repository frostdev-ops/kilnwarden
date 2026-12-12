// SPDX-License-Identifier: MIT
// The Kiln side: OnLoad builds the environment and starts the host on a pool thread (nothing slow on the tick thread);
// Tick.Pre drains the game-thread queue; OnUnload stops the host in the step 0 order and releases every socket, thread,
// timer and file (KILN106).
using System.Diagnostics;
using Kilnwarden.Hosting;

namespace Kilnwarden;

public sealed class WebAdminMod : Mod
{
    private WebAdminHost? _host;
    private GameThreadQueue? _game;
    private LegacyNotice? _notice;
    private ConsoleFolder? _consoleFiles;
#if KILN_SERVER_UI
    // 0.2.0: the in-game window (Kiln menu > Server > Kilnwarden; GameWindow/GameWindowHost.cs)
    private GameWindowHost.GameWindowHost? _gameWindow;
#endif
#if KILN_MAP_OFFERS
    // 0.2.7: "Place a Flame Altar here" on the game's own map (GameMap/MapOfferBinding.cs, Ops/AltarMapOffer.cs)
    private Ops.AltarMapOffer? _mapOffer;
#endif
#if LAB
    private Lab.LabProbe? _lab;
    private PacingHandler? _pacing;
#endif

    /// <summary>The components after core, in start order: the shared first-party list (Hosting/FirstPartyComponents).</summary>
    internal static IEnumerable<IWebAdminComponent> Components() => FirstPartyComponents.All();

    public override void OnLoad()
    {
        var sw = Stopwatch.StartNew();
        // 0.1.5: kiln/control/console/<name>.txt for hosts that refuse .cmd uploads (ConsoleFolder; JaceTheGrayOne on Nexus
        // Mods), first of all, so it also says what to delete while the old name's copy keeps the panel off
        _consoleFiles = new ConsoleFolder(WebAdminEnvironment.ConsoleDirectoryOf(Context.DataDirectory),
            line => ConsoleCommands.RunLine(Volatile.Read(ref _host), line), new KilnLog(Log));
        _consoleFiles.Start(TimeSpan.FromSeconds(1));
        // after the rename from Kiln Web Admin (kiln-webadmin): never two copies, and the old data folder moves over once.
        // Kiln's mod list knows a copy loaded from any folder (or the profile), loaded before this one or waiting for its turn.
        var kilnHasIt = Context.Info.Id != LegacyInstall.OldModId &&
                        Mods.Get(LegacyInstall.OldModId) is { State: ModState.Pending or ModState.Loaded or ModState.Disabled } oldEntry
            ? oldEntry.Directory : null;
        if (LegacyInstall.ActiveOldModFolder(Context.Info.Directory, kilnHasIt) is { } oldFolder)
        {
            var where = string.Equals(Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(oldFolder))),
                Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(Context.Info.Directory))), StringComparison.OrdinalIgnoreCase)
                ? $"kiln/mods/{Path.GetFileName(Path.TrimEndingDirectorySeparator(oldFolder))}" : oldFolder;
            // 0.1.2: say exactly what to delete in kiln.log, in the console's answers and on the panel's own address
            ConsoleCommands.Off = Setup.SetupTexts.OldCopy(where);
            Log.Error($"{Product.Name}: {ConsoleCommands.Off}");
            _notice = LegacyNotice.TryStart(Context.DataDirectory,
                WebAdminEnvironment.QueryPortOf(ServerFolder()), ConsoleCommands.Off,
                m => Log.Info($"{Product.Name}: {m}"));
            return;
        }
        var (migration, moved) = LegacyInstall.MigrateDataFolder(Context.DataDirectory);
        switch (migration)
        {
            case LegacyInstall.Migration.Moved: Log.Info($"{Product.Name}: {moved}"); break;
            case LegacyInstall.Migration.BothKept: Log.Warn($"{Product.Name}: {moved}"); break;
            case LegacyInstall.Migration.Failed: Log.Error($"{Product.Name}: {moved}"); return;
        }
        _game = new GameThreadQueue();
        Context.Tick.Pre += OnPre;
        var env = new WebAdminEnvironment
        {
            DataDirectory = Context.DataDirectory,
            ModDirectory = Context.Info.Directory,
            // 0.3.0: the web app and kwtls through Context.Files (a .kiln package's files are not on disk)
            ModFiles = new KilnModFiles(Context.Files),
            ServerDirectory = ServerFolder(),
            ModVersion = Context.Info.Version,
            KilnVersion = Game.KilnVersion,
            Log = new KilnLog(Log),
            GameThread = _game,
        };
        IEnumerable<IWebAdminComponent> components = Components();
#if LAB
        _lab = new Lab.LabProbe(Context.DataDirectory);
        components = components.Append(_lab);
        Context.Tick.Pre += OnLabPre;
        Context.Tick.Post += OnLabPost;
        if (_lab.OnlinePacing)
            _pacing = Pacing.OnServerWait(static (ref long ns) =>
            {
                if (ns > Pacing.ServerOnlineWaitNs) ns = Pacing.ServerOnlineWaitNs;
            });
#endif
        _host = new WebAdminHost(env, components);
        _host.Start();
#if KILN_SERVER_UI
        _gameWindow = GameWindowHost.GameWindowHost.Start(() => Volatile.Read(ref _host), Log, Context.Scheduler);
#endif
#if KILN_MAP_OFFERS
        _mapOffer = GameMap.MapOfferBinding.Start(() => Volatile.Read(ref _host), Log);
#endif
        Log.Info($"{Product.Name} {Context.Info.Version}: starting in the background (OnLoad {sw.Elapsed.TotalMilliseconds:F1} ms)");
    }

    private void OnPre(in TickInfo tick) => _game?.Drain();

    /// <summary>The server's folder (enshrouded_server.json, kiln/). 0.3.0: found as Kiln finds it (KILN_ROOT, else the
    /// folder above kiln/host/, where Kiln.Api is), since the mod is no longer always a folder in kiln/mods: a .kiln
    /// package is a file there, or in the launcher's library. Else from the mod's place in kiln/mods (the test harness).</summary>
    private string ServerFolder()
    {
        var root = Environment.GetEnvironmentVariable("KILN_ROOT");
        if (!string.IsNullOrEmpty(root) && Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(root))) is { } server)
            return server;
        var host = Path.GetDirectoryName(typeof(Mod).Assembly.Location);
        if (!string.IsNullOrEmpty(host) && string.Equals(Path.GetFileName(host), "host", StringComparison.OrdinalIgnoreCase) &&
            Path.GetDirectoryName(Path.GetDirectoryName(host)) is { } fromHost)
            return fromHost;
        // kiln/mods/kilnwarden (a folder) or kiln/mods/kilnwarden.kiln (a package): two folders up from kiln/mods
        var mods = Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(Context.Info.Directory)))!;
        return Path.GetFullPath(Path.Combine(mods, "..", ".."));
    }

    // Each command also answers to its old first word, webadmin (Kiln Web Admin's name; the claim page and older notes
    // say "webadmin claim").
    // The server console (the console folder kiln/control/console/<name>.cmd, or <name>.txt since 0.1.5, which work over
    // FTP, and kilnctl cmd): on a rented game server without a browser on the machine, this is how the owner gets the
    // first setup link. 0.1.2: "kilnwarden setup hosted <name>" sets up hosted access from the console alone.
    // 0.1.5 (JaceTheGrayOne on Nexus Mods): "/kilnwarden setup" in the game too, for a player with the server's admin
    // rights (Kiln's admin check: the user group's kick/ban right, or permissions.json's node): the link to create the
    // owner comes back in a chat line to that player alone, while no owner exists (ConsoleCommands.GameSetup). Every
    // other kilnwarden command, "setup hosted" included, and the old name stay console-only: Kiln refuses them to
    // anyone below the console's level, and "setup hosted" from a source Kiln let past "setup" only (the game, a web
    // panel's admin capped at Admin) falls through to the words of "setup" here, where it is refused.
    [Command("kilnwarden setup", Description = "what to do next to set up the panel (in the game: admins, until the owner exists); " +
                                               "\"kilnwarden setup hosted <name>\" for a server without a browser",
        Permission = CommandPermission.Admin, Node = "kilnwarden.command.kilnwarden.setup")]
    [Command("webadmin setup", Description = "the old name of kilnwarden setup",
        Permission = CommandPermission.Console)]
    private string SetupCommand(CommandContext c, string what = "", string name = "")
    {
        if (what.Equals("hosted", StringComparison.OrdinalIgnoreCase)) return Setup.SetupTexts.HostedConsoleOnly;
        if (InGame(c.Source))
            return what.Length > 0 ? Setup.SetupTexts.GameUsage
                : ConsoleCommands.GameSetup(Volatile.Read(ref _host), new GameCaller(c.Source.Name, c.Source.SteamId), WindowShows(c.Source));
        return ConsoleCommands.Setup(_host, what, name);
    }

    [Command("kilnwarden setup hosted", Description = "hosted access for <name> (https://<name>.kiln.nexus) and the link to claim it",
        Permission = CommandPermission.Console)]
    [Command("webadmin setup hosted", Description = "the old name of kilnwarden setup hosted",
        Permission = CommandPermission.Console)]
    private async Task SetupHostedCommand(CommandContext c, string name = "") =>
        c.Reply(InGame(c.Source) ? Setup.SetupTexts.HostedConsoleOnly : await ConsoleCommands.SetupAsync(_host, "hosted", name));

    /// <summary>0.2.0: the player's game shows Kilnwarden's window to them (Kiln 0.2.0-dev.31.33 or later on their game,
    /// and they may use it now): the chat answer then starts by pointing there.</summary>
    private bool WindowShows(CommandSource s)
    {
#if KILN_SERVER_UI
        return _gameWindow?.Shows(s.Player, s.Name, s.SteamId) == true;
#else
        return false;
#endif
    }

    /// <summary>A player typing in the game (the console of a game that hosts its own world acts as its player but has
    /// the console's rights).</summary>
    private static bool InGame(CommandSource s) => s.Kind == CommandSourceKind.Player && !s.IsHostConsole;

    [Command("kilnwarden status", Description = "a checklist of the panel's setup: what is done, what is left, what to do next",
        Permission = CommandPermission.Console)]
    [Command("webadmin status", Description = "the old name of kilnwarden status",
        Permission = CommandPermission.Console)]
    private string StatusCommand() => ConsoleCommands.Status(_host);

    // kw-owner-recovery (peter, #support): an owner who lost the password gets a one-time link for a new one. The console only, and
    // checked here again (OwnerResetAllowed): never a player in the game (a permissions.json grant or a KAP "run as
    // steamId" included), never the panel's own Commands page (web:<user>: an owner there could take over another
    // owner's account). The console, a console file over FTP, the hosting game's console and any remote tool holding
    // Kiln.Admin's admin token (the Kiln Launcher's server console, kilnctl, the VS Code console, a third-party tool,
    // named users of its own included: owner 2026-12-11) are proof enough.
    [Command("kilnwarden owner reset", Description = "a one-time link (15 minutes) to set a new password for the owner account <name>, for an owner who lost it",
        Permission = CommandPermission.Console)]
    [Command("webadmin owner reset", Description = "the old name of kilnwarden owner reset",
        Permission = CommandPermission.Console)]
    private string OwnerResetCommand(CommandContext c, string name = "")
    {
        var s = c.Source;
        if (!OwnerResetAllowed(s)) return Setup.SetupTexts.OwnerResetConsoleOnly;
        var source = s.IsHostConsole ? "host console" : s.Kind == CommandSourceKind.Remote ? "remote " + s.Name : "console";
        return ConsoleCommands.OwnerReset(Volatile.Read(ref _host), name, source);
    }

    /// <summary>Who may make an owner reset code (kw-owner-recovery): the console, the hosting game's console, and a remote tool
    /// with Kiln.Admin's admin token, whatever user it names (owner 2026-12-11), except the panel's own web:&lt;user&gt;. Never a
    /// player (whatever Kiln let past).</summary>
    internal static bool OwnerResetAllowed(CommandSource s) => s.Kind switch
    {
        CommandSourceKind.Console => true,
        CommandSourceKind.Player => s.IsHostConsole,
        CommandSourceKind.Remote => !s.Name.StartsWith(PanelSourcePrefix, StringComparison.Ordinal),
        _ => false,
    };

    /// <summary>The panel's own command source prefix (KapCaller.Source: "web:&lt;user&gt;").</summary>
    private const string PanelSourcePrefix = "web:";

    // The console only, like setup: a rented game server's owner claims the relay name (relay.json host) with the link
    // in the answer file, signed in with Discord on frostdev.io (docs/hosting-routes.md).
    [Command("kilnwarden claim", Description = "a one-time link to claim this server's relay name (relay.json host) with your Discord account",
        Permission = CommandPermission.Console)]
    [Command("webadmin claim", Description = "the old name of kilnwarden claim",
        Permission = CommandPermission.Console)]
    private string ClaimCommand() => ConsoleCommands.Claim(_host);
#if LAB
    private void OnLabPre(in TickInfo tick) => _lab?.Pre(tick.Step, tick.WallDeltaMs);
    private void OnLabPost(in TickInfo tick) => _lab?.Post();
#endif

    public override void OnUnload()
    {
        var sw = Stopwatch.StartNew();
        _consoleFiles?.Dispose();  // first: it waits for a look still running, which may ask the host
        _consoleFiles = null;
        Context.Tick.Pre -= OnPre;
#if LAB
        Context.Tick.Pre -= OnLabPre;
        Context.Tick.Post -= OnLabPost;
        _pacing?.Dispose();
        _pacing = null;
#endif
#if KILN_SERVER_UI
        _gameWindow?.Dispose();
        _gameWindow = null;
#endif
#if KILN_MAP_OFFERS
        _mapOffer?.Dispose();
        _mapOffer = null;
#endif
        var summary = _host?.Stop() ?? "never started";
        _host = null;
        _notice?.Dispose();
        _notice = null;
        ConsoleCommands.Off = null;
        _game?.Dispose();
        _game = null;
#if LAB
        _lab?.Dispose();
        _lab = null;
#endif
        Log.Info($"{Product.Name}: {summary}; OnUnload {sw.Elapsed.TotalMilliseconds:F1} ms");
    }

    /// <summary>Kiln's Context.Files (a mod folder or a .kiln package) for the engine, which has no Kiln reference.</summary>
    private sealed class KilnModFiles(ModFiles files) : IModFiles
    {
        public bool Exists(string path) => files.Exists(path);
        public Stream Open(string path) => files.Open(path);
        public IReadOnlyList<string> Enumerate(string directory = "") => files.Enumerate(directory);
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
