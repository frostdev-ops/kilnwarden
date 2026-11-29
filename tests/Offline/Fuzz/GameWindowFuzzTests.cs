// SPDX-License-Identifier: MIT
using Kilnwarden.Fuzz;

namespace Kilnwarden.Offline.Fuzz;

/// <summary>0.2.0: the in-game window's submit handling, fuzzed briefly (fixed seed); long runs:
/// <c>dotnet run -c Release -- game-window-submit 60</c> in tests/Fuzz.</summary>
public class GameWindowFuzzTests
{
    [Fact]
    public void Game_window_submits_survive_a_short_run()
    {
        var t = GameWindowTargets.All.Single(x => x.Name == "game-window-submit");
        var r = FuzzDriver.Fuzz(t, TimeSpan.FromSeconds(5), maxRuns: 3_000, seed: 2911, save: false);
        Assert.True(r.Findings.Count == 0, string.Join("\n", r.Findings));
        Assert.True(r.Runs >= 100, $"{r.Runs} runs");
    }
}
