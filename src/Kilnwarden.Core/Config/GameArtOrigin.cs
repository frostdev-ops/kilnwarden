// SPDX-License-Identifier: MIT
using System.Net;
using System.Text.RegularExpressions;

namespace Kilnwarden.Config;

/// <summary>The web origin of the asset API's base (gameArt.cdnBase), as it goes into the Content-Security-Policy, or
/// null for a base the panel refuses. Only characters a CSP source may hold get through: a header can never be bent by
/// a hand-edited settings file.</summary>
public static partial class GameArtOrigin
{
    [GeneratedRegex(@"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$")]
    private static partial Regex DnsName();

    internal static string? Allowed(GameArtSettings? art) => art is { Cdn: true } ? Of(art.CdnBase) : null;

    public static string? Of(string? baseUrl)
    {
        if (string.IsNullOrEmpty(baseUrl) || baseUrl.Length > 200 || !baseUrl.EndsWith('/')) return null;
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var u)) return null;
        if (u.UserInfo.Length > 0 || u.Query.Length > 0 || u.Fragment.Length > 0 || baseUrl.Contains('#') || baseUrl.Contains('?')) return null;
        if (baseUrl.AsSpan().ContainsAny(" ;,'\"\\\r\n\t*")) return null;
        var host = u.IdnHost.ToLowerInvariant();
        var local = u.IsLoopback || host is "localhost";
        if (u.Scheme == Uri.UriSchemeHttps)
        {
            if (!local && !DnsName().IsMatch(host)) return null;
        }
        else if (u.Scheme != Uri.UriSchemeHttp || !local) return null;
        var hostPart = u.HostNameType == UriHostNameType.IPv6 ? $"[{IPAddress.Parse(host.Trim('[', ']'))}]" : host;
        return u.IsDefaultPort ? $"{u.Scheme}://{hostPart}" : $"{u.Scheme}://{hostPart}:{u.Port}";
    }
}
