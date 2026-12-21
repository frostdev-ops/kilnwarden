# Changelog

## 0.3.6 (2026-12-20)

Needs Kiln 0.2.0-dev.32.30 or newer, as 0.3.5.

- **Chest level range slider and active map filter pills with one-click Reset.** **Markers** > **Chest level** is now a
  dual-thumb range slider across levels 5–50 with a live range readout and an inline **Reset** button when narrowed.
  Whenever **Chest level** is narrowed from 5–50 (or **Hide found** is hiding markers), a compact pill at the top left
  of the map says what's filtered and how many markers are hidden — even while the side panel is closed or on the
  **Live** or **Find & filter** tab — with **Reset** (and **Show** for hidden found markers) in one click, and **Find &
  filter** notes when chest-loot results are narrowed by chest level. Thanks to peter for the report.
- **Marker counts match what the map draws.** Filtered categories on **Markers** now show how many markers pass the
  active filters out of the total (such as `185/449` on **Gold Chests** at chest level 5–15), the bottom markers-on
  summary reflects **Chest level** and **Hide found** too, and starter Springlands chests below level 5 stay visible
  when the lower bound is at 5. Nothing new is needed from Kiln on the server.
- **The Map page is much faster.** Zooming, panning and sliding **Chest level** no longer stutter with many markers or a
  **Find & filter** search on: markers are drawn from a cache instead of with a blur each frame, a filter change only
  touches the markers it shows or hides, and moving the pointer over the map no longer redraws the side panel.
- **Updating from 0.3.5:** replace the `.kiln` file in `kiln/mods/` (or add the new `.kiln` through the Kiln launcher).

## 0.3.5 (2026-12-19)

Needs Kiln 0.2.0-dev.32.30 or newer, as 0.3.4.

- **Find & filter works on servers without the game's map files.** The Map page's Find & filter tab gets its creature
  spawns, plants, ore and chest loot from Kiln's asset API (`assets.kiln.nexus`) when the server has no copy of its
  own, so it works on a rented server too. The data comes from the Enshrouded Interactive Map by Nicolas Ferreira
  (MIT). Thanks to peter.
- **The map draws hosted map art when the server has none.** The Map page loads the map (relief, tiles, markers, place
  names and marker icons) for your server's game build from the same API, and the "This server has no map art yet"
  notice stays away while it shows. Map art of your own always comes first, and the game's fonts are never downloaded.
  If the API has no art for your build yet, the map shows its newest one and says so; if the API can't be reached,
  the notice comes back and the map offers **Retry**.
- **Markers never vanish.** A map marker whose picture doesn't load shows as a dot in its colour.
- Both use the existing switch, Panel settings > Map art > **Load item and creature pictures from frostdev's CDN**:
  with it off, nothing is fetched and the map stays a plain background. The setting's text now says the map uses it
  too. Nothing new is needed from Kiln on the server.
- **Updating from 0.3.4:** replace the `.kiln` file in `kiln/mods/` (or add the new `.kiln` through the Kiln launcher).

## 0.3.4 (2026-12-18)

Needs Kiln 0.2.0-dev.32.30 or newer, as 0.3.3.

- **The map's graves can be hidden or cleared.** The Map page's Live tab has a Graves section with a **Show graves on
  the map** switch, kept for this server in this browser, and a **Clear graves** button that asks first. Clearing
  removes the graves from this browser's map only: players' tombstones in the game, markers, waypoints and the rest of
  the map's history stay. Cleared graves don't come back
  from the server's list of recent deaths when the page loads again, and they leave the Players page's teleport list
  too; deaths after the clear still show. The admin pages come from Kiln 0.2.0-dev.33.17 for this, and it needs nothing
  new from Kiln. Thanks to peter for asking for it.
- **A module page with two or more queries or topics loads again.** Kilnwarden sorted the names of a module's queries
  and topics in a way that failed as soon as there were two, so the page said "This page did not load" and kiln.log
  had "Failed to compare two elements in the array". They are now sorted by name. Thanks to YotaPower04 for the report.
- **A custom page's first query is answered.** A page that called `kiln.query(...)` as soon as its script ran got no
  answer the first time it was opened, and no theme: the panel only starts answering once the page has loaded and it
  knows the module, and messages sent before that were dropped. The page's messages now wait in the frame until the
  panel answers, then go out in order (at most 16; a call or query past that fails at once instead of never being
  answered). Pages can also wait for `kiln.ready`, which only the panel's own answer resolves. The panel's checks on
  every message stay the same, and the page's side now also takes answers only from the panel. Thanks to YotaPower04
  for the report and for tracing the cause.
- **Close all notices at once.** When three or more notices are open, a **Close all** button closes them together, as
  in the Kiln launcher.
- **Updating from 0.3.3:** replace the `.kiln` file in `kiln/mods/` (or add the new `.kiln` through the Kiln launcher).

## 0.3.3 (2026-12-13)

Needs Kiln 0.2.0-dev.32.30 or newer, as 0.3.2.

- **The live console works behind Traefik.** Traefik tells Kilnwarden a WebSocket came in over `wss` (or `ws`) instead
  of `https`, and Kilnwarden answered "invalid proxy scheme", so the console and live pages never connected. `wss` now
  counts as `https` and `ws` as `http` on WebSocket connections, so a plain `ws` connection from the proxy is still
  refused, just as plain `http` is. All the other proxy checks stay the same. If you added a Traefik middleware that
  forces `X-Forwarded-Proto: https`, you can keep it or remove it. Thanks to a server host for the report.
- **The admin pages come from Kiln 0.2.0-dev.33.1.** Where Kiln sets no limit, a page now shows the count alone: the
  Teams page says "3 teams", not "3 of 2147483647 teams", and the same goes for Bases' locked objects and Raids' enemy
  groups. A raid group no longer says "Up to 2147483647 lines", a raid's schedule hint reads "0 or more minutes", and
  the Spawn and Spawners pages say "1 or more" instead of "1 to 2147483647". Real limits still read "5 of 128". This
  needs nothing new from Kiln: it works on the same Kiln as 0.3.2.
- **Updating from 0.3.2:** replace the `.kiln` file in `kiln/mods/` (or add the new `.kiln` through the Kiln launcher).

## 0.3.2 (2026-12-11)

Needs Kiln 0.2.0-dev.32.30 or newer, as 0.3.1. The new **Locked for players** view shows up once your server runs Kiln
0.2.0-dev.32.37 or newer (not out yet); on an older Kiln the Configs page stays as it was.

- **Configs > Locked for players.** Lock every mod setting for the players on your server, then switch off the mods,
  files or single settings players may keep choosing (Kiln's server-locked settings, requested by Pawz). Admins see the
  page; only owners change it.
- **Lost the owner's password? Get a new one from the server console.** Run `kilnwarden owner reset <name>` in the server
  console, or upload it in a text file to `kiln/control/console/` over FTP (for example `reset.txt`, answer in
  `reset.result.txt`). The answer has a one-time link (and the code) for the panel's new **/reset** page, where you set a
  new password. The link works once, for 15 minutes; every session of that account ends when it is used; two-factor
  stays on. Only the server console can make one (not the game's chat, not the panel's Commands page), because running
  the server is the proof that replaces the lost password. kiln.log and the audit log say a code was made and used,
  never the code. Before this, an owner who was the only owner and lost the password had no way back: every password
  change asks for the old one. Thanks to peter for the report.
- **Console files saved late by a host's web editor.** On hosts like G-Portal, creating `claim.txt` (or any console
  `.txt` file) in the web file manager makes an empty file first and saves the text a moment later. Kilnwarden could pick
  the file up in that gap and answer with only the header line. A file that is empty or holds only blank lines is now left
  alone until it has stayed unchanged for 30 seconds, so the save lands first, and text that arrives in that time runs as
  usual. A file that is still empty after that gets a plain answer, and so does one that holds only `//` comments (after
  the usual 2 seconds): "The file was empty, so nothing ran. Write the command in a text editor on your PC, then upload
  the finished file." This applies to every console `.txt` file, not just `claim.txt`. Files with text still run after
  2 seconds. Thanks to AcidReflux for the report.

