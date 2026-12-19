// SPDX-License-Identifier: MIT
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kilnwarden.Api;
using Kilnwarden.Http;
using Kilnwarden.Routing;
using Kilnwarden.Security;

namespace Kilnwarden.Extensions;

/// <summary>What extension pages answer: a declarative page's layout (only the blocks the user may use), and a custom
/// page's sandboxed document.</summary>
public static class ExtensionPages
{
    /// <summary>The sandbox of a custom page: scripts only (no same-origin, so no cookies, storage or panel DOM), no
    /// fetch, XHR, WebSocket, forms, popups or top navigation, nothing but the panel may frame it. CSP cannot stop a frame
    /// from navigating itself: the panel's own frame-src 'self' keeps it on the panel, and the host stops answering a frame
    /// whose document changed (web/src/ext/bridge.ts frameGuard; review S6). The bootstrap and the mod's script carry the
    /// nonce.</summary>
    public static string FramePolicy(string nonce) =>
        $"sandbox allow-scripts; default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; img-src data: blob:; " +
        "font-src 'none'; connect-src 'none'; media-src 'none'; object-src 'none'; worker-src 'none'; frame-src 'none'; form-action 'none'; " +
        "base-uri 'none'; frame-ancestors 'self'";

    public static JsonObject Layout(ExtensionModule m, DeclarativePage page, IPrincipal user)
    {
        string Path(string kind, string name) => $"/api/{m.Id}/{kind}/{name}";
        var blocks = new JsonArray();
        foreach (var b in page.Blocks)
        {
            JsonObject? o = b switch
            {
                StatBlock s when m.FindQuery(s.Query) is { } q && user.Has(q.Permission) =>
                    new() { ["type"] = "stat", ["title"] = s.Title, ["path"] = Path("data", s.Query), ["field"] = s.Field, ["unit"] = s.Unit },
                TableBlock t when m.FindQuery(t.Query) is { } q && user.Has(q.Permission) =>
                    new()
                    {
                        ["type"] = "table", ["title"] = t.Title, ["path"] = Path("data", t.Query), ["rows"] = t.RowsField,
                        ["columns"] = new JsonArray([.. t.Columns.Take(16).Select(c => (JsonNode)new JsonObject { ["field"] = c.Field, ["title"] = c.Title })]),
                    },
                FormBlock f when m.FindAction(f.Action) is { } a && user.Has(a.Permission) =>
                    new()
                    {
                        ["type"] = "form", ["title"] = f.Title ?? a.Title ?? a.Name, ["path"] = Path("actions", f.Action), ["submit"] = f.Submit ?? "Run",
                        ["schema"] = a.ArgsSchema?.DeepClone(), ["confirm"] = a.Confirm,
                    },
                ButtonBlock btn when m.FindAction(btn.Action) is { } a && user.Has(a.Permission) =>
                    new() { ["type"] = "button", ["label"] = btn.Label, ["path"] = Path("actions", btn.Action), ["args"] = btn.Args?.DeepClone(), ["confirm"] = a.Confirm },
                TextBlock tx => new() { ["type"] = "text", ["text"] = tx.Text.Length > 4000 ? tx.Text[..4000] : tx.Text },
                _ => null,
            };
            if (o is not null) blocks.Add(o);
        }
        return new JsonObject { ["module"] = m.Id, ["id"] = page.Id, ["title"] = page.Title, ["blocks"] = blocks };
    }

    /// <summary>The custom page's document: the host bridge, then the mod's ES module, both inline with a fresh nonce,
    /// served with &lt;see cref="FramePolicy"/&gt;. What the bridge may name (this module's actions, queries and topics
    /// the user has) goes in as data; the host page checks every message again and the server checks every call.</summary>
    public static HttpResponse Frame(ExtensionModule m, CustomPage page, RequestContext ctx)
    {
        var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(18));
        var user = ctx.User!;
        var allowed = new JsonObject
        {
            ["module"] = m.Id,
            ["origin"] = ctx.Origin,
        };
        var html = new StringBuilder(page.Script.Length + 4096);
        html.Append("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">");
        html.Append("<title>").Append(WebUtility.HtmlEncode(page.Title)).Append("</title>");
        html.Append("<style nonce=\"").Append(nonce).Append("\">").Append(BaseStyle).Append(Inline(page.Style ?? "", "style")).Append("</style>");
        html.Append("<script nonce=\"").Append(nonce).Append("\">window.__KWA__=").Append(Inline(allowed.ToJsonString(), "script")).Append(';').Append(Bridge).Append("</script>");
        html.Append("<script type=\"module\" nonce=\"").Append(nonce).Append("\">").Append(Inline(page.Script, "script")).Append("</script>");
        html.Append("</head><body></body></html>");
        var r = HttpResponse.Html(200, html.ToString());
        r.Headers.Set("Content-Security-Policy", FramePolicy(nonce));
        r.Headers.Set("X-Frame-Options", "SAMEORIGIN");
        r.Headers.Set("Cache-Control", "no-store");
        _ = user;
        return r;
    }

