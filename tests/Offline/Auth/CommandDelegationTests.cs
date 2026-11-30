// SPDX-License-Identifier: MIT
using Kilnwarden.Auth;
using Kilnwarden.Kap;
using Kilnwarden.Modules;

namespace Kilnwarden.Offline.Auth;

public class CommandDelegationTests
{
    private static readonly RoleDef Helper = new() { Id = "helper", Name = "Helper", CommandLevel = CommandLevel.Admin };

    private static bool Covers(RoleDef target, params RoleDef[] held)
    {
        var registry = new ModuleRegistry();
        var actor = new WebPrincipal(new Account(), held, new SessionRecord(), registry);
        return Delegation.Covers(actor, [target], registry);
    }

    [Fact]
    public void Role_edits_cannot_remove_the_managers_command_limits()
    {
        var limited = Helper with { CommandOnly = ["help", "world.read.*"], CommandDeny = ["world.read.private"] };
        Assert.True(Covers(limited, limited));
        Assert.False(Covers(limited with { CommandOnly = null }, limited));
        Assert.False(Covers(limited with { CommandDeny = [] }, limited));
        Assert.False(Covers(limited with { CommandOnly = ["world.*"] }, limited));
        Assert.True(Covers(limited with { CommandOnly = ["world.read.time"] }, limited));
        Assert.True(Covers(Helper with { CommandOnly = ["world.read.time"] }, limited));
        Assert.False(Covers(Helper with { CommandOnly = ["help"] }, limited));
        Assert.True(Covers(Helper with { CommandLevel = CommandLevel.None }, limited));
    }

    [Fact]
    public void Each_delegated_command_must_be_covered_at_its_requested_level()
    {
        var help = Helper with { CommandOnly = ["help"] };
        var status = Helper with { CommandOnly = ["status"], CommandLevel = CommandLevel.Everyone };
        var requested = Helper with { CommandOnly = ["help", "status"] };
        Assert.False(Covers(requested, help, status));
        Assert.True(Covers(requested with { CommandLevel = CommandLevel.Everyone }, help, status));
        Assert.True(Covers(Helper, Helper, status));
    }
}