- **Updating from 0.3.1:** replace the `.kiln` file in `kiln/mods/` (or add the new `.kiln` through the Kiln launcher).

## 0.3.1 (2026-12-09)

Needs Kiln 0.2.0-dev.32.30 or newer.

- **Direct `.kiln` installs, updates and removals.** **Add mods** and **Remove** now install, update and remove `.kiln`
  packages directly through Kiln instead of unpacking them into mod folders. Updating a mod replaces any older folder or
  `.kiln` copy at the next start and keeps it for one rollback.
- **Spawn page: Level, Health and Damage.** The Admin > Spawn page now has Level, Health and Damage fields just like
  Raids. Leave them blank to use the game's own values. Thanks to AlphaNovaLight for asking for this.
- **Spawn strength permission.** Setting Level, Health or Damage on the Spawn page now also requires the Creatures
  permission ("Creature spawn") alongside Spawn. Plain spawns still only need Spawn.
- **In-game map account lookup.** Shift+right-click on the in-game map now gets the player's Steam account straight
  from Kiln instead of looking it up separately.
- **Updating from 0.3.0:** update Kiln to 0.2.0-dev.32.30 or newer, then replace the `.kiln` file in `kiln/mods/` (or
  add the new `.kiln` through the Kiln launcher).

## 0.3.0 (2026-12-06)

Needs Kiln 0.2.0-dev.32.24 or newer.

- **Now ships as a single .kiln file:** double-click it, drag it onto the Kiln launcher, or copy it into kiln/mods/.
  Your settings are kept. If you copied an older version in by hand, delete its old folder first.
- **Updating from 0.2.9:** update Kiln to 0.2.0-dev.32.24 first. The 0.2.9 panel can't open this release's zip: add
  the .kiln as above, or take the .kiln out of the zip and drop it on the 0.2.9 panel's Mods page, which installs it as
  the `kiln/mods/kilnwarden/` folder at the next start.
- Accounts, settings, certificates and history stay where they were, in `kiln/data/kilnwarden/`. The panel keeps its
  own copy of its TLS library there too (`kiln/data/kilnwarden/native/`), since a file inside a .kiln can't be loaded
  directly.
- **Add mods** takes a mod's .kiln file, or the zip that holds one, and installs it as a mod folder in `kiln/mods/`
  (Kiln loads it the same way). A mod that is already a .kiln file on the server can't be updated from the panel yet:
  replace its .kiln file while the server is stopped, or use the Kiln launcher.
- The **Mods** page lists .kiln files too. Switching one off moves it to `kiln/disabled/kiln/` (where the Kiln launcher
  keeps switched-off mods), and switching it on moves it back. **Remove** works on mod folders only: delete a .kiln
  file while the server is stopped.

## 0.2.9 (2026-12-05)

Kilnwarden 0.2.9 needs Kiln 0.2.0-dev.32.17 or later on the server, as 0.2.8 did.

- **Kiln Shaper, in the panel.** A new page for Shaper permissions, group limits, tuning and server-wide settings.
  Needs Kiln Shaper 1.2.0 or newer; without Shaper, the page says it isn't installed.
- **Update Kiln from the Overview (GitHub download only).** Owners can check for a newer Kiln on the server's channel.
  After one confirmation, the panel downloads it, checks Kiln's published checksums, stages it and restarts the server.
  Kiln installs it at that start and goes back to the old version if the new one fails to start. Where the panel can't
  restart the server, it says to restart from the host panel. Under Nexus rules, the Nexus Mods download shows the
  version and a link to Kiln on Nexus instead of the update button.
- **Security fix: only owners stage Kiln updates.** A trusted account with mod-install rights could previously stage
  a Kiln update through another route. Every route now requires an owner account.
- **Clearer admin pages, from Kiln 0.2.0-dev.32.21.** Nested settings show their full path, such as
  **Tuning · Admin · Dig Radius**, so Shaper's four tiers read apart. Spawn's **Seen near players** list no longer
  blinks while a player moves, and a creature chosen through **Browse** no longer shows **Pick a creature**.

## 0.2.8 (2026-12-04)

Kilnwarden 0.2.8 needs Kiln 0.2.0-dev.32.17 or later on the server, as 0.2.7 did. A small fix for Flame Altars on slow
servers, ready for Kiln 0.2.0-dev.32.18.

- **The panel waits as long as the game does.** Kiln 0.2.0-dev.32.18 gives placing a Flame Altar, and finding the
  ground at a spot, more time on a slow server. The panel now waits that long too, so it no longer gives up first and
  asks you to check Bases while the altar is still being placed. With Kiln 0.2.0-dev.32.17 nothing changes.
- **An Undo the game turns down.** With Kiln 0.2.0-dev.32.18, when the game turns down an Undo before anything is
  removed, the panel says so and leaves no notice to check Bases. The altar stays, and you can try Undo again.
- **Note:** Long-running requests from moderators with raw command access can now take up all of the panel's request slots until they finish; give raw command access only to people you trust.

## 0.2.7 (2026-12-04)

Kilnwarden 0.2.7 needs Kiln 0.2.0-dev.32.17 or later on the server. It brings the admin pages of Kiln 0.2.0-dev.32.17
and uses what that Kiln adds: the game's own checks for placing a Flame Altar, the ground's height, a creature's health
and damage, and entries on the game's map. 0.2.6 was not published; everything it had is in 0.2.7. Thanks to
AlphaNovaLight, who asked for the creature pictures, the tiers and the altars.

- **Choose creatures by their picture.** Every creature box in the admin pages (Spawners, Raids, Spawn) has a
  **Browse** button. It opens every creature the server knows as a grid of pictures, with a search and chips for
  Enemies, Bosses, Wildlife, Animals, Villagers and Other. Pick one to see it bigger with its level; **Details** shows
  the game's own numbers for it. **Use** puts it in the form. On a phone the grid and the chosen creature take turns.
- **Its health and damage, as numbers.** The browser shows what the creature has at the level you pick, for one
  player (a Wolf at level 12: "281 health · 120 damage a hit"), and what each tier makes of that. Damage is one hit before armour. A creature
  has a top level; past it the game keeps it there, and the browser says so.
- **Tiers: Tough, Elite and Champion.** In a spawner, **Summon now** and a raid group, pick how strong the creature is:
  **Tough** (health ×3, damage ×1.5), **Elite** (×10, ×2.5), **Champion** (×40, ×5) or **As the game has it**, and a
  level if you like. The tier fills the form's Level, Health and Damage, which the page saves as before. The Spawn page
  takes the creature only.
- **Your own tiers, with no top end.** Owners and admins add, rename and remove tiers (up to 12) under **Advanced >
  Edit tiers…**, or go back to the defaults. The server keeps them, so everyone sees the same ones. Health and damage
  take any number above 0 and the level any whole number from 1, as Kiln 0.2.0-dev.32.17 does; the admin pages' own
  forms have no top end any more either.
