# Reaching the panel: a route for every kind of server

Kilnwarden runs inside your dedicated server. How you reach it depends on where that server runs. This page has
one section per setup: the steps (plain words, for the wiki and the README), what the log says when something is
wrong, and who can reach what. Everything the panel keeps is in `kiln/data/kilnwarden/` in the server folder; the
log is `kiln/logs/kiln.log`.

| Your server | Route | What you need |
|---|---|---|
| Any, with Kiln 0.2.0-dev.31.33 or later on your own game too (Kilnwarden 0.2.0) | **In the game**: Kiln menu > Server > Kilnwarden (section 0), then any route below | the server's admin rights in the game |
| Rented game server: FTP and a web console, no SSH, maybe no extra port | **Hosted access**: `https://<name>.kiln.nexus` through frostdev.io's relay. Or **direct HTTPS** on one extra port from your host | file access (FTP/SFTP), outbound HTTPS (TCP 443) from the server, a Discord account in the Kiln Discord to claim the name; or one more TCP port |
| VPS or cloud VM, or a home server with a public IP | **Your own address** (direct HTTPS on an open port), or **the Kiln Launcher over SSH**, or hosted access | an open TCP port and a name with a real certificate; or SSH; or as above |
| Docker, Pterodactyl | **A published port**, or **hosted access** | one more TCP port (allocation), `bind` 0.0.0.0 inside the container; or outbound TCP 443 |
| Home server behind CGNAT, or with IPv6 only | **Hosted access**; with IPv6, direct IPv6 | outbound TCP 443 (IPv4 or IPv6) |

**Hosted access is live.** frostdev.io's relay and its claim pages at `https://claim.kiln.nexus` are open. Panels from
Kilnwarden 0.1.0 work with it; 0.1.1 adds the 24-hour move notice with Undo (section 1). Sections 1 and 2C describe how
to set it up.

**kiln.nexus is frostdev's own domain for Kiln. It has no affiliation with Nexus Mods (nexusmods.com).**

Hosted access never decrypts: the relay reads only the name your browser asks for (the TLS ClientHello's server
name) and passes the encrypted bytes on. TLS ends inside your game server, with the panel's own Let's Encrypt
certificate for `<name>.kiln.nexus`, whose key never leaves the server.

**The Kiln Launcher's "Open web panel"** (sections 2A and 2C) needs Kiln 0.2.0-dev.31.14 or newer: earlier launchers
look for the mod's old name. With an older launcher, use the setup link from `kiln.log` and an SSH tunnel.

## 0. In the game, with Kiln on your PC (Kilnwarden 0.2.0)

With Kiln 0.2.0-dev.31.33 or later on the server and on your own game, you set the panel up from inside the game, on any
kind of server, with no browser and no file access:

1. Join your server as a player with its admin rights (the user group with kick and ban, or a `permissions.json` grant).
2. Open the Kiln menu (Insert, or the pause menu's Mods), go to **Server**, pick **Kilnwarden**.
3. For hosted access, type a panel name (3 to 40 of a-z 0-9 -) and press **Set up hosted access**: the window shows a
   claim link for `<name>.kiln.nexus` that works once, for 15 minutes. **Open in browser** asks you first and shows the
   site's name; sign in with your Discord account in the Kiln Discord. The checklist above it shows connected, claimed,
   secure and ready as they happen. Without hosted access the panel already listens on the server's own computer.
4. Type a name and a password twice, keep **Link this account to my Steam account** on, and press **Create the owner
   account**. The first admin to finish becomes the owner. Then sign in at `https://<name>.kiln.nexus/` once the
   checklist is all done, and turn on two-factor sign-in in My account.
5. Later, as the owner (or an account with the right to manage accounts, linked to your Steam account), the same window
   lists the accounts and adds one: name, password, a role, and your own password as proof.

Never type your Steam, Discord or game password in a server's window: Kiln shows that line on every page that asks for
a password. The window's password fields are sealed to the server on the wire, never logged, and cleared from your game
right after you press the button. To turn the window off, set `"gameSetup": false` in `kiln/data/kilnwarden/settings.json`.
An older Kiln on your game, or none, still has `/kilnwarden setup` and the console routes below.

## 1. A rented game server (FTP and the host's web console): hosted access

Without hosted access, a rented server needs one extra TCP port from the host: set `bind` and `port` as in section 2B
and open the panel with its self-signed certificate. The first sign-in works the same way as step 6 below.

The server dials out to `frostdev.io` on port 443 (a WebSocket) and keeps that link open. Browsers open
`https://<name>.kiln.nexus`; the relay hands each connection to your server over that link. No inbound port, no port
forwarding, works behind the host's NAT and when only outbound HTTPS is allowed. The panel itself stays on the
server's loopback address.

### Steps (Kilnwarden 0.1.2 and later)

1. **Install.** Stop the server. Over FTP, put Kiln's server pack and Kilnwarden into the server folder
   (`kiln/mods/kilnwarden/kiln.mod.json` must exist). Start the server.
2. **In the server console**, type `kilnwarden setup hosted myserver` (your name: 3 to 40 of `a-z`, `0-9` and `-`, not
   starting or ending with `-`; a few are kept for Kiln itself, such as `www`, `api`, `admin`, `kiln` or `claim`). It
   writes every setting itself (relay.json, settings.json's TLS mode, acme.json's DNS-01) and answers with a claim link.
   No web console? Upload a text file holding the command as `kiln/control/console/setup.txt` and download
   `setup.result.txt` (or `.json`) a few seconds later (Kilnwarden 0.1.5; the next section has the steps).
3. **Claim the name.** Open the claim link yourself (it works once, for 15 minutes), sign in with your Discord account
   (a member of the Kiln Discord; one name per account), check the name and press **Claim**.
4. **About two minutes later, type `kilnwarden setup`.** Until the name is ready it shows a checklist (connected,
   claimed, secure, ready) and what to do next; then it answers with a link to create your account at
   `https://myserver.kiln.nexus/setup#token=...`. That link works once, for 30 minutes.
5. Open it, choose your name and password, and you are in. The setup carries on in the panel (Discord sign-in for
   helpers, optional). In **My account**, turn on two-factor sign-in.

`kilnwarden status` shows the checklist at any time. The console's setup keeps hosted access open for an hour without
an owner; type `kilnwarden setup` again if it closed (a restart closes it too).

**How this is protected.** Until the owner exists, the panel never listens on a public address; only the server console
opens it through the relay, for an hour at a time. The account link of step 4 is made only once the name has its
trusted Let's Encrypt certificate, so the browser checks the panel's identity before the password is typed. The link in
`kiln.log` only works on the server's own machine: it never creates the owner through the relay, so a log shared for
help opens nothing. Neither the claim link nor the account link is written to `kiln.log`.

### No console, and the host refuses `.cmd` files (Kilnwarden 0.1.5)

Some hosts (G-Portal, HostHavok, Apex Hosting, BisectHosting and others) give no console and refuse uploads of
anything that counts as a program, and a `.cmd` file counts as one there. Kilnwarden 0.1.5 reads plain `.txt` files
in Kiln's console folder itself, and an admin can also ask for the account link in the game. Thanks to JaceTheGrayOne
on Nexus Mods for the report and both ideas.

**By FTP** (upload a text file, download the answer):

1. **Install** as in step 1 above, and start the server.
2. On your PC, make a text file named `setup.txt` holding one line: `kilnwarden setup hosted myserver` (your name, as
   in step 2 above). Upload it into `kiln/control/console/`, and keep its name as it is.
3. A few seconds later, download `kiln/control/console/setup.result.txt` and open it in a text editor: the claim link
   is on a line of its own; copy the whole line (`setup.result.json` next to it holds the same answer in Kiln's format).
   Before 0.1.6 the `.json` file held the link's `&` as `\u0026`, and a link copied from it was refused as "not a claim
   link". Open it yourself (it works once, for 15 minutes) and claim the name with Discord.
4. About two minutes later, upload `setup.txt` again, now holding `kilnwarden setup`, and download
   `setup.result.txt` again. Until the name is ready it holds the checklist; then the link to create your account at
   `https://myserver.kiln.nexus/setup#token=...` (it works once, for 30 minutes).
5. Open it, choose your name and password, and you are in.

`kilnwarden status` works the same way (any name works, such as `status.txt`, answered in `status.result.txt` and `status.result.json`).
Kilnwarden reads a `.txt` file (never its own `<name>.result.txt` answers) once it has stopped changing for 2 seconds, so a file still uploading is never read,
then removes it, as Kiln does with a `.cmd` file. Only Kilnwarden's commands (`kilnwarden setup`, `kilnwarden setup
hosted <name>`, `kilnwarden status`, `kilnwarden claim`) run from a `.txt` file; for any other line the answer says so
and nothing runs (Kiln's own commands still need a `.cmd` file). A file saved by Notepad works, whichever encoding.

A file with nothing in it (empty, or only spaces and blank lines) is not read at once: Kilnwarden leaves it alone until
it has stayed that way for 30 seconds, because some hosts' web file managers (G-Portal's, for one) create the file first
and save what you typed later. Text that arrives in that time is run as usual, a couple of seconds after the last change.
A file still empty after 30 seconds is answered with "The file was empty, so nothing ran. Write the command in a text
editor on your PC, then upload the finished file." (`ok` is `false` in `<name>.result.json` and the sentence is the
entry's `error`, as for every other answer where nothing ran; `<name>.result.txt` shows it after `Error:`). A file holding
only `//` comments gets the same answer, after the usual 2 seconds. This holds for every name (`claim.txt`, `setup.txt`,
`status.txt`, ...). A save that comes after the 30 seconds finds the file gone: upload the finished file instead. To
avoid the wait altogether, write the file on your PC and upload it finished, instead of creating and typing it in the
host's web editor. Thanks to AcidReflux for the report.

**In the game** (an admin types a command):

Join your server as a player with its admin rights: a user group with the kick/ban right in
`enshrouded_server.json`, such as the admin group's password, or a grant in Kiln's `permissions.json`.

1. Once the name is claimed (steps 2 and 3 above), type `/kilnwarden setup` in the chat. The answer is a chat line
   only you see: until the name is ready, the checklist; then the link to create your account. It works once, for 15
   minutes; type it into your browser.
2. On a server that runs on the PC you play on, `/kilnwarden setup` works without hosted access: the link then works
   in a browser on that PC.
3. Once the owner exists, `/kilnwarden setup` says so and makes no link. Your helpers get an account from the owner
   in the panel (**Users and roles > New account**), or sign in with Discord if the owner switched that on.

Asking again waits 30 seconds per player (10 asks every 10 minutes in all), and every ask is in the panel's audit log.
`kilnwarden setup hosted` and the claim link stay in the console and in console files: the claim link is far too long
to type from the game's chat. Players without the admin rights get Kiln's "You may not use /kilnwarden".

**How this is protected.** Apart from the link in `kiln.log`, which works only on the server's own computer, no setup link
appears by itself: each one needs an action from someone who runs the server (a file uploaded into the server folder,
the console, or an admin in the game). A link that works over the internet, written at start-up without one, could be
taken first by anyone who can read the server folder: a sub-user with read-only file access, the host's support, a
backup or a shared support zip, and whoever opens it first becomes the owner. Uploading a file proves write access to
the server folder, the same proof as a `.cmd` file. In the game, only players with the server's admin rights can ask,
only until the owner exists, and the answer goes to that player alone, never to the other players. These links are
never written to `kiln.log` or any other log; the log only says who got one in the game.

### By hand (Kilnwarden 0.1.1, or to see what the console writes)

1. Start the server once, so the panel makes its data folder, then stop it.
2. Edit three files in `kiln/data/kilnwarden/` over FTP (create them if they are missing; keep any other settings):
   - `relay.json`: `{"enabled": true, "origin": "https://frostdev.io", "host": "myserver.kiln.nexus"}`
   - `settings.json`: `"tls": {"mode": "acme", "hostnames": ["myserver.kiln.nexus"]}` and `"remoteSetup": true`.
     Leave `bind` at `127.0.0.1`.
   - `acme.json`: `{"format": 1, "acceptTerms": true, "challenge": "dns-01", "names": ["myserver.kiln.nexus"]}`
     (`acceptTerms` accepts Let's Encrypt's terms).
3. Start the server and claim the name with `kilnwarden claim` (its answer file holds the link).
4. Once the name is claimed, the next try connects (`Kilnwarden relay connected for myserver.kiln.nexus`) and the
   certificate follows by DNS-01 within a few minutes (`ACME: new certificate for myserver.kiln.nexus`).
5. The setup link is in `kiln/logs/kiln.log` (with `remoteSetup` on it names `https://myserver.kiln.nexus/setup#token=...`
   first), or comes from `kilnwarden setup`. Open it, create the owner. `remoteSetup` has no effect once the owner exists.

The Kiln Launcher's "Open web panel" needs the server on your PC or reachable over SSH, so for a rented server just
open `https://myserver.kiln.nexus` in your browser and sign in with your panel account.

### What the log says (`kiln/logs/kiln.log`; Panel settings > Hosted access shows the same)

| Line | Meaning, what to do |
|---|---|
| `relay for myserver.kiln.nexus: the relay does not know myserver.kiln.nexus for this server's key: claim the name (Panel settings > Hosted access > Claim this name, or the console command kilnwarden claim; or send relay-public.pem to the relay's operator), or it was released or banned (relay HTTP 403)` | Not claimed yet (step 4), the claim lapsed (no connection within an hour: claim again), the key changed (you deleted `relay-key.pem`: a claim link from the new key moves your name to it), or the name was released or banned. |
| The claim page: "This claim link was used already", "has expired", "the name service restarted" | Each link works once, for 15 minutes, and not across a relay restart: a fresh one in one step from the game (Kiln menu > Server > Kilnwarden > Make a new claim link), `kilnwarden claim`, or Panel settings > Hosted access. A link the claim pages refused (the name taken, the service busy) keeps working for the rest of its 15 minutes. |
| The claim page: "This account already has <name>" | One name per Discord account: press **Release <name> and claim <new name>** on the same page (since 2026-11-30; a pending name is free at once, one in use keeps reaching its server for 24 hours). Your server's own name typed again needs no claim at all: the setup says it is already this server's. |
| The claim page: "Another Discord account holds it" | The name is your server's already, but under another Discord account: sign out and sign in with that one. |
| A notice on every page: "This panel's name ... is being moved to another server on ..." | Someone signed in with the Discord account that holds the name asked to move it. Not you? **Undo** (the owner), then secure that Discord account. |
| `relay for myserver.kiln.nexus: myserver.kiln.nexus is moving to this server's key: it switches on ...` | This server is the new home of a name in its 24-hour move. Nothing to do: it connects then. |
| `relay: myserver.kiln.nexus moved to another server's key on ...` | The name moved away (asked on the claim pages, not undone within 24 hours). Not you? Ask the relay's operator on the Kiln Discord. |
| The claim page: "<name> is taken" or "is reserved" | Pick another name (`relay.json` `host`, and the same in `settings.json` `tls.hostnames` and `acme.json` `names`), restart, make a new link. |
| The claim page: "Only for members of the Kiln Discord" | Join the Kiln Discord server with that account, then sign in again. |
| `... the relay refused this server's signature: the server's clock is off by more than two minutes, or the relay restarted a moment ago (retrying) (relay HTTP 401)` | Fix the server's clock (ask the host); a relay restart clears by itself. |
| `... cannot connect to frostdev.io:443: outbound HTTPS is blocked here or the network is down` / `... within 8 s: outbound HTTPS is blocked (dropped) here` | The host blocks outbound TCP 443. Ask them to allow it to frostdev.io. |
| `... cannot look up frostdev.io:443: this server's DNS does not answer for it` | The server's DNS is broken or filtered. |
| `... TLS to frostdev.io:443 failed: something between this server and the relay intercepts HTTPS, or this server's clock or certificate store is wrong` | An intercepting proxy or firewall, or a wrong clock. |
| `... the relay is limiting this address` (429), `... the relay is full or restarting` (503) | The relay's limits (many servers behind one address) or maintenance; it retries. |
| `relay for ...: relay-key.pem cannot be read` | Delete `relay-key.pem` and `relay-public.pem`, restart, register the new public key. |
| `Kilnwarden: set up your panel (about 2 minutes).` and `On this computer, open ...` | The first start. On a rented server, use the console instead (steps 2 to 4). |
| The account page: "This link only works on the server's own computer" | That was kiln.log's link, opened over the internet. Type `kilnwarden setup` in the console for one that works there. |
| The claim checklist waits at Secure | The certificate comes a minute or two after the claim; `kilnwarden status` says if it failed and when it tries again. |
| `REMOTE SETUP: no owner account yet and settings.json remoteSetup is on ...` | Expected until you create the owner (step 6). |
| Panel settings > Certificate: `dns-01 needs the enabled relay and its registered hostname as the only ACME name` | `acme.json` `names` and `relay.json` `host` must be the same one name. |
| `no owner account yet (settings.json remoteSetup orders before it)` | The certificate waits for the owner; turn `remoteSetup` on to get it before. |
| The browser: "connection closed" / "can't be reached" at `https://myserver.kiln.nexus` | The server is offline, the name is not registered, or not connected yet: the relay closes the connection without answering. |
| The browser warns about the certificate | The Let's Encrypt certificate is not there yet (the panel serves its self-signed one meanwhile). Wait for `ACME: new certificate`; check `acme.json`. |
| `the setup link is wrong or was used` | Each link works once; get a new one with `kilnwarden setup` (or restart for a new one in the log). |
| `Kilnwarden: answered the console file setup.txt (1 line) in setup.result.json and setup.result.txt` | Your `.txt` file was read (0.1.5): download the answer next to it (`setup.result.txt` since 0.1.6). |
| "This claim link is not valid: the link is not a claim link (copy the whole link)" | Copy the link from `setup.result.txt`, the whole line. A link copied from the `.json` of Kilnwarden 0.1.5 had `\u0026` in place of `&`: update to 0.1.6. |
| `setup.result.txt` (or `claim.result.txt`, ...) says "The file was empty, so nothing ran." | The file had no command in it when Kilnwarden read it (nothing, only spaces, or only `//` comments), most likely because the host's web editor had not saved the text yet. Write the command in a text editor on your PC and upload the finished file. |
| `Kilnwarden: cannot read and remove the console file setup.txt (...)` | The file is read-only or still open on the server; nothing ran. Upload it again (or ask the host about file permissions). |
| `Kilnwarden: a setup link (one use, 15 minutes) went to <player> (Steam <id>) in the game, in a chat line to that player alone` | An admin asked with `/kilnwarden setup` (0.1.5). Not you, and no owner yet? Check who knows your admin group's password. |
| The game's chat: `You may not use /kilnwarden.` | You don't have the server's admin rights (step "In the game" above). |
| The game's chat: `Wait 25 seconds, then type /kilnwarden setup again.` | Asked again too soon: one ask every 30 seconds per player, 10 every 10 minutes in all. |

### Lost the owner's password

Upload a text file `reset.txt` to `kiln/control/console/` holding one line, `kilnwarden owner reset <your account name>`.
A few seconds later `reset.result.txt` next to it has a one-time link, `https://myserver.kiln.nexus/reset#code=...`
(and the code, for the panel's `/reset` page): open it and set a new password. It works once, for 15 minutes; every
session of that account ends. kiln.log says `Kilnwarden: the server console (console file) made a one-time code to set a
new password for the owner account '<name>'`, never the code. The game's chat and the panel's Commands page can't make
one: only the server console and its files, which only someone who runs the server can reach. An owner whose Steam
account is linked sees the same hint in **Kiln menu > Server > Kilnwarden**.

### Who can reach what

- Anyone on the internet can open `https://myserver.kiln.nexus` and see the sign-in page (and, before the owner
  exists with `remoteSetup` on, the setup page). Only the one-time link creates the owner: it is in `kiln.log` and
  in the console's answer file, which only someone with your FTP or console access can read, and they control the
  server anyway. The `/reset` page is public too, but sets a password only with a code from `kilnwarden owner reset`,
  which is in the console's answer alone. Sign-in limits, lockouts, two-factor and the IP allowlist apply as everywhere; the relay passes the
  browser's real address to the panel.
- frostdev.io sees which name is asked for, when, how many bytes, and the visitor's address. The relay keeps counts,
  not addresses. nginx in front of it records a visitor's address only when a connection fails, and keeps it 14 days.
  It never sees inside the TLS connection. Details: [the Kiln privacy page](https://frostdev.io/kiln/privacy).
- The relay's operator can create the `_acme-challenge` record for your name (that is how your certificate is
  issued), so the operator could in principle get a certificate for `myserver.kiln.nexus` too. We commit not to, and
  the [Kiln privacy page](https://frostdev.io/kiln/privacy) says so. A `kiln.nexus` CAA record forbids wildcard
  certificates, so no single certificate can cover every panel's name. You can't add a CAA record of your own: the
  zone is the operator's.
- Limits per server: 20 browser connections at once (10 per visitor address), 4 MiB/s, 8 GiB a day.

### Adding mods on a rented host (0.1.5)

Hosts that block uploading programs by FTP don't stop you adding mods: drop the mod's zip on the panel's **Mods** page
(README, "Adding mods from the panel"). The panel checks it, says what it is and where it goes, and stages it for the
next start through Kiln's staged updates; **Restart now** applies it where the panel can restart the server. Only an
owner account (or a role given `updates.install`) can, after a second password or code check.

- **It is your action, under your host's terms.** The panel installs a mod as the server owner's own action, from inside
  the server's process. Some hosts forbid uploading programs, by any route: their terms still apply, and the panel can't
  tell you what they allow.
- **Through hosted access**, an upload is one more encrypted connection through the relay (SNI passthrough: TLS ends in
  the mod, frostdev.io never sees the file). The relay has no cap per upload or per connection; what limits an upload is
  the panel's own cap (`updates.json` `maxUploadBytes`, 256 MiB by default, at most 1 GiB) and the relay's per-server
  budget above: 4 MiB/s (both directions together, shared with everyone using the panel then), so 256 MiB takes a minute
  or more, and 8 GiB a day, after which new connections are refused until the next UTC day. A connection idle for 15
  minutes is closed; the upload's pieces each go in a request of their own (512 KiB), so a slow upload is not cut off by
  that. Each piece has to arrive within the panel's request timeout (10 s by default, `settings.json` `limits.bodyTimeoutMs`).
- **What can't go this way:** a client-only mod (players install it), and the kinds Kiln's staged updates don't place yet
  (native mods, Kiln plugins, EMF, EML, ShroudForge, XHL companions, other engines' mods, modpacks). The panel says so
  with where each would go; those need the Kiln Launcher or a copy made while the server is stopped.
- The claim: frostdev.io keeps your Discord user ID with the name (for the one-name rule and bans), nothing else. Your
  name is yours to release or to move to a new key on [Your panel name](https://claim.kiln.nexus/);
  names nobody connects with for 90 days are released.
- Moving or releasing a name in use waits 24 hours, and your server's panel can undo it (below): someone who gets into
  your Discord account can't take the name from your server in one go.

### Registration

**Claim the name.** Members of the Kiln Discord server claim a name for their server themselves on the claim pages,
`https://claim.kiln.nexus` (an address of their own; Kilnwarden 0.1.1 and later link there, and 0.1.0's links are sent
there too):
1. The panel makes a claim link: Panel settings > Hosted access > **Make a claim link** (the owner, after confirming
   their password), or the console command `kilnwarden claim` (its answer file). The link carries the server's public key
   and the name from `relay.json` `host`, signed with the server's private relay key, so only the server's owner can
   make one. It works once, for 15 minutes.
2. Open it yourself, sign in with Discord (Discord's consent page; frostdev.io reads your user ID, display name and
   membership of the Kiln Discord, then revokes its access), check the name and the key fingerprint (Hosted access
   shows the same one), press **Claim**.
3. The name is yours, held for an hour until the server connects, then live. One name per Discord account.

**Your panel name** (`https://claim.kiln.nexus/`, signed in with Discord): the name, whether the server is connected,
its key fingerprint, what is scheduled for it (with **Cancel**); **Release** (type the name to confirm); and to move it
to a new key (a reinstalled server, a new host, a deleted `relay-key.pem`), make a claim link for the same name on the
server with the new key and open it signed in to the same account.

**Moves and releases wait 24 hours** once the name is in use (a name whose server never connected moves or goes at
once):
- Until then the name keeps reaching the server it is on. That server's panel (Kilnwarden 0.1.1 or later) shows a
  notice on every page, "This panel's name ... is being moved to another server on ... Not you?", with **Undo** for the
  owner (after confirming it is you); kiln.log and `kilnwarden status` say it too.
- **Undo** keeps the name on that server, signed with its own relay key (a Discord account alone can't undo, or stop
  the undo), and unties the name from the Discord account that asked, which then can't simply ask again. To manage the
  name on the claim pages again, make a claim link on that server and claim it with a Discord account you trust. If you
  did not ask for the move, secure your Discord account too.
- The Discord account can **Cancel** the move or release on Your panel name until then.
- The server the name moves to says when it takes over, connects then by itself and gets its certificate after that
  (not before: until the switch the relay refuses its key, DNS-01 included).
- If the old server is gone for good, the move still happens after the 24 hours. After a release, anyone may claim
  the name.

The relay's operator can also register a name by hand for your `relay-public.pem` (optionally for your Discord
account), ban a name (nobody's afterwards) and ban a Discord account (its names too).

## 2. A VPS, a cloud VM, or a home server with a public IP

You have SSH and can open ports, so there are three routes. They combine: the launcher works alongside either of the
others.

### A. The Kiln Launcher over SSH (nothing open but SSH)

This needs Kiln 0.2.0-dev.31.14 or newer (earlier launchers look for the mod's old name). Add the server to the launcher with its SSH connection (the launcher needs `kilnctl` on the server). **Servers >
(your server) > Open web panel** tunnels to the panel's loopback port over SSH, pins its certificate, and signs you
in as the owner (before any owner exists, it opens the setup page straight away). The panel can stay on `127.0.0.1`; no port, no certificate, no
domain. Only you, through the launcher, reach it.

### B. Your own address (direct HTTPS on an open port)

1. In Panel settings > Address and TLS (or `settings.json`): `bind` `0.0.0.0` (or `::` for IPv6 too; one address
   works as well), `port` (default the query port + 100, so 15737), and the host names people type.
2. Open that TCP port in the provider's firewall (its cloud firewall or security group) and in the server's own
   (`ufw allow 15737/tcp`). Port 80 too for HTTP-01, or listen on (or
   forward) 443 for TLS-ALPN-01.
3. A certificate browsers trust needs a name pointing at the server. Without a domain of your own:
   - a free dynamic DNS name pointing at the server, with Let's Encrypt **HTTP-01** (port 80
     open) or **TLS-ALPN-01** (port 443 reaches the panel);
   - or hosted access (route C) and its `<name>.kiln.nexus` certificate by DNS-01, needing no inbound
     port at all; traffic then goes through the relay, not directly to your VPS. A `<name>.kiln.nexus` name pointing
     straight at your VPS is not offered.
   - With a domain of your own: point a name at the server and use HTTP-01, TLS-ALPN-01, or your own PEM files
     (`tls.mode` `file`, reloaded when they change).
   - Self-signed (the default) works with the launcher's pin, but browsers warn on every visit.
4. Create the owner: with SSH, the simplest is the launcher (route A), or `ssh -L 15737:127.0.0.1:15737 <vps>` and the
   setup link from `kiln.log` on your PC's browser. A public bind only takes effect once the owner exists (or with
   `remoteSetup`, as for a rented server).

The log for this route: `bind 0.0.0.0 waits until the owner account exists; listening on 127.0.0.1 until then`, then
`PUBLIC: Kilnwarden listens on 0.0.0.0:15737 ...`; `cannot listen on 0.0.0.0:15737: AddressAlreadyInUse
(settings.json: port)`; `tls.mode off on a public address needs reverseProxy.enabled`; ACME: `ordering a
certificate for ... failed (...)`, `ACME tls-alpn-01: the CA connects to port 443 of ...; this panel listens on
15737, so 443 must be forwarded to it`.

Who can reach what: whoever can reach the port sees the sign-in page. Limit it with `ipAllowlist` (addresses or CIDR
ranges), the provider's firewall, or by using only route A.

### C. Hosted access

Exactly as for a rented server (section 1), and you may skip `remoteSetup`: create the owner through the launcher or
an SSH tunnel first.

## 3. Docker and Pterodactyl

The panel is inside the game server's process, so it runs in the same container (Wine image or not). It needs no
environment variables: its settings are files in `kiln/data/kilnwarden/`.

- **Hosted access** works from a container unchanged (section 1): it needs outbound TCP 443 and DNS
  from the container, nothing published. On Pterodactyl that is the default.
- **A published port** (Pterodactyl: an extra allocation): set `settings.json` `port` to the container port and
  **`bind` to `0.0.0.0`**. Docker forwards a published port to the container's own address, never to its loopback,
  so the default `127.0.0.1` never answers there. A public bind waits for the owner, so for the first run set
  `remoteSetup` (and get the setup link from the log or `kilnwarden setup`), or create the owner through hosted access.
- **The data folder** must be on the persistent volume (Pterodactyl's `/home/container` is). The panel writes its
  secrets (accounts, sessions, keys) readable by the container's user only (mode 600); back the folder up with the
  server. Don't mount it read-only.
- **TLS under Wine**: the mod loads its own TLS library, `kwtls-<version>.dll` (in the mod folder). If Wine can't load
  it, the panel falls back to .NET's SslStream (Wine's schannel/GnuTLS) and says so: `TLS: kwtls not available (...);
  falling back to SslStream (RSA, TLS 1.2)`. Both work; the `panel at ...` line names the engine in use.
- **Restarts**: the panel's Restart stops the server with exit code 0; Pterodactyl does not start it again by itself
  (the panel says "restart: unknown" and offers a stop). Start it from Pterodactyl.

Checked in our end-to-end tests (the dev host in the .NET runtime image as a non-root user, the server folder a
volume): the default bind behind a published port does not answer; `bind` 0.0.0.0 with `remoteSetup` serves the
setup page there before the owner exists; the whole relay route works from the container; the secrets on the volume
are mode 600, owned by the container's user.

## 4. A home server behind CGNAT, or with IPv6 only

Your ISP gives you no public IPv4 address you can forward (CGNAT, DS-Lite), or only IPv6. Use **hosted access**
(section 1; on your own machine the launcher works too, so `remoteSetup` is optional). The server dials out over IPv4
or IPv6, whichever it has: frostdev.io answers on both. Browsers reach `<name>.kiln.nexus` over IPv4 or IPv6
(it has both A and AAAA records), so IPv4-only visitors reach a server that has only IPv6.

Direct IPv6 (`bind` `::` and a firewall rule) works too, but then IPv4-only visitors can't reach it.

## Tests behind this page

| Route | Test |
|---|---|
| Rented server: outbound TCP 443 only, no inbound port, IPv4; first owner with file access alone | our end-to-end tests against the relay (network namespace, nftables) |
| IPv6 only | the same, IPv6 |
| Docker | the same, in a container |
| The console folder over FTP (`kilnwarden setup`, `kilnwarden status`) | `tests/Offline/Mod/ModLoadTests.cs` (Kiln's test harness) |
| `.txt` console files (0.1.5): the same answer as a `.cmd` file, uploads in progress, other lines, encodings, limits, empty files (the 30 second wait, restarts on a change, a file taken away, comments only, text arriving in the wait) | `tests/Offline/Hosting/ConsoleFolderTests.cs`; `tests/Offline/Mod/ModLoadTests.cs` (the real mod in Kiln's test harness) |
| `/kilnwarden setup` in the game (0.1.5): admins only, the answer to that player alone, one use, 15 minutes, the limits, no link in any log | `tests/Offline/Setup/GameSetupTests.cs`; `tests/Offline/Mod/ModLoadTests.cs` (Kiln's permission check and chat) |
| The game window (0.2.0, section 0): admins only before the owner, then linked account managers only; the owner made once under racing admins; delegation; the limits and lockouts; no secret or link in any log | `tests/Offline/Setup/GameWindowTests.cs`; the fuzz target `game-window-submit` (`tests/Offline/Fuzz/GameWindowFuzzTests.cs`); Kiln's own server-window tests (Kiln.Blocks.Tests ServerUi*, the server-ui-test lab) |
| remoteSetup, setup links, relay errors | `tests/Offline/Hosting/RemoteSetupTests.cs` |
| Claim links (Settings, `kilnwarden claim`) | `tests/Offline/Relay/ClaimLinkTests.cs`; the web tour (`web/e2e/tour.spec.ts`) |
| The claim through Discord, then the panel through the relay | our end-to-end tests (the real mod, the claim pages, a fake Discord) |
