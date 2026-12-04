#!/usr/bin/env python3
"""A Kiln.Admin 0.2.0-dev.30.9 for the web app's end-to-end tests: the kiln repo's KAP/1 mock
(tools/launcher/mock-admin.py: handshake, world, fixture) plus what 30.9 added (admin-protocol.md section 11): the
metrics topic and ready.restart, server_restart (+ cancel), login_mint/login_redeem, the update ops, and the command
ops' source and level (checked like Kiln.Admin: a level it does not know is refused, a source needs a level, a line
above the level is denied). Typed sample commands with the 30.9 form fields replace the fixture's catalog.

Every command op's source and level goes to <server>/kap-calls.jsonl, so the tests see what the panel sent.

    kap-mock.py serve --dir SERVER [--players N]     (KILN_UI_WORKTREE: the kiln worktree with mock-admin.py)
    kap-mock.py mint --dir SERVER [--consumer kilnwarden]   prints a one-time login secret (what the launcher does)
"""
from __future__ import annotations

import argparse
import asyncio
import importlib.util
import json
import math
import os
import random
import secrets
import sys
import time
from pathlib import Path

KILN = Path(os.environ.get("KILN_UI_WORKTREE") or sys.exit("KILN_UI_WORKTREE: a kiln checkout (tools/launcher/mock-admin.py)"))
_spec = importlib.util.spec_from_file_location("mock_admin", KILN / "tools/launcher/mock-admin.py")
ma = importlib.util.module_from_spec(_spec)
sys.modules["mock_admin"] = ma
_spec.loader.exec_module(ma)

# the admin deck-out's ops (lanes B3, B4, B5): deckout_mock.py, loaded by path (python -I has no script directory on sys.path)
_dspec = importlib.util.spec_from_file_location("deckout_mock", Path(__file__).resolve().parent / "deckout_mock.py")
deck = importlib.util.module_from_spec(_dspec)
sys.modules["deckout_mock"] = deck
_dspec.loader.exec_module(deck)

LEVELS = {"everyone": 0, "admin": 1, "console": 2}
NEW_OPS = ["login_mint", "login_redeem", "server_restart", "server_restart_cancel", "update_list", "update_stage", "update_cancel", "update_rollback",
           "command_run", "command_complete", "commands_describe",
           # 0.2.0-dev.31.33 (Kilnwarden 0.2.0): the server stats and the combat tally
           "server_stats", "combat_tally",
           # 0.2.0-dev.31.31 (what brings the server back): the panel's Supervision page reads and sets them
           "supervisor_get", "supervisor_set",
           # 0.2.0-dev.31.35 (Kilnwarden 0.2.1): the creature pickers' catalog (a raid group's lines, spawners, Summon now)
           "creature_catalog"]
TOPICS = ["state", "log", "metrics", "tally", *deck.DECK_TOPICS]
# KWA_MOCK_FROZEN=1 (the goldens, goldens.spec.ts): a world that stands still. The players stay where the first tick put
# them, the time of day stays, the metrics and the server's stats are the same numbers every time, so a picture of a
# page is the same picture on every run.
FROZEN = bool(os.environ.get("KWA_MOCK_FROZEN"))


def arg(name, type_, **kw):
    return {"kind": "argument", "name": name, "type": type_, **kw}


def lit(name, **kw):
    return {"kind": "literal", "name": name, **kw}


def cmd(name, owner, level, tree_children=None, executable=False, description="", aliases=None, typed=True, usage=""):
    c = {"name": name, "aliases": aliases or [], "usage": usage, "description": description, "permission": level,
         "node": f"{owner}.command.{name}", "owner": owner, "typed": typed, "usageLines": [f"/{name} {usage}".strip()]}
    if typed:
        c["tree"] = {"kind": "literal", "name": name, "executable": executable, "description": description, "permission": c["node"], "level": level,
                     "children": tree_children or []}
    return c


