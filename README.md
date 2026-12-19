# Kilnwarden

**A web admin panel for your Enshrouded dedicated server**, as a [Kiln](https://github.com/frostdev-ops/kiln) mod. Run
your server from any browser, on a phone or a desktop. Players join with an unmodded game.

## Quick start

You need [Kiln](https://github.com/frostdev-ops/kiln) 0.2.0-dev.32.30 or newer on the server.

1. Stop the server.
2. Add `kilnwarden-<version>.kiln` (it is inside the release zip): double-click it, drag it onto the Kiln launcher, or
   copy it into the server's `kiln/mods/` folder. Your settings are kept. If you copied an older version in by hand,
   delete its old folder (`kiln/mods/kilnwarden/`) first.
3. Start the server.
4. Open the setup link from `kiln/logs/kiln.log` (it ends in `/setup#token=…`).
   No browser on the server, such as a rented one? Type `kilnwarden setup hosted <a name>` in its console instead.
   Or, from Kilnwarden 0.2.0 with Kiln 0.2.0-dev.31.33 or later on the server and your game: join as an admin and open
   **Kiln menu > Server > Kilnwarden**.
5. Answer the setup's few questions. Your panel opens at `https://<name>.kiln.nexus`.

Stuck? Type `kilnwarden status` in the server console: it says what is done and what to do next.

![Kilnwarden](art/nexus_banner_1920x480.png)

Kilnwarden runs inside your server and serves the panel over HTTPS, with no extra program to install or keep running.
It has the same admin pages as the Kiln Launcher, plus accounts and roles, every command as a form, schedules, mod
updates, player activity, metrics, webhooks, an audit log and an optional public page.

![The overview](art/screens/overview.png)

## What you get

- **The Kiln Launcher's admin pages, in a browser:** players, the live map, zones, items, spawning, world and weather,
  combat, creatures, content, game data, saves and backups, configs, permissions and crash reports.
- **Kiln Shaper:** Shaper permissions, group limits, tuning and server-wide settings in one page. Needs Kiln Shaper
  1.2.0 or newer; without it, the page says Shaper isn't installed.
- **Update Kiln (GitHub download only):** owners check for a newer Kiln on the server's channel from the Overview.
  After one confirmation, the panel downloads it, checks Kiln's published checksums, stages it and restarts the server.
  Kiln installs it at that start and goes back to the old version if the new one fails to start. Where the panel can't
  restart the server, it says to restart from the host panel. Under Nexus rules, the Nexus Mods download shows the
  version and a link to Kiln on Nexus instead of the update button. Only owners can stage Kiln updates by any route;
  giving an account permission to install mods does not let it update Kiln.
- **Zones from the map:** right-click, **New zone here…**, and pick a **PvP zone** or a **Safe zone** (no PvP; with
  Kiln 0.2.0-dev.32.1 or later on the server it also keeps enemies off the players inside, and heals them if you switch
  healing on), or the full form with what the zone refuses and who owns it. A zone is a **Sphere** or a **Box** with
  its own size per side, drawn on the map with a handle on each side and corner (boxes need Kiln 0.2.0-dev.32.3 or later
  on the server). The Bases page lists each Flame Altar of a base.
- **A map you can read:** pick the label text size, the icon size and the label font in the Map page's Markers tab.
  Your browser keeps the choice.
- **Creatures by their picture:** **Browse** beside every creature box (Spawners, Raids, Spawn) shows every creature
  as a picture, with a search, kinds, and its health and damage at the level you pick. Pick a tier (Tough ×3/×1.5,
  Elite ×10/×2.5, Champion ×40/×5 or your own, with no top end) to set its level, health and damage in one go.
- **A Flame Altar from the map:** right-click a spot, **Place a Flame Altar here…**, and pick a player, a team or another
  base's owners, or nobody. The game's own placement checks run on the spot first (ground, no-build areas, water, the
  altar limit), the panel names any base the altar would join, and Undo takes it back. An unfinished placement leaves a
  notice through restarts: check Bases before placing again. Admins in the game get the same entry on the game's map
  (Shift+right-click) once their Steam account is linked to their Kilnwarden account. Thanks to AlphaNovaLight for
  these ideas.
- **Every command as a form:** the commands of Kiln and of every mod on your server, with pickers for players and
  items, sliders for numbers, and switches and dropdowns, checked before they run. A console with completion and
  history for the rest. Save the commands you use often and pin them to the overview.
- **Player activity:** who is on and for how long, joins, leaves and deaths, and playtime per player over 7 and 30 days.
- **Schedules:** restarts with an in-game countdown, backups, announcements and saved commands. Every day at set times,
  every few hours, or once, and skipped when nobody is on if you like.
- **Mods:** drop a mod's .kiln or zip on the Mods page (or press **Add mods**) to install or update it, remove a mod, switch one
  off or on, load and reload mods, or install from a release URL. The panel tells you what each package is and where it
  goes before anything changes, and refuses the ones that can't run on a server (client-only mods, with the reason).
  Every change is checked (SHA-256, and minisign signatures from publishers you trust), applied at the next start (the
  panel offers the restart), and can be rolled back once. This helps most on rented hosts, where FTP won't take DLLs.
- **Metrics:** players, tick and frame time, memory, CPU, GC pauses, mod faults and the time since the last save. Live,
  for 24 hours and for 30 days, with alert rules.
- **Webhooks** to Discord or any HTTPS endpoint: joins, leaves, deaths, restarts, crashes, mod faults, failed saves,
  schedule runs, metric alerts and admin actions, with your own message text.
- **Accounts and roles:** owner, admin, moderator, viewer and roles of your own, with permissions down to single
  commands. Two-factor sign-in with recovery codes, sessions you can see and end, and an audit log of every change.
  Sign in with Steam or Discord once you link your account.
- **A public page if you want one:** whether the server is up, the player count, a map with rough player dots, your
  rules and how to join. It's off until you turn it on, and each part has its own switch.
- **Your look:** your server's name, colour, logo and favicon.
- **For mod authors:** an extension API, so a mod can add its own page, buttons, overview widgets, settings and
  webhook events.

| | |
|---|---|
| ![Commands as forms](art/screens/commands.png) | ![Schedules](art/screens/schedules.png) |
| ![Metrics](art/screens/metrics.png) | ![Users and roles](art/screens/users.png) |
| ![Players](art/screens/players.png) | ![Mods](art/screens/mods.png) |

On a phone, tables become cards and the menu folds away:

<p>
  <img src="art/screens/phone-overview.png" width="260" alt="The overview on a phone">
  <img src="art/screens/phone-commands.png" width="260" alt="A command form on a phone">
</p>

The screenshots use demo data: a test server with made-up players.

## Requirements

- An Enshrouded **dedicated server** with **Kiln 0.2.0-dev.32.30 or newer**, including Kiln's admin part (Kiln.Admin,
  installed by default on a server). An older Kiln refuses to load the mod.
- Windows, or Linux with Wine or Proton. The panel works the same on both.
- Players need nothing: Kilnwarden runs only on the server. Only the entry on the game's own map needs Kiln
  0.2.0-dev.32.17 or later in that admin's game.
- A current browser (Chrome, Edge, Firefox or Safari) on whatever device you use to run the server.

## Install and setup, in detail

**Install.** Since 0.3.0 Kilnwarden ships as a single .kiln file: double-click it, drag it onto the Kiln launcher, or
copy it into kiln/mods/ (`kiln/mods/kilnwarden-<version>.kiln`). That is the whole install. The release zip (GitHub or
Nexus Mods) holds just that file. Your settings are kept: they live in `kiln/data/kilnwarden/`, not in the mod. If you
copied an older version in by hand, delete its old folder (`kiln/mods/kilnwarden/`) first: while it is there, Kiln
loads the folder instead of the .kiln. To update, replace the old .kiln with the new one. Updating from 0.2.9: update
Kiln to 0.2.0-dev.32.30 first; the 0.2.9 panel can't open the release zip, but you can drop the .kiln from it on that
panel's Mods page, which installs it as the `kiln/mods/kilnwarden/` folder.

**Setup.** At its first start, `kiln/logs/kiln.log` and the server console say one thing, in three lines:

```
Kilnwarden: set up your panel (about 2 minutes).
  On this computer, open https://127.0.0.1:15737/setup#token=…
  No browser on this computer (a rented server)? In the server console, type: kilnwarden setup hosted <a name for your panel>
```

The link opens the setup wizard, one question per page:

1. **Your account:** a name and a password. There is no default password. The browser warns once about the
   connection on your own computer (the panel's first certificate is its own); that is expected there.
2. **How will you open your panel?** Hosted access at `https://<name>.kiln.nexus` is preselected: any device, nothing to
   set up on your router. Or the Kiln Launcher (Servers > your server > **Open web panel**), or your own web address
   (an open port, a domain name and a free Let's Encrypt certificate).
3. **Hosted access:** pick a name, press **Claim with Discord** (you need to be in the
   [Kiln Discord](https://discord.gg/7pjr8SMTfU)), and watch the checklist: Connected, Claimed, Secure, Ready. It takes
   a minute or two. When a step fails, the page says why and what to do.
4. Optional, each with **Skip**: **Sign in with Discord** (one button links your own Discord; your password keeps
   working), Discord sign-in for your helpers, **Add mods to your server** (upload a mod's zip or paste a link, checked
   as on the Mods page, installed at the next restart), and **Customize your dashboard** (drag the cards into order,
   switch off what you don't need).
5. The end lists what was set up and what was skipped, with where to change each later, and the address to bookmark.

The wizard comes back to where you were after a restart, and **Panel settings > Run the setup again** starts it over.
The **Kiln Launcher**'s **Open web panel** (Kiln 0.2.0-dev.31.14 or newer) opens the wizard too, signed in. Once your
account exists and hosted access (or your own address) is ready, Kiln 0.2.0-dev.31.19 or newer opens the panel there,
signed in, after checking the address itself; otherwise it opens the panel on your computer, as before.

**From the server console alone** (a rented server with FTP and a web console):

1. `kilnwarden setup hosted myserver` sets everything up and answers with a claim link. Open it and claim the name
   with Discord.
2. About two minutes later, `kilnwarden setup` answers with a link to create your account at
   `https://myserver.kiln.nexus`. Open it and you are in.

`kilnwarden status` shows the checklist at any time.

**No console at all** (0.1.5): put the command in a text file named `setup.txt` and upload it into
`kiln/control/console/` over FTP; a few seconds later the answer appears next to it as `setup.result.txt` (plain text,
each link on a line of its own, since 0.1.6) and `setup.result.json`. Any name ending in `.txt` works. This is the way on hosts that refuse `.cmd` uploads (they count as programs there) and give no
console, such as G-Portal, HostHavok, Apex Hosting and BisectHosting; Kiln's own `<anything>.cmd` files still work
where the host allows them. Only Kilnwarden's commands run from a `.txt` file. Write the file on your PC and upload it
finished: a file that is empty or blank (some hosts' web editors make the file first and save your text later) is left
alone for 30 seconds, then answered as empty ([details](docs/hosting-routes.md)).

**In the game** (0.1.5): a player with the server's admin rights (a user group with the kick/ban right) can type
`/kilnwarden setup` in the chat until the owner exists. The answer is a chat line only that player sees: the hosted
checklist, then the link to create the account, which works once, for 15 minutes. The claim link for the name still
comes from the console or a `.txt` file (it is far too long to type from the chat). Once the owner exists, the command
makes no link: the owner adds people in **Users and roles**. Thanks to JaceTheGrayOne on Nexus Mods for both ideas.
[docs/hosting-routes.md](docs/hosting-routes.md) has the steps for both.

**The Kilnwarden window in the game** (0.2.0, Kiln 0.2.0-dev.31.33 or later on the server and on your game): an admin
opens **Kiln menu > Server > Kilnwarden**, sets up hosted access there (the claim link opens in the browser after Kiln
asks) and creates the owner account with a name and a password typed into masked fields; the first admin to finish
becomes the owner. Afterwards the owner (or an account allowed to manage accounts, linked to that player's Steam
account) adds accounts from the same window. The passwords are sealed to the server on the wire and never logged.
`"gameSetup": false` in `settings.json` turns the window off. Thanks to AlphaNovaLight and Felup for asking for it.

How the console-only setup is protected: until the owner exists, only the server console can open the panel to the
internet, for an hour at a time, through the relay only (no port opens). The account link it gives works once, for 30
minutes, and only once the name has its trusted certificate. The link in `kiln.log` never creates the account over the
internet, so a log you share for help opens nothing. Every other setup link needs the console, a file you upload into
the server folder, or an admin in the game, so someone who can only read the server folder (a read-only FTP account,
a backup, a shared support zip) can't take your panel first; and none of them is written to `kiln.log`.

## Adding mods from the panel

Open **Mods** and drop a mod's .kiln or zip anywhere on the page, or press **Add mods** and pick one or more files. For each, the
panel reads it, uploads it in pieces (with progress; Cancel stops it), and says what it is:

- **A Kiln mod for the server** (`kiln.mod.json`, `"side"` server or both): it shows where it goes (`kiln/mods/<id>.kiln`
  for a `.kiln` package, or `kiln/mods/<id>` for a mod folder), whether it installs or updates (and replaces which
  version), and whether players need it too (`"clients": "mod"`: everyone who joins needs the same mod in their own
  game). Tick that you trust where it comes from, then **Stage the install**. It is put in place at the next start of
  the server, before any mod loads; **Restart now** appears where the panel can restart the server (Supervision says
  who brings it back).
- **A .kiln file**, or the release zip that holds only one, is staged directly as `kiln/mods/<id>.kiln` (or
  `kiln/disabled/kiln/<id>.kiln` if the mod is currently switched off). Any older folder or `.kiln` copy of the same
  mod is replaced at the next start and kept for one rollback.
- **A client-only mod** (`"side": "client"`) is refused with the reason: players add it to their own game.
- **Another kind** (a native mod, a Kiln plugin, EMF, EML, ShroudForge, an XHL companion, a DLL, a modpack) is refused
  with what it is and where it would go on a server: the panel stages Kiln mods only. Use the Kiln Launcher's Servers page
  for those, or copy them there yourself while the server is stopped.

**Remove** on a mod folder or `.kiln` package takes the mod off at the next start; until then, **Cancel** under Next
start keeps it, and after it, one rollback brings it back. A zip is fine as a release zip holding a `.kiln` file, the
mod's own folder zipped, a folder with the mod in it (a readme next to it is left out), or laid out from the server
folder (`kiln/mods/<id>/...`). Several mods in one zip are refused: add each mod's `.kiln` or zip. A `.kiln` file is
switched off by moving it to `kiln/disabled/kiln/` (where the Kiln Launcher keeps switched-off mods) and on by moving
it back.

Only an owner account adds, updates and removes mods, or a role you name the permission `updates.install` in (Users &
Roles, with `updates.view` to see the page; a wildcard like `updates.*` doesn't count, and only an owner can hand it
out). The panel asks for your password or code again when an upload starts
and when you stage it. **On a rented host,** the panel installs mods as your own action as the server's owner; your
host's terms still apply (some forbid uploading programs). Through hosted access (`<name>.kiln.nexus`) uploads go
through the relay like every page, encrypted end to end; see [docs/hosting-routes.md](docs/hosting-routes.md) for its
limits.

## Pick your route

How you reach the panel depends on where your server runs.
[docs/hosting-routes.md](docs/hosting-routes.md) has the step-by-step guide for each route, with the log lines you
may see.

| Your server | Route | What you need |
|---|---|---|
| **Home PC or LAN** | Open it on the server's machine, or use the Kiln Launcher. For other devices at home, set the bind address and add an IP allowlist for your network. | Nothing extra; for other devices, one open port on that PC |
| **VPS or cloud machine** | The Kiln Launcher over SSH (nothing open but SSH), or your own address: open the port and get a free Let's Encrypt certificate from the panel (HTTP-01 on port 80, TLS-ALPN-01 on port 443) or use your own certificate files | SSH, or an open TCP port and a name pointing at the server (a free dynamic DNS name works) |
| **Rented game server** (FTP and a web console only) | Hosted access at `https://<name>.kiln.nexus`. With one extra port from your host: direct HTTPS with a self-signed certificate. | File access over FTP/SFTP; outbound HTTPS from the server |
| **Docker or Pterodactyl** | A published port (an allocation) with `bind` set to `0.0.0.0` inside the container, or hosted access | One more TCP port, or outbound HTTPS only; the data folder on the persistent volume |
| **Behind CGNAT, or IPv6 only** | Hosted access. With IPv6 only, a direct IPv6 address also works, but IPv4-only visitors can't reach it. | Outbound HTTPS (IPv4 or IPv6) |

The Kiln Launcher routes need Kiln 0.2.0-dev.31.14 or newer (see Install). You can also put the panel behind your own
reverse proxy: turn its TLS off and mark the proxy as trusted.

For a server you can only reach over FTP, `kilnwarden setup hosted <name>` does the whole setup from the console, or
from a `.txt` file uploaded over FTP (above). The older switch `"remoteSetup": true` in
`kiln/data/kilnwarden/settings.json` still opens the setup page to other machines before the owner exists; it stays off
unless you turn it on.

## Security in plain words

- **No default password.** The owner account is made with a one-time setup link from the server's log or console, or
  (0.1.5) one an admin asks for in the game, which only that player sees.
- **It starts closed.** The panel listens only on the server's own machine until there is an owner and you open it up.
  Before that, only the server console's `kilnwarden setup hosted` makes it reachable, through hosted access, for an
  hour at a time, and only with the console's one-time link. A public address makes the log warn loudly.
- **Strong sign-in.** Passwords are stored as PBKDF2 hashes (600,000 rounds). Two-factor sign-in, with recovery
  codes, can be required per role. A second password or code check comes before sensitive changes.
- **Least privilege.** Each role sees and does only what it is allowed to, down to single commands. Moderators can't
  run admin commands, and the console is owner-only by default.
- **Hard to attack from a browser.** HTTPS with HSTS, a strict content security policy, SameSite cookies, Origin
  checks, rate limits and lockouts, request size and time limits, and an optional IP allowlist.
- **Everything is written down.** The audit log records every change and who made it.
- **A lost owner password needs the server, not a sign-in.** `kilnwarden owner reset <name>` in the server console (or a
  console text file over FTP) gives a one-time link for a new password. A Discord or Steam sign-in never does.
- **Checked packages.** Mod packages are checked by SHA-256, and by minisign signature against keys you trust. You
  can require signatures. A mod is code that runs in your server, so only an owner account can add, update or remove
  one (or a role you give the "updates.install" permission by name), each time after a second password or code check.
  Uploads are capped (256 MiB by default), read in pieces, and every archive is checked for paths that escape their
  folder, links, Windows device names and zip bombs. Nothing is written over a running server: the change waits for the
  next start, and the audit log (and your webhooks, event "mod.staged") say who added what, with its SHA-256.
- **Your data stays on your server.** Accounts, logs, metrics and settings are in `kiln/data/kilnwarden/`. Secret
  files there (accounts, sessions, keys) are written owner-only. The panel only calls out to what you turn on: Let's Encrypt,
  Steam, the Discord sign-in broker, the relay, your webhooks, and the URLs you install mods from.

Before release, the code had a security review and fuzz testing. If you find a problem, please report
it privately: see [SECURITY.md](SECURITY.md).

## Lost the owner's password

Every password change asks for the current password, so an owner who lost it gets a new one from the server itself:

1. Run `kilnwarden owner reset <your account name>` in the server console. On a rented server without a console, make a
   text file `reset.txt` holding that line, upload it to `kiln/control/console/` over FTP, wait a few seconds and open
   `reset.result.txt` next to it.
2. Open the link in the answer (`https://<panel>/reset#code=...`), or open `/reset` on the panel and paste the code.
3. Type the new password twice. Every session of that account ends; sign in with the new password.

The link works once, for 15 minutes, and a new one replaces the last. Two-factor, if on, stays on. Only the server
console makes one: not the game's chat, not the panel's Commands page, and never a Discord or Steam sign-in. kiln.log
and the audit log (`auth.owner_reset_code`, `auth.owner_reset`) say when a code was made and used, never the code. In the
game, **Kiln menu > Server > Kilnwarden** shows the same hint to an owner whose Steam account is linked.

## Hosted access on kiln.nexus

**kiln.nexus is frostdev's own domain for Kiln. It has no affiliation with Nexus Mods (nexusmods.com).**

Hosted access gives your panel an address like `https://myserver.kiln.nexus` with no port forwarding. Your server
keeps one outbound connection to frostdev.io's relay on port 443, and the relay hands each browser connection to it.
That is what makes it work on rented game servers, behind CGNAT, with IPv6 only and in containers.

- **frostdev never decrypts your traffic.** The relay reads only the name the browser asks for and passes the
  encrypted bytes through. TLS ends inside your game server, with your panel's own Let's Encrypt certificate, whose
  key never leaves your server, so the relay has nothing to decrypt with.
- **You claim your name with Discord.** The setup wizard (or **Panel settings > Hosted access**, or the console commands
  `kilnwarden setup hosted <name>` and `kilnwarden claim`) makes a one-time claim link signed with the panel's own key. Open it on the claim pages,
  `https://claim.kiln.nexus`, sign in with a Discord account that is a member of the Kiln Discord, and claim the name.
  Each Discord account holds one name.
- **Your server can undo a move.** Moving your name to another server, or releasing it, waits 24 hours. Until then the
  name stays with your server, whose panel shows a notice with **Undo**: someone who gets into your Discord account
  can't take your name in one go.
- **What the relay sees:** the panel's name, your visitors' IP addresses, when they connect, and how much data flows.
  The relay keeps counts, not addresses. nginx in front of it records a visitor's address only when a connection
  fails, and keeps it 14 days.
- **One limit to know:** the relay's operator controls the DNS for `kiln.nexus`, so in principle it could get a
  certificate for your name. We commit not to, and the [Kiln privacy page](https://frostdev.io/kiln/privacy) says so.
  A `kiln.nexus` CAA record forbids wildcard certificates, so no single certificate can cover every panel's name.

![Hosted access in Panel settings: the name and a claim link](art/screens/hosted-access.png)

Hosted access is live: the relay and the claim pages at `https://claim.kiln.nexus` are open, and the landing page at
`https://kiln.nexus` says what the domain is. Panels from Kilnwarden 0.1.0 work with it too; 0.1.1 adds the move
notice with Undo and links to the claim pages directly.

## Privacy

Kilnwarden keeps its data on your server. frostdev.io only takes part if you turn on hosted access or Discord sign-in.
What frostdev.io sees and keeps for them is on the Kiln privacy page:
**[frostdev.io/kiln/privacy](https://frostdev.io/kiln/privacy)**.

**Item and creature pictures.** The admin pages show the game's item icons, creature pictures and names. A dedicated
server has no game art, so by default admins' browsers load them from Kiln's public asset API, `assets.kiln.nexus`,
which Cloudflare serves for frostdev. Cloudflare sees each browser's IP address and which pictures it asks for, as
with any website. The API sets no cookies and keeps no log of who asked: it counts requests, and its rate limit counts
them per address for a minute only. The panel sends no Referer, so a picture's request does not tell the API your
panel's address; its JSON requests (whether creature pictures are published, and a page's names file when the page
shows the game's names) carry your panel's origin, as every cross-origin fetch does. Since 0.3.5 the same setting also
gives the Map page, where the server has no map art of its own, the map art for your server's game build (terrain,
markers and their icons, never the game's fonts) and Find & filter's data from the same API; those requests carry your
panel's origin too, and no cookies. To turn it off:
Panel settings > Map art > **Load item and creature pictures from frostdev's CDN** (`settings.json`
`"gameArt": {"cdn": false}`). The pages then show plain tiles and type glyphs, the Map a plain background, and nothing
is fetched.

## For mod authors: the extension API

If your mod's admin features are commands, they already show up as forms on the Commands page: nothing to do.

For more, the panel exports `Kilnwarden.Api.dll` (its own version, 1.0.0). With it, your mod can add a page (made of
blocks, or your own script in a sandboxed frame), actions, overview widgets, typed settings, live events and webhook
events. Declare Kilnwarden as an **optional** dependency, so your mod still loads without it.

```sh
dotnet new install <this repo>/templates/kilnwarden-module
dotnet new kilnwarden-module -n Lighthouse --moduleId lighthouse --modId lighthouse-panel
```

Read [docs/extension-api.md](docs/extension-api.md) and see the sample in `samples/Kilnwarden.Sample`.

## Building from source

You need .NET 10, [Bun](https://bun.sh), and Rust with `cargo-xwin` and LLVM (for the Windows TLS library). The Kiln
SDK (`Kiln.Sdk` and `Kiln.TestKit`, the version `global.json` names: 0.2.0-dev.32.30) comes from that Kiln release's
public NuGet feed (`nuget.config`).

```sh
bash native/kwtls/build.sh all              # the TLS library: dist/kwtls-1.0.0.dll and a host build for the tests
(cd web && bun install --frozen-lockfile && bun run build && bun run test)
dotnet test tests/Offline -c Release
bash tools/release/pack.sh
```

The release script builds both editions and writes `dist/kilnwarden-<version>.kiln` with the release zip that holds it,
`dist/kilnwarden-<version>.zip` (GitHub), and `dist/kilnwarden-<version>-nexus.kiln` with
`dist/kilnwarden-<version>-nexus.zip`, with sizes and SHA-256 hashes. `KilnwardenEdition=github` is the MSBuild default;
`-p:KilnwardenEdition=nexus` defines `KILNWARDEN_NEXUS`, compiling out the official Kiln updater's routes and downloads.
Build the matching web app with `VITE_KW_EDITION=github` or `VITE_KW_EDITION=nexus`; packing refuses mismatched editions.
The Nexus card links to Nexus Mods instead of checking for releases; runtime links in Add mods are refused, while
owner-picked runtime ZIP uploads remain available. The GitHub card checks the owner's selected channel and verifies
the official runtime ZIP against SHA256SUMS before using Kiln's existing stage/restart operations (checksums, not signatures).

`KilnPack` writes intermediate packages under `bin/Release/<edition>/`. It refuses a build without the web app or the
TLS library, or with a TLS library that doesn't match its build manifest. The zip is reproducible:
`tools/release/repro.sh [commit]` builds both editions twice from clean exports and compares each edition's bytes.
The release script sets `SOURCE_DATE_EPOCH` to the source commit's time (a fixed epoch for an export); you can override it.

Discord sign-in needs the broker's public keys built in: release zips from 0.1.1 on pin frostdev.io's broker. For
your own build, save `https://frostdev.io/kiln/auth/discord/keys` as a file and add
`-p:WebAdminBrokerPins=/absolute/path/to/pins.json` to the build and pack commands; without it, Discord sign-in stays
off in that build.

Other checks:
- Browser tests: `cd web && KILN_UI_WORKTREE=<a Kiln checkout> bunx playwright test` (a dev host and a mock Kiln.Admin,
  no game needed).
- The look's goldens: `cd web && KILN_UI_WORKTREE=<a Kiln checkout> bun run goldens` compares the key screens with the
  pictures in `web/e2e/goldens/` (`--update-snapshots` takes them again; `web/e2e/goldens.spec.ts` says what they need).
- Fuzzing: `dotnet run -c Release --project tests/Fuzz -- <target|all> <seconds>`.

How it's built: [DESIGN.md](DESIGN.md). What the mod sends to the relay and the sign-in broker:
[docs/protocol-relay-broker.md](docs/protocol-relay-broker.md).

## License and credits

Kilnwarden is MIT licensed: see [LICENSE](LICENSE). It includes third-party code and fonts under their own licenses,
listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt):

- the Kiln Launcher's admin pages (`@kiln/admin-ui`, MIT), whose live map builds on the
  [Enshrouded Interactive Map](https://github.com/nicolasferreiraxn/Enshrouded-Interactive-Map) by Nicolas Ferreira (MIT)
  and [Leaflet](https://leafletjs.com) (BSD-2);
- [rustls](https://github.com/rustls/rustls) and its dependencies for TLS;
- React, TanStack Query and Virtual, React Router, Zustand, Lucide icons and qrcode-generator;
- the Instrument Sans and Inconsolata fonts (SIL Open Font License); the vendored admin pages' stylesheet in this
  repository also holds the launcher's Alegreya Sans and Grenze Gotisch, which the built panel no longer ships.

The map's terrain is the game's own art, so it isn't in the zip. Kiln's launcher makes it automatically, in its data
folder's `admin-assets` (`%LOCALAPPDATA%\Kiln\admin-assets` on Windows, `~/.local/share/kiln/admin-assets` on Linux, or
that folder inside your Kiln data folder if you moved it in Settings). When the launcher runs on the server's own
computer, the Map page's **Copy it from the Kiln Launcher** button copies it into `kiln/data/kilnwarden/map-assets/`.
Elsewhere, copy that folder's `map` and `data` there by hand. Players, zones and Flame Altars show without it.

Made by Frostdev. Kilnwarden is unofficial and not affiliated with or endorsed by Keen Games. kiln.nexus is frostdev's
own domain and has no affiliation with Nexus Mods (nexusmods.com).

## Support

[![Support Kiln and our mods on Ko-fi](https://frostdev.io/kiln/support/ko-fi-banner.png)](https://ko-fi.com/frostdev_ops)

Kiln and our mods are free. If they make your Enshrouded better, you can support us on Ko-fi.