- **Place a Flame Altar from the map.** Right-click a spot on the Map page, **Place a Flame Altar here…**, and choose
  whose it is: a player, a team, the owners of another base, or nobody yet. You don't need to be near it. Before you
  place it, the game's own checks run on the spot: the ground, no-build areas (such as around villagers), water, the
  edge of the world and the altars this world's Flame level allows (you may go past that on purpose, never past the
  game's 16 bases). The dialog also says what is not checked, as the game would for a player: how steep the ground is,
  the Shroud, and a player's own limits. The height and which way it faces are under Advanced. **Undo** takes it back
  for 15 minutes. If the owner could not be recorded, or the game reports an error after a placement or Undo was sent,
  a notice stays through restarts: the change may already have happened. Check Bases before placing again.
- **Next to another base.** In the game, altars whose build areas (20 m each way) touch are one base. When the new
  altar would reach a base, the dialog names it, and you place it only by ticking **Join** that base; it then keeps
  that base's owners. A spot that would join two or more bases is refused.
- **On the game's own map too.** An admin playing on the server can Shift+right-click the game's map and choose
  **Place a Flame Altar here**: for themselves, with no owner yet, or for a player who is online. It needs Kiln
  0.2.0-dev.32.17 or later in the admin's game, and shows only to a player whose Steam account is linked to their
  Kilnwarden account (**My account** on the panel), whose account may place altars and has signed in on the panel.
  It runs the same checks, and goes in the audit log as the panel's do. If its reply window runs out, check Bases before
  trying again: a placement already sent may still finish. Joining another base or going past the altar limit stays on
  the panel's map. This entry has not been tried in a real game yet.
- **Who may place one.** A new permission, **Place a Flame Altar for a player or team**, for owners and admins (you can
  give it to other roles). On the panel you confirm it's you first. The World editing and Bases modules must be on, and
  every placement and undo is in the audit log.

## 0.2.5 (2026-12-03)

Kilnwarden 0.2.5 needs Kiln 0.2.0-dev.31.35 or later on the server, as 0.2.4 did. It brings the admin pages of Kiln
0.2.0-dev.32.16: a map that is easier to read.

- **Bigger names and icons on the map.** In the Map page's **Markers** tab, **Label text size** and **Icon size** each
  have Small, Medium, Large and Extra large, shown as samples, and **Label font** has Original, Sans and System.
  Medium keeps the original sizes. Original gives place names the launcher's decorative lettering; Sans uses the
  panel's lettering. The choices work on place names, player names, waypoints, zones and Flame Altars, also without
  the map art, and the map in **Pick a spot on the map**.
- **Kept in your browser.** Your choice stays after a reload and the next time you sign in on that browser. Another
  browser or computer starts with the map as it was. Nothing new is needed on the server.
- **World settings that fit your server.** The World page lists only the settings your server's game version has. A
  setting the game no longer has, such as fishing difficulty after a recent game update, no longer shows as a row
  that cannot be set.
- **Zone menus with the keyboard.** In a zone's menu on the Zones page, the arrow keys, Home and End move between the
  items, and Escape goes back to the button that opened the menu.

## 0.2.4 (2026-12-01)

Kilnwarden 0.2.4 needs Kiln 0.2.0-dev.31.35 or later on the server, as 0.2.3 did. It brings the admin pages of Kiln
0.2.0-dev.32.3: a zone can be a box with its own size per side, not only a sphere. Thanks to AlphaNovaLight, who asked
for zones shaped like a square or a rectangle.

- **Box zones.** The Zones page and the map's **New zone here…** have two new tiles, **Sphere** and **Box**. A box has a
  length for each side (east-west, north-south and the height, 1 to 4000 m each) and lines up with the map; it is
  never turned. Everything a zone does works the same inside a box: refused actions with owners and admins, Safe and PvP
  zones, healing and keeping enemies off.
- **Draw it on the map.** A box being made has a handle on each side (that side moves, the opposite one stays), on each
  corner (hold Shift to keep it square) and in the middle (moves it). Sides snap to whole metres; hold Alt to leave the
  steps. Each side also has a chip you scroll or drag sideways (Shift: 10 m steps), and the height has a slider with
  presets from a low wall to **Ground to sky**. The size reads as you go: "120 × 20 m, 30 m high".
- **On the Zones page** a box shows the box seen from above, with the same handles, and **Shape it on the map** opens
  a saved box there. The table's **Size** column shows each zone's shape and size. A box zone's menu on the map has
  **Change the size…** instead of "Change the radius…".
- **Box zones need Kiln 0.2.0-dev.32.3 on the server.** With an older Kiln the Box tile is off and says so; spheres
  work as before. The map now draws every box zone as a box (a base's zone too, which was drawn as a circle).
- **An icon.** The mod now has its own icon in the Kiln Launcher and in Kiln's in-game menu (Kiln 0.2.0-dev.32.2 or
  newer).
- **No local patch any more.** 0.2.3's change to the admin pages (a new Safe zone starts with healing off) is part of
  Kiln's own admin pages since 0.2.0-dev.32.2, so Kilnwarden builds them from Kiln as they are.

## 0.2.3 (2026-11-30)

Kilnwarden 0.2.3 needs Kiln 0.2.0-dev.31.35 or later on the server, as 0.2.2 did. It brings the admin pages of Kiln
0.2.0-dev.32.1: zone presets on the map and the Zones page, and every Flame Altar of a base. Thanks to AlphaNovaLight,
who asked for the presets, asked for healing to be a choice, and found that changing one thing on a zone reset the rest.

- **Zone presets.** Right-click the map, **New zone here…**: give it a name, drag the circle to size it, then pick a
  tile. **PvP zone**: players may fight each other there, and nothing else changes. **Safe zone**: no PvP, and two
  switches on the tile: **Enemies leave players alone** (on) and **Heal players inside** (4 % of their health every
  2 s, off until you turn it on). The tile says what the zone will do as the switches stand. The circle takes the
  tile's colour; **Advanced…** is the full form as before. The Zones page has the same tiles, plus **Custom**, and the
  full form can set the heal rate (1 to 25 %) and calm on any zone.
- **Healing and keeping enemies off need Kiln 0.2.0-dev.32.1 on the server.** With an older Kiln the tiles still make
  PvP and safe (no PvP) zones, without the two switches, and the panel sends the server nothing it would not keep.
- **The PvP tile tells you when PvP is off** and offers **Allow PvP in PvP zones** (it sets PvP to "PvP zones only" for
  the whole server, after the same question as the Teams page, and asks for your password again if you haven't given
  it recently). A role that may not change it is told who can.
- **Zones say what they are.** The Zones table shows "PvP zone", "Safe zone", "Heals 4 %" and "Calm"; the map's popup
  and Live tab say the same, and the map draws PvP zones in ember, safe zones in green and other zones in blue. A calm
  zone that can't keep enemies off on your server says so, with the reason.