    /// <summary>Keeps inline text from closing its element ("&lt;/script", "&lt;/style", "&lt;!--").</summary>
    internal static string Inline(string text, string element) =>
        text.Replace("</" + element, "<\\/" + element, StringComparison.OrdinalIgnoreCase).Replace("<!--", "<\\!--", StringComparison.Ordinal);

    private const string BaseStyle =
        ":root{color-scheme:dark light;font:14px/1.45 system-ui,sans-serif}body{margin:0;padding:12px;background:transparent;color:var(--kwa-text,#e6edf3)}";

    /// <summary>window.kiln: ready (a promise), call(action, args), query(name, params), subscribe(topic, fn) -> unsubscribe,
    /// onTheme(fn), resize(height). Messages go to the panel's origin only; the bridge takes a message only when the browser
    /// delivered it (isTrusted) from the parent window it found at start, with the panel's origin, so a page script can
    /// neither fake an answer nor resolve kiln.ready itself. The bridge runs in the page's own frame, so it is not the gate:
    /// the host checks every message (bridge.ts) and the server every call.
    /// Start-up handshake (kilnwarden#2): the host answers nothing until the frame's document has loaded and it listens,
    /// so the bridge sends "ready" until the host's first "theme" comes back (at once, then after 0.1, 0.2, 0.4, 0.8 s and
    /// every second), holds the page's calls, queries, subscriptions and resize until then, and sends them in order
    /// once it is there. kiln.ready resolves at that moment. At most 16 messages are held, so the flush stays within the
    /// host's 20 a second: a call or query past that fails at once, a subscription past it is not made, a held
    /// subscription that is dropped again before the handshake is never sent, and only the last resize is kept.</summary>
    private const string Bridge = """
(()=>{const C=window.__KWA__,P=parent,HOLD=16;let n=0,up=false,gap=100,timer=0,go,O=C.origin;try{O=new URL(C.origin).origin}catch(_){}
const wait=new Map(),subs=new Map(),themes=[],held=[];
const send=m=>P.postMessage(Object.assign({kwa:1},m),C.origin);
const post=m=>{if(up)send(m);else if(held.length<HOLD)held.push(m);else return false;return true};
const unhold=f=>{const i=up?-1:held.findIndex(f);if(i>=0)held.splice(i,1);return i>=0};
const ready=new Promise(r=>{go=r});
const hello=()=>{if(up)return;send({type:"ready"});timer=setTimeout(hello,gap);gap=Math.min(gap*2,1000)};
addEventListener("message",e=>{if(!e.isTrusted||e.source!==P||e.origin!==O)return;const m=e.data;if(!m||m.kwa!==1)return;
if(m.type==="result"&&wait.has(m.id)){const w=wait.get(m.id);wait.delete(m.id);m.ok?w.res(m.result):w.rej(new Error(m.error||"failed"));}
else if(m.type==="event"){(subs.get(m.topic)||[]).forEach(f=>{try{f(m.payload,m)}catch(_){}})}
else if(m.type==="theme"){themes.forEach(f=>{try{f(m.tokens)}catch(_){}});for(const[k,v]of Object.entries(m.tokens||{}))if(/^--[a-z0-9-]+$/.test(k)&&typeof v==="string")document.documentElement.style.setProperty(k,v);
if(!up){up=true;clearTimeout(timer);held.splice(0).forEach(send);go()}}});
const ask=(type,body)=>new Promise((res,rej)=>{const id=++n;wait.set(id,{res,rej});if(!post(Object.assign({id,type},body))){wait.delete(id);rej(new Error("too many messages before the panel answered (at most 16)"))}});
window.kiln=Object.freeze({module:C.module,ready,
call:(action,args)=>ask("call",{action,args:args||{}}),
query:(query,params)=>ask("query",{query,params:params||{}}),
subscribe:(topic,fn)=>{if(!subs.has(topic)){if(!post({type:"subscribe",topic}))return()=>{};subs.set(topic,[])}subs.get(topic).push(fn);
return()=>{const l=subs.get(topic)||[];const i=l.indexOf(fn);if(i>=0)l.splice(i,1);if(!l.length&&subs.has(topic)){subs.delete(topic);if(!unhold(x=>x.type==="subscribe"&&x.topic===topic))post({type:"unsubscribe",topic})}}},
onTheme:fn=>{themes.push(fn)},
resize:h=>{unhold(x=>x.type==="resize");post({type:"resize",height:Math.max(0,Math.min(20000,Math.round(+h||0)))})}});
hello();})();
""";
}
