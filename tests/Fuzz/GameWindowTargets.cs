// SPDX-License-Identifier: MIT
// 0.2.0: the in-game window's submits (Setup/GameWindow) under fuzzed input: any button, any texts, any secret bytes, an
// admin or not, from many players over a clock that moves on (so the window's limits do not hide the paths). It must
// never throw, never make a second owner, never answer with a secret's text, and leave every secret disposed.
using System.Text;
using Kilnwarden.Auth;
using Kilnwarden.Config;
using Kilnwarden.Hosting;
using Kilnwarden.Modules;
using Kilnwarden.Setup;
using Kilnwarden.Storage;

namespace Kilnwarden.Fuzz;

public static class GameWindowTargets
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = new(2026, 11, 29, 0, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class NullLog : IWebAdminLog
    {
        public void Debug(string message) { }
        public void Info(string message) { }
        public void Warn(string message) { }
        public void Error(string message, Exception? error = null) { }
    }

    private sealed class Secret(byte[] bytes) : IGwSecret
    {
        private byte[]? _b = bytes;
        public bool Disposed => _b is null;
        public int ByteLength => _b?.Length ?? 0;
        public void CopyUtf8To(Span<byte> d) => (_b ?? throw new ObjectDisposedException("secret")).CopyTo(d);
        public void Dispose() => _b = null;
    }

    private static readonly string[] Buttons = ["create_owner", "setup_hosted", "add_account", "change_hosted", "new_claim", "nope", ""];
    private static readonly Lazy<(GameWindow Window, AuthService Auth, Clock Time)> Shared = new(Make);

    private static (GameWindow, AuthService, Clock) Make()
    {
        var dir = Path.Combine(Path.GetTempPath(), "kw-fuzz-gw-" + Guid.NewGuid().ToString("N"));
        var data = new DataStore(dir);
        var time = new Clock();
        var log = new NullLog();
        var settings = new AuthSettings();
        var auth = new AuthService(new AccountStore(data, time), new RoleStore(data), new SessionStore(data, () => settings, log, time),
            new PasswordHasher(1000, 4, null, null, allowWeak: true), new SignInLimiter(() => settings.SignIn, time), () => settings,
            new AuditLog(data, log), new ModuleRegistry(), log, null, time);
        var w = new GameWindow(new GameWindowDeps { Auth = () => auth, Settings = () => new ServerSettings(), Log = log, Time = time });
        return (w, auth, time);
    }

    public static readonly Target[] All =
    [
        new("game-window-submit", Submit, [],
            ["\u0000\u0001owner\u0000a good long owner password\u0000a good long owner password\u0000\u0000admin",
             "\u0002\u0000helper\u0000pw\u0000\u0000mine\u0000owner", "\u0001\u0001\u0000\u0000\u0000my-panel\u0000"],
            ["\u0000", "owner", "admin", "a good long owner password", "ÿ", "\ud800", "kiln", "-", "x"]),
    ];

    private static void Submit(byte[] input)
    {
        var (w, auth, time) = Shared.Value;
        time.Now += TimeSpan.FromMinutes(11);  // past every limit of the window
        var parts = Split(input);
        var button = Buttons[(parts.ElementAtOrDefault(0)?.FirstOrDefault() ?? 0) % Buttons.Length];
        var admin = (parts.ElementAtOrDefault(1)?.FirstOrDefault() ?? 0) % 2 == 1;
        var steam = 76561190000000000UL + (ulong)input.Length % 64;
        var viewer = new GameViewer((uint)(input.Length % 16 + 1), "Fuzz" + input.Length % 7, steam, admin);
        string? Text(int i) => parts.ElementAtOrDefault(i) is { } b ? Encoding.UTF8.GetString(b) : null;
        var secrets = new Dictionary<string, Secret>
        {
            ["password"] = new(parts.ElementAtOrDefault(3) ?? []), ["password2"] = new(parts.ElementAtOrDefault(4) ?? []),
            ["new_password"] = new(parts.ElementAtOrDefault(3) ?? []), ["your_password"] = new(parts.ElementAtOrDefault(4) ?? []),
            ["owner_password"] = new(parts.ElementAtOrDefault(4) ?? []),
        };
        var texts = new Dictionary<string, string?> { ["name"] = Text(2), ["new_name"] = Text(2), ["panel_name"] = Text(5), ["new_role"] = Text(6) };
        var madeBefore = auth.Accounts.All.Count(a => a.Primary);
        _ = w.Visible(viewer);
        _ = w.Page(viewer);
        var reply = w.SubmitAsync(new GwSubmit(viewer, button, r => texts.GetValueOrDefault(r), r => r == "link_steam" ? admin : null,
            r => secrets.TryGetValue(r, out var s) ? s : null)).AsTask().GetAwaiter().GetResult();
        // the owner made by the setup path (Primary) exists at most once; an owner adding another owner is the panel's rule
        var made = auth.Accounts.All.Count(a => a.Primary);
        if (made > 1) throw new FuzzFinding("a second owner was made by the game window's setup");
        if (madeBefore >= 1 && made > madeBefore) throw new FuzzFinding("the setup made an owner after one existed");
        if (secrets.Values.Any(s => !s.Disposed)) throw new FuzzFinding("a secret was left undisposed");
        var typed = new[] { Text(2), Text(5), Text(6) };
        foreach (var p in parts.Skip(3).Take(2))
        {
            var secret = Encoding.UTF8.GetString(p);
            // a reply may quote what was typed into a text field; never a secret that was not also typed there
            if (p.Length >= 8 && !typed.Any(t => t?.Contains(secret, StringComparison.Ordinal) == true) &&
                reply.Message?.Contains(secret, StringComparison.Ordinal) == true) throw new FuzzFinding("a reply quoted a secret");
        }
    }

    private static List<byte[]> Split(byte[] b)
    {
        var parts = new List<byte[]>();
        var start = 0;
        for (var i = 0; i <= b.Length && parts.Count < 8; i++)
            if (i == b.Length || b[i] == 0)
            {
                parts.Add(b[start..i]);
                start = i + 1;
            }
        return parts;
    }
}