- **Changing one thing keeps the rest.** On Kiln 0.2.0-dev.32.1 a zone change that leaves a field out keeps what the
  zone had (before, it reset the zone's denies, owners and admins switch). The panel's own changes always send those
  three, so an older Kiln keeps them too. A zone that follows a base no longer offers "Change the radius…", and a zone
  changed on the Zones page keeps its exact radius.
- **Each Flame Altar of a base.** On the Bases page, "2 altars" opens the row: each altar's name, level, position,
  "Abandoned" where it is, and **Show on the map**, which flashes its pin. On the map, a pin names its base ("Brannoc's
  hall · altar 2 of 2"), the Live tab lists altars under their base, and **Show base** fits the whole base in view.
- **Smaller things.** "Arena" is now "PvP zone" and "Only in arenas" is "PvP zones only". A zone that refuses nothing
  no longer asks "A zone without owners?". A raid saved on a calm zone says so and the notice stays until you close
  it. The world sliders follow the game's own ranges where the server reports them (Kiln 0.2.0-dev.32 or later).

## 0.2.2 (2026-11-30)

Kilnwarden 0.2.2 needs Kiln 0.2.0-dev.31.35 or later on the server, as 0.2.1 did. Setting up hosted access again, or
after a claim link ran out, no longer sends you round in circles. Thanks to JaceTheGrayOne, whose report showed every
step of it: a chat link typed in too late, then a name that had to be released on another page, then a new claim link,
then a wait.

- **A name your server already holds is simply used.** After you set a hosted name (the in-game window, the setup
  wizard, `kilnwarden setup hosted <name>`), the panel tries the relay at once instead of at its next retry. When the
  name is already this server's (its own key: a name you set again, or used before), there is no claim link and no
  Discord step: the window and the wizard say it is already yours and in use. A name that moves to this server after
  its 24 hours is said so too. Only a name the relay does not know for this server gets a claim link, as before.
- **"Use it".** The in-game window and the wizard's name page offer the name this server's relay link was up for once
  (for example after you typed another one, or switched hosted access off) with one button, and no claim.
- **An expired link says so, with a fresh one in one step.** The in-game window says when your claim link has expired
  and, before the owner exists, has a **Make a fresh claim link** button right there (after, the owner's Make a new
  claim link). `/kilnwarden setup` in the chat starts its answer with "Your last link expired" when it brings a fresh
  one, and the setup page tells an expired link from a used one, with where a fresh one comes from (the chat, the
  window, the console). The checklist's next step points to the window for a fresh claim link.
- **The claim pages (frostdev.io, 2026-11-30).** Claiming your own name again with your server's key is never refused
  (a waiting claim is held for another hour). An account that holds another name gives it up in the same step:
  **Release <old> and claim <new>** right on the claim page, instead of "release it first" and a new link; a name
  not yet connected is free at once, one in use keeps reaching its server for its 24 hours. A link the pages refused
  keeps working for the rest of its 15 minutes and is offered again; an expired one says where a fresh one comes from;
  your server's name under another Discord account is said plainly. Nothing changed in what a name held by another
  server's key needs: a move still waits 24 hours, and that server can still undo it.
- `kilnwarden claim` says when the name is already this server's (the link is still given, to manage it on the claim
  pages), and the same name set again writes no setting (it used to restart a relay link that was up).

## 0.2.1 (2026-11-29)

Kilnwarden 0.2.1 needs Kiln 0.2.0-dev.31.35 or later on the server (an older Kiln refuses to load this version; 0.2.0
runs on 0.2.0-dev.31.33 and later). A new look and feel for the whole panel, admin pages that let you pick things by
the names players know instead of typing ids, and the game's pictures and names on them. Apart from those pictures and
names, nothing about what the panel does, who may do it or what it sends to the server changes: this is how it looks
and how you work it.

- **Pickers on the game's admin pages.** The admin pages shared with the Kiln Launcher (Players, Items,
  Spawners, Raids, Teams & PvP, Zones, Content and the rest) are Kiln 0.2.0-dev.31.35's: every place that wanted an item
  number, a creature template, a SteamID or a permission node is a searchable picker with each entry's name, icon,
  rarity, level and kind, a sheet on a phone, and an id box behind a # button for the rare case a list cannot know.
  Items and creatures show the names players see (the game's display names, sent by Kiln.Admin since 0.2.0-dev.31.35),
  never a debug name such as `Material_T2_Ore_Copper` in its place; a name Kiln could only guess from a debug name is
  marked as a guess. Rows, chosen values, ingredients and entry cards show names only: internal ids are
  shown only in the # view. The pickers wear the panel's look. Thanks to AlphaNovaLight for asking for these.
- **The game's pictures and names.** The item pickers and the Items page show each item's icon, the creature pickers
  a picture of each creature (a glyph of its type, beast, humanoid, undead or boss, until portraits are published),
  and the admin pages name things in your language, fetched when a page first asks for that language. A dedicated
  server has no game art, so they come from Kiln's public asset API at `assets.kiln.nexus` (served by Cloudflare for
  frostdev), for the game build your server runs (read from its `enshrouded_server.kfc`). Panel settings > Map art >
  **Load item and creature pictures from frostdev's CDN**, on by default; off, the pages show plain tiles and glyphs
  and the browser asks nothing of the API. What the API sees: Cloudflare sees each admin browser's IP address and
  which files it asks for; the API sets no cookies and keeps no log of who asked; a picture's request carries no
  Referer, while a names file's request carries your panel's origin as every cross-origin fetch does (the README's
  Privacy section).
  - The panel's Content-Security-Policy allows that one origin for images and fetches, and only while the setting is
    on (`settings.json` `gameArt.cdn`, `gameArt.cdnBase`: an https address, or http on this machine for a mirror). A
    change applies to the next page load, on connections the browser keeps open too.
  - A names file that did not come (offline, the API down) is asked for again the next time a page wants it.

- **A new look: the control room.** Stone for the ground and fire for the signal: near-black basalt surfaces with a
  hairline between them, and ember only where something is live, chosen or about to happen (the page you are on, a
  switch that is on, the main action). One modern typeface in sentence case (Instrument Sans, bundled; no blackletter,
  no small caps), tabular figures for everything that counts. Your server's accent colour (Branding) still replaces the
  ember everywhere, now also on a button's hover. The admin pages shared with the Kiln Launcher (Players, Map, World,
  Items and the rest) and the public page wear the same look; the launcher itself is unchanged.
- **Pick, don't type.** Wherever a value comes from a known set or has a shape, the text box is gone:
  - switches of a few for kinds and modes (a schedule's kind and timing, the certificate mode, the TLS engine, the ACME
    challenge, a role's command level, how you prove it is you, the audit log's and the activity's filters);
  - searchable lists with names and icons for players, items (found by name as you type), saved commands, accounts,
    metrics, mod folders, a role's commands and time zones;
  - chips for weekdays, an account's roles, webhook events and short choices; a clock for times of day and a calendar
    for one moment;
  - steppers with units, the usual values one press away, and sliders for short ranges, for every amount, port, limit,
    countdown and interval;
  - swatches for the accent colour (ten that read well, or your own); lists of addresses, names and origins as chips,
    each checked as you add it; drop zones for files;
  - the six-digit code in six cells; passwords you can show while typing, with a length meter when you choose a new one;
  - a place for a command from a player's position or a click on the world's plane.
  Free text stays for what is free text (names, messages, passwords, pasted keys and addresses), and a typed value is
  still possible where a list cannot know every case (a selector, a custom time zone, a hex colour, a raw command line).
- **Hold to confirm.** Restarting or stopping the server, deleting an account and deleting a role are confirmed by
  holding the button for a moment, or by pressing it twice, instead of typing a word. Removing a schedule, a saved
  command or a webhook, unloading a mod and rolling one back ask in the panel's own dialog, not the browser's box.
- **Jump to (Ctrl or Cmd K, or `/`).** One box that goes to any page, starts the common jobs (restart, a new account,
  a mod, a schedule) and finds a command or a saved command by name.
- **The frame.** The pages are in five short sections (Players, World, Data, Run the server, Panel) instead of one
  list of thirty. The header shows the server's lamp at all times: live with the players online (a press opens
  Players), connecting, or offline with Try again. On a phone the menu is a drawer, dialogs come up as sheets and
  every target is at least 44 px.
- **The overview.** The common jobs are one press each at the top: who is on, restart, add a mod, a new account, run a
  command. Quick links are tiles.
- **Schedules** read as rows you can scan: what, when, next and last run, an on/off switch on each. **An alert rule**
  on the Metrics page reads as a sentence of pickers.
- **Mods.** The folders of `kiln/mods` and what Kiln has loaded are one "Installed" list, a row a mod: its switch, its
  state now, Reload, Unload, Load now and Remove.