CATALOG = [
    cmd("help", "kiln", "everyone", [arg("command", "word", executable=True, optional=True, describe="one word",
                                         children=[arg("sub", "greedy", executable=True, optional=True, greedy=True, quotable=False, describe="text to the end of the line")])],
        executable=True, description="lists the commands you can use, or explains one", aliases=["?"], usage="[command] [sub]"),
    cmd("say", "kiln", "everyone", [arg("text", "greedy", executable=True, greedy=True, quotable=False)], description="says something to everyone", usage="<text>"),
    cmd("tp", "kiln", "admin", [arg("target", "player", executable=True, many=False, selectors=["@s", "@p", "@r"]),
                                arg("x", "double", children=[arg("y", "double", children=[arg("z", "double", executable=True)])])],
        description="teleports you to a player or a place", usage="<target> | <x> <y> <z>"),
    cmd("give", "kiln", "admin", [arg("player", "player", selectors=["@s", "@p", "@r"], children=[
        arg("item", "item", executable=True, children=[arg("count", "int", min=1, max=9999, optional=True, default=1, executable=True)])])],
        description="gives an item", usage="<player> <item> [count]"),
    cmd("kick", "kiln", "admin", [arg("player", "player", executable=True, selectors=["@s", "@p", "@r"],
                                      children=[arg("reason", "greedy", executable=True, optional=True, greedy=True)])],
        description="kicks a player", usage="<player> [reason]"),
    cmd("weather", "kiln", "admin", [arg("kind", "enum", options=["clear", "rain", "storm"], executable=True)], description="sets the weather", usage="<kind>"),
    cmd("time", "kiln", "admin", [lit("set", children=[arg("time", "time", unit="h", min=0, max=24, executable=True)]),
                                  lit("add", children=[arg("duration", "duration", unit="s", min=1, max=86400, executable=True)]),
                                  lit("query", executable=True, permission="kiln.command.time.query", level="everyone")],
        description="the time of day", usage="set <time> | add <duration> | query"),
    cmd("zone", "claims", "admin", [
        lit("create", children=[arg("name", "string", quotable=True, greedy=False, children=[arg("at", "position", relative=True, children=[
            arg("radius", "double", min=1, max=500, optional=True, default=10, executable=True)])])]),
        lit("delete", children=[arg("name", "word", executable=True)]),
        lit("list", executable=True, level="everyone")], description="protected areas", usage="create <name> <at> [radius] | delete <name> | list"),
    cmd("stop", "kiln", "console", [], executable=True, description="saves and stops the server"),
    cmd("claim", "claims", "everyone", typed=False, description="Protected areas (Claims sample)", usage="list | here <name> [radius]"),
]


