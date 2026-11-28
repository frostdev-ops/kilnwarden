// SPDX-License-Identifier: MIT
namespace Kilnwarden.Auth;

/// <summary>How often players may ask for the setup in the game (<c>/kilnwarden setup</c>, 0.1.5): once every
/// <see cref="PerPlayer"/> per player, at most <see cref="PerWindow"/> times every <see cref="Window"/> in all. Every ask
/// while no owner exists counts, also one that only shows the hosted checklist (it keeps hosted access open and starts
/// the address check).</summary>
internal sealed class GameSetupLimit(TimeProvider time)
{
    public static readonly TimeSpan PerPlayer = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(10);
    public const int PerWindow = 10;

    private readonly Dictionary<string, DateTimeOffset> _last = new(StringComparer.Ordinal);
    private readonly Queue<DateTimeOffset> _recent = new();
    private readonly object _lock = new();

    /// <summary>Null when <paramref name="key"/>'s ask may go ahead (it counts then); else how long to wait.</summary>
    public TimeSpan? Take(string key)
    {
        lock (_lock)
        {
            var now = time.GetUtcNow();
            while (_recent.Count > 0 && now - _recent.Peek() >= Window) _recent.Dequeue();
            TimeSpan? wait = null;
            if (_last.TryGetValue(key, out var last) && now - last < PerPlayer) wait = PerPlayer - (now - last);
            if (_recent.Count >= PerWindow)
            {
                var all = Window - (now - _recent.Peek());
                if (wait is null || all > wait) wait = all;
            }
            if (wait is not null) return wait;
            _last[key] = now;
            _recent.Enqueue(now);
            if (_last.Count > 256)
                foreach (var old in _last.Where(kv => now - kv.Value >= PerPlayer).Select(kv => kv.Key).ToList()) _last.Remove(old);
            return null;
        }
    }
}