- **Users and roles.** A role's permissions can be searched, with a count and All / None per module. **My account**
  sets up two-factor in numbered steps beside the QR code, and the recovery codes have Copy all and Download.
- **Panel settings.** A form's Save row appears with the first change and stays in view, with the last save's answer
  beside it (a refusal could land off the screen).
- **States.** Every list has an empty state that says what it is for and offers the action; reads show the shape of
  what will come while they load; errors say what failed with Try again; a role that may look but not change is told
  so once, and gets no dead buttons; a page a role may not read says "Your role may not see…" and who can change
  that, instead of "did not load: Try again".
- **Motion.** Pages, dialogs, menus and toasts arrive in 120 to 240 ms, live figures tick over, lamps pulse once when
  the state changes. Nothing moves under "reduce motion".
- **Keyboard and screen readers.** One focus ring everywhere, a skip link, arrow keys in every picker, menu and tab
  row, dialogs that keep the focus inside and give it back, and state that is never colour alone.
- **Lighter to load.** The launcher's three display and text faces no longer ship in the panel: its fonts went from
  eight files (194 KB) to three (99 KB).
- Fixed on the way: a chart of whole things (players, faults) repeated its axis numbers ("2, 2, 1, 1, 0"); the
  Commands page's line preview was a fading 132 px box; a primary button's hover ignored the server's accent colour;
  on a phone, a toast at the foot of the screen took the taps meant for the menu's last pages; pressing Enter in an
  unchanged settings form saved it; "Save roles" lit up for the same roles in another order; a file dropped on the
  install form's zip box was also queued as a mod to add; "1 change wait for the next start" is "waits".

## 0.2.0 (2026-11-29)

Kilnwarden 0.2.0 needs Kiln 0.2.0-dev.31.33 or later on the server (an older Kiln refuses to load this version; 0.1.8
runs on 0.2.0-dev.31.31 and later). The admin deck-out is Kilnwarden's: the Kiln Launcher's own admin pages do
not have it.

- **Set up the panel from inside the game.** On a game with Kiln 0.2.0-dev.31.33 or later, a server admin opens
  **Kiln menu > Server > Kilnwarden**: a checklist of the panel's address, hosted access with a panel name and a claim
  link you open in the browser (Kiln asks first and shows the site), and the owner account with a name and a password
  typed twice into masked fields. The first admin to finish becomes the owner, and the window can link that account to
  your Steam account. Thanks to AlphaNovaLight and Felup for asking for it.
- **Add accounts from the game.** Later, the owner, or an account allowed to manage accounts and linked to your Steam
  account, sees the accounts in the same window and adds one (a role you may give, your own password as proof). The new
  account changes its password at its first sign-in. An owner also changes the hosted name or makes a new claim link
  there. Admins without a panel account see nothing in the window after the owner exists.
- **Safe by design.** The window's password fields are sealed to your server on the wire (HPKE), checked again by the
  panel at every press, limited (one action every 10 seconds per player) and locked out after wrong passwords like a
  sign-in. No password and no link is ever written to a log. `"gameSetup": false` in `settings.json` turns the window off.
- `/kilnwarden setup` in the chat, on such a game, now starts by pointing to the window; on an older or unmodded game it
  answers exactly as before.
- **A new look: Hearth, on the whole panel.** The Kiln Launcher's look everywhere: the dark wall lit by the kiln with
  the pilot light in the corner, the server's name in lit blackletter, the nav in small caps with a gold diamond where
  you are, and each page as a sheet laid over the wall. The sign-in and setup pages have it too, and on a phone the
  menu is a drawer with 44 px touch targets and tables turn into cards.
- **Server stats on the overview.** A "Server stats" card: how long the server has been up, the Kiln and mod API
  versions, the game's build, players and slots, frame and tick time (median, 95th percentile and maximum, live every
  two seconds), CPU, memory, GC pauses, entities, the world file and when it was last saved. Moderators and up see it
  (permission `stats.server_stats`); hide it or move it with Customize like any card.
- **The combat tally.** The Combat page has a Tally tab: per player, the damage dealt to creatures and to players, damage
  taken, kills, player kills, deaths and kills per death, sortable by every column and live. Moderators and up read it
  (`combat.combat_tally`); Reset, which starts counting again, needs `combat.combat_tally_reset` (admins) and is
  audited. Thanks to AlphaNovaLight and Felup for asking for these.
- **More on the Players page.** The selected player's Session shows their server user group and its rights, their Kiln
  permission groups, their team and the admin powers they have on, and from the panel's activity log how long they have
  been on, their last seen, time played over the last 30 days and joins. The table has a "Team" column where players are in
  teams, and "Everyone seen" lists the players the activity log knows (joins and time played) as well as those seen live. Needs the
  permission `activity.view` for the log's part.
- **Spawners and raids.** New Spawners and Raids pages: save named places (from the Map's spot menu or by coordinates),
  keep a number of creatures at a place (a persistent spawner: level, health and damage, a respawn delay, an activation
  radius; it wakes when a player is near and nothing it spawns is saved), make enemy groups, and send a group at a zone or
  a place now or on a schedule, with a warning broadcast first. Summon now takes a level, health and damage too.
  Moderators read them, admins change them. Thanks to AlphaNovaLight and Felup for asking for these.
- **Teams, PvP and protected bases.** New Teams & PvP and Bases pages: teams with leaders (and the `/team` chat commands),
  PvP off, everywhere or only in arena zones with safe zones always winning, protected bases (strangers may not build,
  open doors, use stations, altars, chests or beds), locked single objects with slot locks, and chest labels. Turning PvP
  on and changing protection are sensitive: they ask for your password again. The Zones page gains zone kinds and the
  safe and arena zones, and the Map shows a team's colour on its players' dots and each base's team and protection on its
  altars.
- **Admin powers, item edits and progression.** A player's Session has Powers (God, Stamina, Mana, no fall damage and a
  heal aura, which end when the player leaves; Heal now). The Items page has Edits (item stat edits the server keeps
  and applies at every start) and Progression (the level cap, skill points per level, and what skill unlocks cost:
  normal, half or free). Setting an item edit or a progression rule is sensitive.
- **Read-only for moderators.** A moderator sees the Spawners, Raids, Teams & PvP and Bases pages, a player's Powers and
  the Items page's Edits and Progression with everything they list, without the buttons and switches that would change
  it (the page says so). Switching off a module (Spawners and raids, Combat) also stops its live updates.

## 0.1.8 (2026-11-29)

Kilnwarden 0.1.8 needs Kiln 0.2.0-dev.31.31 or later on the server, as 0.1.7 does; the Flame Altars on the map need
Kiln 0.2.0-dev.31.32 or later (with an older Kiln the map says so in one line, and everything else works).

- The Map page shows your server's Flame Altars and their build zones, with a switch, a legend and tooltips (level,
  zone size, position, the altars of one base); abandoned altars are grey. The Live tab lists them with a Show
  button, and the map's search finds them by name. Moderators and up see them: where players' bases stand matters on
  PvP servers, so a viewer's map has no altar section at all (on an older Kiln everyone gets the one line). Thanks
  to AlphaNovaLight.
- Make a zone by clicking the map: "New zone here…" on a spot, a marker or an altar opens the zone form with that
  centre, draws the zone on the map and gives it a handle you drag to size it (or type the radius). It is saved as
  on the Zones page, and only roles that may add zones see it. Thanks to AlphaNovaLight.
- Teleport to a clicked spot or to an altar: "Teleport me here" comes first when your account has its Steam sign-in
  linked, then every other player in the world. Only roles that may teleport see these.
