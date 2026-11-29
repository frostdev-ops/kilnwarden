// SPDX-License-Identifier: MIT
namespace Kilnwarden.Setup;

/// <summary>How often the in-game window's actions may run (0.2.0, on top of Kiln's own per-player limits): per player
/// (by SteamID64) one every <see cref="Gap"/> and <see cref="PerPlayer"/> every <see cref="Window"/>, and
/// <see cref="InAll"/> every <see cref="Window"/> for everyone together. The shape of the 0.1.5 chat command's limit
/// (Auth/GameSetupLimit). Every action that is let through counts, whatever it then answers; a refusal here says how
/// long to wait.</summary>
internal sealed class GameWindowLimit(TimeProvider time)
{
    public static readonly TimeSpan Gap = TimeSpan.FromSeconds(10);
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(10);
    public const int PerPlayer = 10, InAll = 30;

    private readonly Dictionary<string, Queue<DateTimeOffset>> _players = new(StringComparer.Ordinal);
    private readonly Queue<DateTimeOffset> _all = new();
    private readonly object _lock = new();

    /// <summary>Null when <paramref name="key"/>'s action may run now (it counts then); else how long to wait.</summary>
    public TimeSpan? Take(string key)
    {
        lock (_lock)
        {
            var now = time.GetUtcNow();
            while (_all.Count > 0 && now - _all.Peek() >= Window) _all.Dequeue();
            var mine = _players.TryGetValue(key, out var q) ? q : _players[key] = new Queue<DateTimeOffset>();
            while (mine.Count > 0 && now - mine.Peek() >= Window) mine.Dequeue();
            TimeSpan? wait = null;
            void Longer(TimeSpan w)
            {
                if (wait is null || w > wait) wait = w;
            }
            if (mine.Count > 0 && now - mine.Last() < Gap) Longer(Gap - (now - mine.Last()));
            if (mine.Count >= PerPlayer) Longer(Window - (now - mine.Peek()));
            if (_all.Count >= InAll) Longer(Window - (now - _all.Peek()));
            if (wait is not null) return wait;
            mine.Enqueue(now);
            _all.Enqueue(now);
            if (_players.Count > 256)
                foreach (var old in _players.Where(kv => kv.Value.Count == 0 || now - kv.Value.Last() >= Window).Select(kv => kv.Key).ToList()) _players.Remove(old);
            return null;
        }
    }
}
