// SPDX-License-Identifier: MIT
using System.Net;
using System.Text.Json.Nodes;
using Kilnwarden.Kap;
using Kilnwarden.Offline.Support;

namespace Kilnwarden.Offline.Kap;

public sealed class ShaperPageTests
{
    [Fact]
    public void Shaper_is_a_builtin_config_page_and_does_not_add_or_weaken_any_write_permission()
    {
        var page = Assert.Single(KapPolicy.Modules.SelectMany(m => m.Pages), p => p.Id == "shaper");
        Assert.Equal("Kiln Shaper", page.Title);
        Assert.Equal("configs.config_list", page.Permission);
        foreach (string op in new[] { "config_set", "permissions_player_node", "permissions_group" })
        {
            var rule = KapPolicy.ByOp[op];
            Assert.True(rule.Write); Assert.True(rule.Sensitive);
            Assert.Equal(Kilnwarden.Modules.BuiltinRole.Owner, rule.DefaultRole);
        }
    }

    [Theory]
    [InlineData("config_set", "configs")]
    [InlineData("permissions_group", "permissions")]
    [InlineData("permissions_player_node", "permissions")]
    public async Task Shaper_writes_through_the_gateway_require_their_own_permission_recent_proof_and_enabled_module(string op, string module)
    {
        await using var h = await AuthHarness.StartAsync(setup: k => k.Ops = [.. FakeKap.DefaultOps,
            "config_list", "config_get", "permissions_get", "permissions_group", "permissions_player_node"]);
        JsonObject args = op switch
        {
            "config_set" => new() { ["id"] = "kiln-shaper-server", ["path"] = "builder.maxSelectionCells", ["value"] = 0 },
            "permissions_group" => new() { ["group"] = "builders", ["node"] = "shaper.use", ["allow"] = true },
            _ => new() { ["steamId"] = "76561190000000001", ["node"] = "shaper.use", ["allow"] = false },
        };
        await h.AccountAsync("reader", "admin");
        using var reader = h.NewClient();
        await reader.SignInAsync("reader");
        using var readSocket = await reader.KapAsync();
        var (_, readReady) = await readSocket.OpenAsync();
        Assert.Contains("config_list", readReady["ops"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Equal("forbidden", (await readSocket.CallAsync(op, (JsonObject)args.DeepClone()))["code"]!.GetValue<string>());
        Assert.Empty(h.Kap!.Requests(op));

        await h.AccountAsync("writer", "owner");
        using var writer = h.NewClient();
        await writer.SignInAsync("writer");
        using var writeSocket = await writer.KapAsync();
        await writeSocket.OpenAsync();
        Assert.Equal("reauth_required", (await writeSocket.CallAsync(op, (JsonObject)args.DeepClone()))["code"]!.GetValue<string>());
        Assert.Empty(h.Kap.Requests(op));
        Assert.Equal(HttpStatusCode.OK, (await writer.PostAsync("/api/auth/reauth", new { password = AuthHarness.Password })).StatusCode);
        Assert.True((await writeSocket.CallAsync(op, (JsonObject)args.DeepClone()))["ok"]!.GetValue<bool>());
        Assert.True(JsonNode.DeepEquals(args, Assert.Single(h.Kap.Requests(op))["args"]));
        await Eventually.True(() => h.Auth.Audit.Read(100).Any(e => e.GetProperty("op").GetString() == "kap." + op && e.GetProperty("ok").GetBoolean()));

        h.Host.Modules.SetEnabled(module, false);
        Assert.Equal("forbidden", (await writeSocket.CallAsync(op, (JsonObject)args.DeepClone()))["code"]!.GetValue<string>());
        Assert.Single(h.Kap.Requests(op));
    }
}