- The "no map art yet" notice says that Kiln's launcher makes the map art automatically, and where to copy it from:
  `%LOCALAPPDATA%\Kiln\admin-assets` (Windows) or `~/.local/share/kiln/admin-assets` (Linux), or that folder inside
  your Kiln data folder if you moved it in Settings, into `kiln/data/kilnwarden/map-assets` on the server. Thanks to
  AlphaNovaLight.
- New permission `world.altars_list` (Flame Altars on the map), moderators and up by default, as `build.build_bases`
  (the same build zones) has always been. Give it to another role in that role's permissions if your server has
  nothing to hide.
- The admin pages are Kiln's from 0.2.0-dev.31.32 (the Map page's no-art words are the panel's own). They also bring
  Kiln's admin page fixes since 0.2.0-dev.31.13: on the Configs page a mod setting takes a value past its slider's
  soft end (kiln#155), and the Map page keeps the map's height whatever its side panel holds, with the search
  results inside the map.

## 0.1.7 (2026-11-28)

Kilnwarden 0.1.7 needs Kiln 0.2.0-dev.31.31 or later on the server, as 0.1.6 does.

- Fixed: in dialogs such as Stop the server, the focus jumped back to the first field every second while the panel
  refreshed, so the other fields couldn't be typed in. Thanks to AlphaNovaLight.
- The Stop and Restart dialogs say when your host starts the server again after it stops (a rented host's own
  watchdog), so Stop doesn't keep it off there: use your host's own panel for that. Thanks to AlphaNovaLight.

## 0.1.6 (2026-11-28)

Kilnwarden 0.1.6 needs Kiln 0.2.0-dev.31.31 or later on the server, as 0.1.5 does.

- Fixed: links in setup.result.json were written escaped (`\u0026` for `&`), so a copied claim link failed ("the
  link is not a claim link"); the answer is now also in setup.result.txt, each link on a line of its own, nothing
  escaped. Thanks to AlphaNovaLight.
- The same for every file Kilnwarden writes for people to read: its data files (`relay.json`, `settings.json` and the
  rest) and extension settings hold links as they are. Only what JSON itself needs is escaped.
- Kilnwarden never reads its own `<name>.result.txt` answers as commands, and `kiln.log` still never holds a setup or
  claim link.

## 0.1.5 (2026-11-28)

Server operations, asked for by Genshi on Nexus Mods: backup schedules keep only their newest backups, restart schedules
can update the game first, and a new **Supervision** page shows what brings your server back after a restart or a crash.
The first setup on rented servers that have no console and refuse `.cmd` uploads, asked for by JaceTheGrayOne on
Nexus Mods: a `.txt` file over FTP, or an admin in the game. And mods by drag and drop: drop a mod's zip on the Mods
page to install it at the next start, or remove one.

Kilnwarden 0.1.5 needs Kiln 0.2.0-dev.31.31 or later on the server (an older Kiln doesn't load it): the
server-operations parts and removing a mod use what that Kiln adds.

### Setup on a rented server without a console
- **A `.txt` file works where `.cmd` files are refused.** Hosts such as G-Portal, HostHavok, Apex Hosting and
  BisectHosting give no console and refuse uploads of anything that counts as a program, `.cmd` files included. Upload
  a text file `kiln/control/console/setup.txt` holding `kilnwarden setup hosted <name>` (or any Kilnwarden command)
  over FTP and download the answer, `setup.result.json`, a few seconds later. Any name ending in `.txt` works and the
  answer is the one a `.cmd` file gets. A file still uploading is never read (it must stay unchanged for 2 seconds),
  and only Kilnwarden's commands run from it: for any other line the answer says so and nothing runs.
- **`/kilnwarden setup` in the game.** A player with the server's admin rights (a user group with the kick/ban right,
  or Kiln's permissions.json) can ask in the chat until the owner exists. The answer goes to that player alone: the
  hosted checklist, then the link to create your account, which works once, for 15 minutes. Once the owner exists it
  makes no link and says to ask the owner (**Users and roles**). Asking again waits 30 seconds per player (10 asks
  every 10 minutes in all), and every ask is in the audit log. The name's claim link still comes from the console or a
  `.txt` file: it is far too long to type from the chat.
- No setup link that works over the internet appears by itself (the one in `kiln.log` still works on the server's own
  computer only): one written at start-up could be taken first by anyone who can read the server folder (a read-only
  FTP account, the host's support, a backup). The new links are never written to `kiln.log`; the log says who got one
  in the game.
- For permissions.json: `kilnwarden setup` is now an admin-level command (node `kilnwarden.command.kilnwarden.setup`;
  deny it to keep it off in the game). `kilnwarden setup hosted`, `status` and `claim` stay console-only
  (`kilnwarden.command.kilnwarden.setup.hosted`, `.status`, `.claim`), and so does the old name, `webadmin`.

### Schedules
- **Keep the newest K.** A backup schedule can keep only its newest 1 to 100 backups. It deletes only backups it made
  itself: never one you made by hand, one an update made, or another schedule's, even when their names look alike. Before
  it is switched on with a number, **Show what it would delete** lists what goes at its next run and after that, and you
  confirm it for that number (changing the number asks again). Deleting backups needs the permission to delete them
  (admins and owners); the run's history says what was kept and deleted.
- A backup schedule without a name prefix now names its backups `scheduled-<date>` (Kiln needs a name).
- **Update the game first.** A restart schedule can ask for a SteamCMD update before the server starts again. The
  supervisor does the update (the Kiln Launcher, kilnctl's systemd unit or kilnctl supervise); a failed update is logged
  and the server starts with the build it has.
- A restart schedule asks the server at the moment it runs whether something will bring it back (before, it went by
  what the server said when the panel connected). A server the Kiln Launcher started counts as "supported" while that
  launcher is open.

### Supervision (new page)
- **Who brings the server back**, in plain words: kilnctl's systemd unit, the Kiln Launcher while it is open, kilnctl
  supervise on a plain Windows server, a host that says it restarts any exit, or nothing.
- **Crash restarts**: on or off, at most so many restarts in so many minutes (3 in 10 by default), and the waits before
  each one (10, 30, then 60 seconds). Requested restarts count toward the limit, so nothing loops; a stop never restarts
  the server. Past the limit the server stays down until someone starts it, and the page says why.
- **Update the game before every restart** (requested ones and those after a crash).
- The last exit (with a link to its crash report), the last restart, the last update and the supervisor's log.
- The SteamCMD the supervisor runs is shown but can't be changed here: it is set where the supervisor runs (the
  launcher's Settings, kilnctl's instance file, `kilnctl supervise --steamcmd`), so nobody with access to the panel can
  make the server's PC run another program. Changing the rest needs a recent sign-in (password or code).

### Mods: drag and drop
The owner asked for drag and drop in the web panel as well as in the launcher; it helps most on rented hosts and VPSs,
where there is no launcher and FTP won't take DLLs.
- **Add mods.** Drop zips anywhere on the Mods page, or press **Add mods** and pick files. Each is read and uploaded in
  pieces with progress (never held whole in memory, in the browser or the server), one at a time; Cancel stops it.
- **What it is, before anything changes.** The panel tells mods apart the way the Kiln Launcher does: a Kiln mod, Kiln
  itself, a native mod, a Kiln plugin, EMF, EML, ShroudForge, an XHL companion, other engines' mods, modpacks, DLLs by
  their exports. A Kiln mod for the server shows where it goes (`kiln/mods/<id>`), whether it installs or updates (and
  what it replaces), and whether players need it too (`"clients": "mod"`). A client-only mod is refused with the reason;
  every other kind with what it is and where it would go (the panel stages Kiln mods only). A zip may be the mod's own
  folder, a folder with the mod and a readme (the readme is left out), or laid out from the server folder.
- **Staged, never live.** A checked mod is staged through Kiln.Admin and put in place at the next start, keeping the old
  version for one rollback; the restart is offered right there where the panel can restart the server.
- **Remove.** A mod folder's Remove takes it off at the next start, kept for one rollback (Kiln.Admin's new
  `update_remove`, Kiln 0.2.0-dev.31.31; on an older Kiln the button stays hidden and the page says so). Cancel under Next
  start keeps it. The panel's own folder and Kiln.Admin's can't be removed from here.
- **Who.** Installing, updating and removing mods is the new permission `updates.install`: owner accounts, or a role
  the owner names it in (a wildcard doesn't count). It replaces `updates.prepare` and `updates.stage`, which were owner
  accounts' only. A Kiln update, the sources and the switches stay owner accounts'. Starting an upload now asks for a
  recent sign-in (password or code), before any bytes go, and staging asks again once that is over ten minutes old; an
  upload's pieces belong to the account that started it.
- **Written down.** Every staged change (install, update, removal, rollback) is in the audit log (who, the file, its
  SHA-256, what goes where) and is the new webhook event `mod.staged`, for Discord.
- Uploads keep their cap (256 MiB by default, `updates.json` `maxUploadBytes`), the archive checks (no absolute paths,
  `..`, links or device names; limits on the unpacked size, the number of files and the compression ratio) and the
  per-address limits. Through the relay, an upload is limited by the relay's own budget (4 MiB/s and 8 GiB a day per
  server, docs/hosting-routes.md), not by a per-upload cap.

## 0.1.4 (2026-11-26)

The Kiln Launcher's **Open web panel** opens your hosted address once it works, and dialogs over the Map page take your
clicks again.

### The Kiln Launcher
- **Open web panel opens your panel at its hosted address** (`https://<name>.kiln.nexus`, or your own web address),
  signed in, once that address really works: the relay connected, the name yours, its certificate in place, your owner
  account created, and the panel's own check of the address passing. Until then, and as soon as any of that stops, the
  launcher opens the panel on your computer, as before; it also checks the address itself before every open. This
  needs Kiln 0.2.0-dev.31.19 or later; older launchers keep opening the panel on your computer.
- The launcher's one-time sign-in is the same at that address: it works once, for one minute. Before your owner account
  exists it is refused at the hosted address, in plain words: create the owner on the server's own computer first
  (setup links only work there). docs/protocol-relay-broker.md §7.1 explains why this is safe.
- The panel keeps checking its hosted address while it works (0.1.3 stopped at the first check that passed): 5 minutes
  after a check passes, then after 10, 20 and at most 30 minutes, about 50 checks a day through the relay. Any failure,
  or a change of the certificate, the relay link, the name or the listener, starts again at 5 minutes. So the setup
  checklist's **Ready** (the wizard, `kilnwarden status`) now also shows when a working address stops answering. Such
  an address may stay on offer to the launcher for up to about half an hour, but the launcher checks it at every click
  and otherwise opens the panel on your computer.
- With no owner account yet, or with the launcher's sign-in switched off (`launcherLogin` in auth.json), the panel
  offers the launcher no address, and a check that passed isn't repeated (one that failed still is, every 10 seconds).

### The Map page
- **Dialogs over the map take your clicks.** Where a dialog lay over the map (the identity prompt, the map's own
  confirmations such as **Delete waypoint?**), the map's layers sat above it and took every click, so the dialog could
  not be used. The account menu, and the page menu on a phone, had the same problem over the map. Every dialog and
  menu now sits above the map, and above whatever any page shows.
- **Copy it from the Kiln Launcher** no longer asks for your password again: one click copies the map art. It is still
  for the server's owner only, and as before it reads only the launcher's own folder, copies only the map's files
  within the size limits, never follows a link, and moves the art in only once the copy is complete. After a copy that
  fails, the next can start half a minute later.

## 0.1.3 (2026-11-26)

The setup wizard, polished: Discord sign-in for you, then mods and your dashboard. The Map page fills the screen and
says plainly when it has no map art.

### Setup
- **Sign in with Discord** is about you first: one button links your own Discord, and from then on **Sign in with
  Discord** works for you; your password keeps working. It switches Discord sign-in on for owners only, checking the
  Discord server you named, or else the Kiln Discord. If Discord sign-in (frostdev.io) isn't answering, the page says
  so, nothing changes, and you can skip. The link is the panel's usual one: it asks you to confirm it's you, only the
  broker's built-in keys are trusted, and a Discord account already linked to someone else is refused.
- Then, optionally, **let others sign in with Discord too**: your Discord server's ID, as before.
- **Add mods to your server** (optional): what is installed, then upload a mod's zip or paste a link with its SHA-256.
  It is the Mods page's own check (allowed sources, the SHA-256, signatures) and installs at the next restart, with
  **Restart now** where the panel can restart the server.
- **Customize your dashboard** (optional): your overview's cards as a live preview; drag them into order, switch off
  what you don't need, or **Use the default**.
- Every page has **Back**, and the optional ones **Skip**, in the same place; the dots count the pages there are. The
  end lists what was set up and what was skipped, each with where to change it later. A restart comes back to the same
  page, the new ones too.

### The panel
- **Overview > Customize** is drag and drop now, the same as the wizard's: a card's handle drags it with a mouse or a
  finger, or with the keyboard (Space picks it up, the arrow keys move it, Space drops it, Escape puts it back), and
  screen readers hear each move. A switched-off card stays in its place, folded.
- **The Map page** fills the panel's height whatever its side panel shows (Markers, Find & filter, Live; before, the map
  grew and shrank with them), the side panel scrolls on its own, and on a phone it sits above the map instead of
  squeezing it.
- **No map art:** the Map page says so plainly, never "Preparing map art…". When the Kiln Launcher on the same computer
  has made its game art, **Copy it from the Kiln Launcher** copies it in one click (only from the launcher's own folder);
  otherwise the steps are behind **How to add it**.
- **Panel settings > Sign-in** shows and switches **Owners only** for Discord sign-in. With it on, a panel role mapped
  from Discord roles counts for owners only, and a helper's Discord link shows as switched off.
- A map art copy that fails says so in plain words (the server's log has the details), and a copy cut short by a crash
  leaves nothing behind after the next start.

## 0.1.2 (2026-11-26)

Setting up is now a step-by-step wizard, one question per page, and nothing has to be edited by hand.

### Setup
- **The first start says one thing**, in three lines in kiln.log and the server console: open the setup link on this
  computer, or, on a server with no browser, type `kilnwarden setup hosted <name>` in its console.
- **A setup wizard:** your account, then how you will open your panel (hosted access at `<name>.kiln.nexus` is
  preselected; the Kiln Launcher; or your own web address). For hosted access: pick a name (checked as you type), press
  **Claim with Discord**, and watch a checklist (Connected, Claimed, Secure, Ready) until your panel answers at its
  address. When a step fails, it says why and what to do. Optional Discord sign-in for helpers, then the address to
  bookmark. The wizard writes every setting itself (hosted access, the certificate's settings), comes back to where you
  were after a restart, and **Panel settings > Run the setup again** starts it over.
- **From the server console alone** (a rented server): `kilnwarden setup hosted <name>` sets up hosted access and gives
  the claim link; `kilnwarden setup` then gives the link to create your account at `https://<name>.kiln.nexus`, once
  the name has its certificate. `kilnwarden status` is a checklist of what is done and what to do next.
- **The link in kiln.log only works on the server's own computer** (unless you set `remoteSetup`, as before): a log you
  share for help never lets anyone create the account over the internet. The console's account link works once, for 30
  minutes, and is never written to kiln.log.
- The certificate for a hosted name is ordered as soon as the name is claimed, not before (an order before the claim
  failed and waited an hour).
- The page on the server's own computer (`https://127.0.0.1:<port>`) keeps its certificate when the Let's Encrypt one
  arrives, so it keeps working; your panel's name gets the new certificate. The Kiln Launcher's pin stays the same.

### Leftovers from the old name
- While `kiln/mods/kiln-webadmin` (Kiln Web Admin, the old name) keeps Kilnwarden off, kiln.log, every console answer
  and the panel's own address say exactly which folder to delete.

### The panel
- Panel settings > Hosted access shows less at once: the relay's address, the public key and the long explanations
  are behind **Details**; the key to compare with the claim page shows with the claim link.

## 0.1.1 (2026-11-26)

Hosted access is live, and so is Discord sign-in. The relay, the claim pages at `https://claim.kiln.nexus` and the
landing page at `https://kiln.nexus` are open. A name that is in use now moves or goes only after 24 hours, and the
server it is on can undo that.

kiln.nexus is frostdev's own domain for Kiln. It has no affiliation with Nexus Mods (nexusmods.com). Panel settings >
Hosted access, the claim pages and kiln.nexus itself now say so.

### Hosted access and Discord sign-in
- Hosted access at `https://<name>.kiln.nexus` is live: no port forwarding, one outbound connection from your server on
  port 443, and the relay passes the encrypted traffic through without decrypting it. Claim your name with Discord
  (below). Panels from 0.1.0 work with it too, but only 0.1.1 shows the move notice and its Undo.
- Discord sign-in works: this build pins the keys of frostdev.io's sign-in broker (0.1.0 had none, so its Discord
  sign-in stays off). Switch it on in Panel settings > Sign-in, then link Discord in My account.
- What frostdev.io sees and keeps for both is on the Kiln privacy page,
  [frostdev.io/kiln/privacy](https://frostdev.io/kiln/privacy).

### Claiming a name
- Claim links (Panel settings > Hosted access > **Make a claim link**, and the console's `kilnwarden claim`) now open
  the claim pages on an address of their own, `https://claim.kiln.nexus` (`claim.` and the zone of your name). The
  claim pages share it with nothing else. Links that 0.1.0 made are sent there too.
- Moving a name that is in use to another server, or releasing it, now waits **24 hours**. Until then the name still
  reaches the server it is on. That server's panel shows a notice on every page, with **Undo** for the owner (after
  confirming it is you), says it in kiln.log, and `kilnwarden status` shows it. Undo keeps the name on that server, with
  that server's own key, and unties it from the Discord account that asked; so someone who got into your Discord account
  can't take your name in one go, and can't simply ask again. You can also cancel the move or release on the claim
  pages. If the old server is gone for good, the move still happens after the 24 hours.
- The server a name moves to says in Panel settings and kiln.log when it takes the name over, and connects then by
  itself. The server it leaves says that the name moved away.

### The Kiln Launcher
- "Open web panel" on your server's page opens Kilnwarden and signs you in as the owner with Kiln 0.2.0-dev.31.14 or
  newer, which is out now: update the launcher if the button doesn't show. Older launchers look for the mod's old name.

### Under the hood
- The panel takes notices about its name on its relay connection, and ignores notices it does not know, so a later
  relay's new notices never drop the connection. A 0.1.0 panel gets no notices; the relay still keeps the 24 hours for it.

## 0.1.0 (2026-11-25)

The first release. It needs Kiln 0.2.0-dev.31.10 or later on the server, with the admin runtime component. Players
join with an unmodded game.

Why 0.1.0 and not 1.0.0: this is the first version anyone outside the lab will run, on a Kiln that is itself a dev
build, and some parts have only been checked against stand-ins (Let's Encrypt, Steam, the Discord broker and the
frostdev.io relay). The extension API that other mods compile against has its own version, 1.0.0, and keeps it.

### The name
Test builds called this mod Kiln Web Admin (mod id `kiln-webadmin`). It is **Kilnwarden** now (mod id `kilnwarden`).
- At its first start Kilnwarden moves `kiln/data/kiln-webadmin/` to `kiln/data/kilnwarden/`, with the accounts,
  settings, keys and history. A claimed relay name stays yours (the relay key comes along).
- It stays off, and says so in kiln.log, while the old `kiln/mods/kiln-webadmin/` is still installed: delete that folder.
- The console commands are `kilnwarden setup`, `kilnwarden status` and `kilnwarden claim`; `webadmin ...` still works.
- The extension API is `Kilnwarden.Api.dll` (namespace `Kilnwarden.Api`), still version 1.0.0.
- A one-time login from a Kiln Launcher minted for the old id still works. Today's Kiln Launchers look for the old id,
  so their "Open web panel" button shows for Kilnwarden from Kiln 0.2.0-dev.31.14.

### The panel
- A full admin panel served over HTTPS from inside the dedicated server: no extra program to run, and it answers only
  on the server's own machine until you choose otherwise. TLS 1.3 through its own rustls library (kwtls), with .NET's
  SslStream as the fallback.
- The Kiln Launcher's admin pages (players, map, zones, items, spawn, world, combat, creatures, content, game data,
  saves, configs, permissions, crashes), from Kiln 0.2.0-dev.31.10.
- Overview with widgets each user can reorder and hide.
- Commands: every command on the server, from Kiln and every mod, as a form built from its arguments, plus a console
  with completion and history. Saved commands with a confirmation step, pinned to the overview, used by schedules.
- Player activity: who is on, joins, leaves and deaths, and playtime per player. A linked Steam account marks you as
  yourself.
- Schedules: restarts with in-game countdowns, backups, announcements and saved commands, daily, every N minutes or
  once, optionally skipped when nobody is on.
- Mods: switch a mod on or off for the next start, load, unload and reload now, install or update from a zip or an
  allowed URL (checked by SHA-256 and, with trusted publisher keys, by minisign signature), staged for the next start,
  with one rollback.
- Metrics: players, frame and tick time, memory, CPU, GC pauses, mod faults and the time since the last save; live,
  24 hours and 30 days; alert rules.
- Webhooks to Discord or any HTTPS endpoint: joins, leaves, deaths, restarts, mod faults, crash reports, failed saves,
  schedule runs, metric alerts, admin actions and extension events, with message templates.
- Audit log of every change, filterable and exportable.
- An optional public page (off by default): online or not, player count, names, a map with player dots (rounded, no
  names), rules and join info in markdown, the mod list.
- Panel settings: address and TLS, Let's Encrypt (HTTP-01, TLS-ALPN-01, and DNS-01 through the relay),
  hosted access, sign-in providers, branding (name, colour, logo, favicon), modules on and
  off, map art.

### Accounts and security
- Local accounts with roles (owner, admin, moderator, viewer and your own), per-module and per-action permissions,
  command levels per role, two-factor sign-in with recovery codes, sessions you can see and end.
- A second confirmation (password or code) before sensitive changes; sign-in through Steam for accounts that linked
  it. Discord sign-in through frostdev.io's broker (it works from 0.1.1, the first build with the broker's keys).
- One-time setup link, no default password. Loopback only until the owner exists. Strict CSP, SameSite cookies, Origin
  checks, rate limits and lockouts, request size and time limits, an IP allowlist, and a reverse-proxy mode.
- Hosted access through the frostdev.io relay (the panel side; the relay opened with 0.1.1): the relay forwards
  encrypted traffic and never holds the panel's key.

### For mod authors
- Kilnwarden.Api 1.0.0: modules with permissions, actions, queries, pages of blocks or your own sandboxed page,
  dashboard and public widgets, events and webhooks, typed settings. A `dotnet new kilnwarden-module` template and a
  sample. Mods whose admin features are commands need nothing at all.