class World30(deck.DeckOut, ma.World):
    def __init__(self, fixture, players=2, calls: Path | None = None):
        super().__init__(fixture, players)
        self.init_deck(ma)
        for op in [*NEW_OPS, *deck.DECK_OPS]:
            if op not in self.ops:
                self.ops.append(op)
        self.calls = calls
        self.minted: dict[str, dict] = {}
        self.restart = None
        # frozen: a fixed start (the server's stats then show the same "since" on every run)
        self.started = 1795845420.0 if FROZEN else time.time() - (26 * 3600 + 3 * 60)
        self.tally_since = int(time.time()) - 3 * 3600
        self.tally_rev = 0
        self.tally = [
            {"steamId": "76561198000000101", "name": "Brannoc", "dealtCreatures": 18420, "dealtPlayers": 0, "taken": 6310, "kills": 143, "playerKills": 0, "deaths": 3},
            {"steamId": "76561198000000102", "name": "Ysolde", "dealtCreatures": 9120, "dealtPlayers": 450, "taken": 3100, "kills": 77, "playerKills": 1, "deaths": 1},
            {"steamId": "76561198000000103", "name": "Corvin", "dealtCreatures": 1200, "dealtPlayers": 0, "taken": 980, "kills": 9, "playerKills": 0, "deaths": 0},
        ]

    def tick(self):
        if FROZEN:
            if self.step:
                return
            self.t0 = time.time()  # the players where they stand at the world's start, whenever the first tick comes
        super().tick()

    def deck_players(self):
        return self.players

    def items(self):
        """Kiln.Admin 0.2.0-dev.31.34's item_search hits carry the game's debug name (the admin pages' item icons are named
        by it; tour-gameart.spec.ts): the fixture's "Test Sword T1" is Test_Sword_T1."""
        real = {}
        if os.environ.get("KWA_MOCK_GAME_DEBUG"):  # pictures only: the fixture's own debug names where it has them (real icons)
            real = {int(e["id"], 16): e["name"] for e in (self.fx.get("content") or {}).get("names", {}).get("items", []) if isinstance(e.get("id"), str)}
        return [it if it.get("debug") else {**it, "debug": real.get(it["id"]) or "Test_" + it["name"].removeprefix("Test ").replace(" ", "_")}
                for it in super().items()]

    def op_creature_catalog(self, req):
        """Kiln.Admin 0.2.0-dev.31.35's creature_catalog (Ops.Creatures.cs, {filter?, kind?}): a row per template with the
        name players see. Here the fixture's creatures (their template names and names) and the deck-out's wolf; the
        kind, level and boss flag are made up from the template name, the same on every run."""
        rows = [{"guid": "00000000-0000-4000-8000-00000000f001", "name": "Enemy_Wildlife_Wolf_T2", "display": "Wolf", "kind": "wildlife", "faction": "Wildlife",
                 "level": 12, "levelMax": 12, "boss": False}]
        for i, c in enumerate(self.fx.get("creatures") or []):
            t = c["template"]
            wild = "_Wildlife_" in t or "_Wildbeast_" in t
            rows.append({"guid": c["guid"], "name": t, "display": c.get("name") or "", "kind": "wildlife" if wild else "enemy",
                         "faction": "Wildlife" if wild else "Enemy", "level": 4 + (i * 7) % 29, "levelMax": 4 + (i * 7) % 29 + (3 if i % 3 == 0 else 0),
                         "boss": "Boss" in t or "Queen" in (c.get("name") or "")})
        # Opt-in full-catalog browser gate; normal tours and goldens retain their small, stable fixture.
        for i in range(max(0, int(os.environ.get("KWA_MOCK_CREATURES", "0")) - len(rows))):
            rows.append({"guid": f"00000000-0000-4000-8000-{10000+i:012x}", "name": f"Review_Creature_{i:04d}",
                         "display": f"Review creature {i:04d}", "kind": ("enemy", "wildlife", "animal", "villager")[i % 4],
                         "faction": "Review", "level": 12, "levelMax": 12, "boss": False})
        for r in rows:
            r.update({"arsenal": None, "runtime": False, "loaded": True, "displayName": r["display"] or r["name"]})
        f, kind = req.get("filter"), req.get("kind")
        if kind is not None and kind not in ("enemy", "wildlife", "animal", "villager"):
            raise ma.AdminError("kind: enemy, wildlife, animal or villager")
        return [r for r in rows if (not kind or r["kind"] == kind)
                and (not f or f.lower() in r["name"].lower() or f.lower() in r["displayName"].lower())]

    def player_list(self):
        """Kiln.Admin 0.2.0-dev.31.33's players: userGroupId and rights (the game's records), their team (the teams' members) and the
        admin powers that are on (powers_set). The second player starts in Ember Guard with God and the aura on."""
        out = super().player_list()
        for i, p in enumerate(out):
            p["userGroupId"] = 2 if i == 0 else 1
            p["rights"] = ["kickBan", "accessInventories", "editBase", "editWorld", "extendBase"] if i == 0 else ["editBase"]
            if i == 1 and p["entity"] not in self.powers:
                self.powers[p["entity"]] = {"god": True, "aura": True}
            sid = p.get("steamId")
            team = next((t for t in self.teams if sid and sid in t["members"]), None)
            if team:
                p["team"] = {"id": team["id"], "name": team["name"], "color": team["color"], "leader": sid in team["leaders"]}
            on = {k: True for k, v in self.powers.get(p["entity"], {}).items() if v}
            if on:
                p["powers"] = on
        return out

    SUPERVISOR = {"crashRestart": {"enabled": True, "limit": 5, "windowMinutes": 10, "backoffSeconds": [15, 30, 60, 120]}, "updateOnRestart": False}

    def op_supervisor_get(self, _):
        return {"config": self.SUPERVISOR, "configError": None, "state": None, "fresh": False, "restart": {"supported": "unknown", "via": None, "code": None}}

    def op_supervisor_set(self, req):
        for k in ("crashRestart", "updateOnRestart"):
            if k in req:
                self.SUPERVISOR = dict(self.SUPERVISOR, **{k: req[k]})
        return {"config": self.SUPERVISOR}

    def op_server_stats(self, _):
        now = time.time() if not FROZEN else self.started + 26 * 3600 + 3 * 60
        iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.0000000+00:00", time.gmtime(t))
        return {"startedAt": iso(self.started), "uptimeSeconds": round(now - self.started, 1), "kilnVersion": self.kiln, "apiVersion": "0.2.30",
                "gameBuild": "26430253", "slots": 16, "players": len(self.players), "entities": 48211, "saveBytes": 73400320, "worldFile": "3ad85aea",
                "lastSaved": iso(time.time() - 240), "autosaveSeconds": 300.0, "saveState": "idle"}

    def op_combat_tally(self, req):
        if "reset" in req and req["reset"] is not False:
            if req["reset"] is True:
                self.tally = []
                self.tally_since = int(time.time())
                self.tally_rev += 1
                self.say("combat tally reset by " + str(req.get("by") or "?"))
        return [dict(r, since=self.tally_since) for r in self.tally]

    def record(self, op, req):
        if self.calls:
            with self.calls.open("a") as f:
                f.write(json.dumps({"op": op, "source": req.get("source"), "level": req.get("level"), "line": req.get("line"),
                                    "text": req.get("text"), "steamId": req.get("steamId"), "at": time.time()}) + "\n")

    @staticmethod
    def cap(req):
        """Kiln.Admin's Ops.Level/SourceName: the level as a rank (None: the old full-admin dashboard)."""
        lv = req.get("level")
        src = req.get("source")
        if lv is None:
            if src is not None:
                raise ma.AdminError("source needs a level (everyone, admin or console)")
            return None
        if not isinstance(lv, str) or lv.lower() not in LEVELS:
            raise ma.AdminError("level: everyone, admin or console")
        if src is not None and (not isinstance(src, str) or not src or len(src) > 80 or "\n" in src):
            raise ma.AdminError("source: one line, at most 80 characters")
        return LEVELS[lv.lower()]

    def commands(self):
        return CATALOG

    def op_commands_describe(self, req):
        self.record("commands_describe", req)
        cap = self.cap(req)
        return [c for c in CATALOG if cap is None or LEVELS[c["permission"]] <= cap]

    def op_command_complete(self, req):
        self.record("command_complete", req)
        self.cap(req)
        return super().op_command_complete(req)

    def op_command_run(self, req):
        self.record("command_run", req)
        cap = self.cap(req)
        line = req.get("line")
        if not isinstance(line, str) or not line.strip():
            raise ma.AdminError("line required")
        name = line.strip().lstrip("/").split(" ")[0].lower()
        c = next((c for c in CATALOG if c["name"] == name or name in c["aliases"]), None)
        src = req.get("source") or "dashboard"
        lvl = req.get("level") or "admin"
        if c is None:
            return {"name": name, "found": False, "ok": False, "denied": False, "canceled": False, "parseError": None, "error": f"unknown command '{name}'", "output": [], "source": src}
        if cap is not None and LEVELS[c["permission"]] > cap:
            return {"name": c["name"], "found": True, "ok": False, "denied": True, "canceled": False, "parseError": None,
                    "error": f"you may not run /{c['name']} (needs {c['permission']})", "output": [], "source": src}
        self.say(f"command {line} by remote {src} (up to {lvl}): ok")
        return {"name": c["name"], "found": True, "ok": True, "denied": False, "canceled": False, "parseError": None, "error": None,
                "output": [f"(mock) ran {line.strip()} as {src} up to {lvl}"], "source": src}

    def op_login_mint(self, req):
        consumer = req.get("consumer")
        if not isinstance(consumer, str) or not consumer:
            raise ma.AdminError("consumer required")
        s = secrets.token_hex(32)
        self.minted[s] = {"consumer": consumer, "label": req.get("label"), "at": time.time()}
        return {"secret": s, "consumer": consumer, "expiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 60)), "ttlS": 60}

    def op_login_redeem(self, req):
        m = self.minted.pop(str(req.get("secret")), None)
        if not m or m["consumer"] != req.get("consumer") or time.time() - m["at"] > 60:
            raise ma.AdminError("that login secret is wrong, used or expired")
        return {"role": "owner", "consumer": m["consumer"], "label": m["label"], "mintedBy": "kap-mock.py", "mintedAt": m["at"]}

    def op_server_restart(self, req):
        secs = req.get("seconds", 60)
        self.restart = {"state": "counting", "by": req.get("by") or "web", "requested": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "secondsLeft": secs, "message": req.get("message"), "error": None, "via": None,
                        "restart": {"supported": "unknown", "via": None, "code": None}}
        return self.restart

    def op_server_restart_cancel(self, _):
        if not self.restart:
            raise ma.AdminError("no restart is counting down")
        self.restart = None
        return {"canceled": True}

    def op_update_list(self, _):
        return {"staged": [], "history": [], "kiln": self.kiln}

    def op_update_stage(self, _):
        raise ma.AdminError("the mock does not stage updates")

    op_update_cancel = op_update_rollback = op_update_stage


def metrics_sample(players: int) -> dict:
    """One `metrics` push in Kiln.Admin's shape (admin-protocol.md, metrics: "at" in ms, frame and tick times, memory,
    CPU, GC). Invented numbers that wander a little, so charts have something to draw."""
    t = time.time()
    w = 0.0 if FROZEN else math.sin(t / 47.0) + 0.5 * math.sin(t / 13.0)
    rnd = (lambda: 0.5) if FROZEN else random.random
    tick = 0.7 + 0.25 * w + rnd() * 0.2
    frame = 16.6 + 0.8 * w + rnd() * 0.6
    return {"at": int(t * 1000), "windowS": 2.0, "steps": 120, "stepsPerS": round(59.6 + 0.3 * rnd(), 2),
            "frameMs": {"avg": round(frame, 2), "p50": round(frame - 0.2, 2), "p95": round(frame + 1.4, 2), "max": round(frame + 3.5, 2)},
            "tickMs": {"avg": round(tick, 2), "p50": round(tick * 0.9, 2), "p95": round(tick * 3.6, 2), "max": round(tick * 9, 2)},
            "memory": {"workingSet": int(1.06e9 + 4e7 * w), "managedHeap": int(2.1e7 + 3e6 * w)},
            "cpu": {"percent": round(34 + 8 * w + 4 * rnd(), 1), "cores": 16},
            "gcPauseMs": round(max(0.0, 2.5 + 2 * w), 1), "players": players}


class Server30(ma.MockServer):
    async def send(self, c, obj):
        if isinstance(obj, dict) and obj.get("t") == "ready":
            obj = dict(obj, topics=TOPICS, restart={"supported": "unknown", "via": None, "code": None})
            c.seq.setdefault("metrics", 0)
        await super().send(c, obj)

    async def dispatch(self, c, f):
        if f.get("t") in ("sub", "unsub") and f.get("topic") in ("metrics", "tally", *deck.DECK_TOPICS) and isinstance(f.get("id"), int):
            topic = f["topic"]
            (c.sub.add if f["t"] == "sub" else c.sub.discard)(topic)
            await self.send(c, {"t": "res", "id": f["id"], "ok": True, "op": f["t"]})
            if f["t"] == "sub" and topic in deck.DECK_TOPICS:  # the status at once (Kiln.Admin: then about every 2 s while it changes)
                c.seq[topic] = c.seq.get(topic, 0) + 1
                await self.send(c, {"t": "push", "topic": topic, "seq": c.seq[topic], "data": self.world.topic_data(topic)})
            if f["t"] == "sub" and topic == "tally":  # the table at once; the web page's own call follows a reset
                c.seq["tally"] = c.seq.get("tally", 0) + 1
                c.tally_rev = self.world.tally_rev
                await self.send(c, {"t": "push", "topic": "tally", "seq": c.seq["tally"], "data": self.tally_topic()})
            return
        await super().dispatch(c, f)

    def tally_topic(self):
        w = self.world
        return {"at": int(time.time() * 1000), "since": w.tally_since, "rows": [dict(r, since=w.tally_since) for r in w.tally]}

    async def ticker(self):
        async def metrics():
            while True:
                await asyncio.sleep(2.0)
                for c in list(self.conns):
                    if c.ready and not c.closed and "tally" in c.sub and getattr(c, "tally_rev", None) != self.world.tally_rev:
                        c.tally_rev = self.world.tally_rev  # a change since its last push (Kiln.Admin: the topic's revision)
                        c.seq["tally"] = c.seq.get("tally", 0) + 1
                        await self.send(c, {"t": "push", "topic": "tally", "seq": c.seq["tally"], "data": self.tally_topic()})
                    if c.ready and not c.closed and "metrics" in c.sub:
                        c.seq["metrics"] = c.seq.get("metrics", 0) + 1
                        await self.send(c, {"t": "push", "topic": "metrics", "seq": c.seq["metrics"],
                                            "data": metrics_sample(len(self.world.players))})
        m = asyncio.ensure_future(metrics())
        try:
            await super().ticker()
        finally:
            m.cancel()


async def serve(args) -> int:
    vec = json.loads(ma.VECTOR.read_text())
    token_hex = secrets.token_hex(32)
    base = Path(args.dir)
    world = World30(ma.load_fixture(None), players=args.players, calls=base / "kap-calls.jsonl")
    world.server = {"id": "srv-e2e", "name": os.environ.get("KWA_MOCK_SERVER_NAME") or "Embervale (mock)"}
    srv = Server30(world, bytes.fromhex(token_hex), False, args.quiet)
    server = await asyncio.start_server(srv.handle, "127.0.0.1", 0)
    srv.port = server.sockets[0].getsockname()[1]
    ep = ma.write_endpoint(base, srv.port, token_hex, world.server)
    print(f"[kap-mock] Kiln.Admin 30.9 mock on 127.0.0.1:{srv.port} ({len(world.ops)} ops); endpoint {ep}", flush=True)
    del vec
    tick = asyncio.ensure_future(srv.ticker())
    try:
        async with server:
            await server.serve_forever()
    except asyncio.CancelledError:
        pass
    finally:
        tick.cancel()
        await srv.bye_all()
        ep.unlink(missing_ok=True)
    return 0


def mint(args) -> int:
    host, port, token = ma.endpoint_of(argparse.Namespace(server=args.dir))
    c = ma.Client(host, port, token)
    r = c.call("login_mint", {"consumer": args.consumer, "label": "e2e"})
    c.close()
    if not r.get("ok"):
        print(json.dumps(r), file=sys.stderr)
        return 1
    print(r["data"]["secret"])
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve")
    s.add_argument("--dir", required=True)
    s.add_argument("--players", type=int, default=2)
    s.add_argument("--quiet", action="store_true")
    m = sub.add_parser("mint")
    m.add_argument("--dir", required=True)
    m.add_argument("--consumer", default=os.environ.get("KWA_CONSUMER") or "kilnwarden")
    a = ap.parse_args()
    if a.cmd == "serve":
        try:
            return asyncio.run(serve(a))
        except KeyboardInterrupt:
            return 0
    return mint(a)


if __name__ == "__main__":
    sys.exit(main())
