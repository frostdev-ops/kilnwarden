// SPDX-License-Identifier: MIT
using Kilnwarden.Config;
using Kilnwarden.Routing;
using Kilnwarden.Server;

namespace Kilnwarden.Http;

/// <summary>Headers every response gets unless its handler set them (DESIGN §2 hardening). The CSP is strict: only the
/// panel's own scripts, styles, fonts and connections; no inline script or style, no framing, no plugins.</summary>
public static class SecurityHeaders
{
    public const string ContentSecurityPolicy =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; " +
        "worker-src 'self'; manifest-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

    /// <summary>The policy with the asset API's origin (<see cref="Server.ServerPolicy.AssetOrigin"/>) added to img-src
    /// (item icons, creature portraits) and connect-src (the game's names, the published builds); the default without.
    /// The origin is <see cref="Config.GameArtOrigin"/>'s, so it holds no character that could end a directive.</summary>
    public static string PolicyFor(string? assetOrigin) => assetOrigin is null
        ? ContentSecurityPolicy
        : ContentSecurityPolicy
            .Replace("img-src 'self' data: blob:;", $"img-src 'self' data: blob: {assetOrigin};", StringComparison.Ordinal)
            .Replace("connect-src 'self';", $"connect-src 'self' {assetOrigin};", StringComparison.Ordinal);

    public const string PermissionsPolicy = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()";

    internal static void Apply(HttpResponse response, RequestContext request, ServerPolicy policy)
    {
        // Listener changes run asynchronously. A page opened immediately after a save must already use the
        // committed setting, including on a keep-alive connection that was waiting for its next request.
        var current = request.Services.TryGet<SettingsStore<ServerSettings>>()?.Current ?? policy.Settings;
        var origin = ReferenceEquals(current, policy.Settings) ? policy.AssetOrigin : GameArtOrigin.Allowed(current.GameArt);
        Apply(response, request.IsHttps, request.Host, policy.Hsts, origin);
    }

    public static void Apply(HttpResponse r, bool https, string host, bool hsts, string? assetOrigin = null)
    {
        var h = r.Headers;
        h.TryAdd("X-Content-Type-Options", "nosniff");
        h.TryAdd("X-Frame-Options", "DENY");
        h.TryAdd("Referrer-Policy", "no-referrer");
        h.TryAdd("Cross-Origin-Opener-Policy", "same-origin");
        h.TryAdd("Cross-Origin-Resource-Policy", "same-origin");
        h.TryAdd("Permissions-Policy", PermissionsPolicy);
        h.TryAdd("Content-Security-Policy", PolicyFor(assetOrigin));
        h.TryAdd("Cache-Control", "no-store");
        // HSTS on localhost or an IP would pin every local web app (any port) to HTTPS in that browser
        if (https && hsts && !ServerPolicy.IsLocalOrLiteral(host)) h.TryAdd("Strict-Transport-Security", "max-age=31536000");
    }
}
