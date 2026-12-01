"""The admin deck-out's ops of Kiln 0.2.0-dev.31.33 for kap-mock.py (lanes B3, B4 and B5; Kilnwarden 0.2.0): places, persistent
spawners, enemy groups and raids; teams, PvP, protected bases, locked objects and chest labels; powers, item edits and
progression rules. In-memory and small: the shapes are the ones launcher/src/admin/api/{creatures,protect}-admin.ts and the
B5 panels read (docs/kiln/launcher/admin-protocol.md), the checks are a few of Kiln.Admin's (names, ranges), not all of them.
A mixin for World30: `class World30(DeckOut, ma.World)`; its `deck_players()` is the world's players."""
from __future__ import annotations

import copy
import time

DECK_OPS = [
    "places_list", "places_set", "places_remove",
    "spawners_list", "spawners_set", "spawners_remove", "spawners_reset",
    "groups_list", "groups_set", "groups_remove",
    "raids_list", "raids_set", "raids_remove", "raid_launch", "raid_stop",
    "teams_list", "teams_set", "teams_remove", "teams_member", "pvp_get", "pvp_set",
    "bases_list", "bases_set", "objects_list", "objects_protect", "objects_remove", "chest_label",
    "powers_get", "powers_set",
    "item_edit_fields", "item_edits_list", "item_edits_set", "item_edits_remove",
    "progression_rules_get", "progression_rules_set",
]
DECK_TOPICS = ["spawners", "raids"]

ITEM_FIELDS = [
    {"field": "stackSize", "type": "int", "applies": "restart", "min": 1, "max": 9999, "unit": None},
    {"field": "damage", "type": "float", "applies": "now", "min": 0, "max": 5000, "unit": None},
    {"field": "rarity", "type": "enum", "applies": "worldLoad", "values": ["Common", "Uncommon", "Rare", "Epic", "Legendary"]},
]


def _err(ma, msg):
    return ma.AdminError(msg)


class DeckOut:
    def init_deck(self, ma):
        self._ma = ma
        self.places = [{"name": "Ember Gate", "pos": {"x": 4300.0, "y": 61.0, "z": 1900.0}, "note": "the east gate"}]
        self.spawners = [{
            "id": "sp1", "name": "Wolf den", "what": "Enemy_Wildlife_Wolf_T2", "place": "Ember Gate", "count": 4, "level": 10, "health": 1.5, "damage": 1.0,
            "respawnSeconds": 300, "radius": 128, "spread": 4, "enabled": True,
        }]
        self.groups = [{"name": "Wolf pack", "lines": [{"what": "Enemy_Wildlife_Wolf_T2", "count": 6, "level": 12, "health": 1.0, "damage": 1.0, "loot": "game"}], "size": 6}]
        self.raids = [{
            "id": "rd1", "name": "Dusk raid", "group": "Wolf pack", "zone": None, "place": "Ember Gate", "everyMinutes": 60,
            "onlyWhenOccupied": True, "warnSeconds": 30, "enabled": False, "nextAt": None, "waiting": False, "running": None,
        }]
        self.raid_runs = []
        self.teams = [{
            "id": "t-ember", "name": "Ember Guard", "color": "#e5530a", "friendlyFire": False,
            "members": ["76561198000000102"], "leaders": ["76561198000000102"], "names": {"76561198000000102": "Ysolde"},
            "online": None, "createdBy": None,
        }]
        self.pvp = {"mode": "off", "playersMayCreateTeams": True}
        # one base of two Flame Altars, as the kiln mock's altars_list has them (5101 "Brannoc's hall", level 3, and 5102
        # with no name, level 2, both of base ...0001; in the game, altars whose areas touch are one base): AlphaNovaLight's
        # "LakeShire 2 altar(s)" row
        self.bases = [{
            "id": "6f1c2a90-0000-4000-8000-000000000001", "present": True, "key": "6f1c2a90-0000-4000-8000-000000000001", "name": "Brannoc's hall",
            # (Kiln.Admin 0.2.0-dev.32.1: each altar line has altars_list's pos, level and name)
            "altars": [{"entity": 5101, "id": "6f1c2a90-0000-4000-8000-000000000001", "pos": {"x": 4200.0, "y": 60.0, "z": 1800.0}, "level": 3, "name": "Brannoc's hall"},
                       {"entity": 5102, "id": "6f1c2a90-0000-4000-8000-000000000002", "pos": {"x": 4700.0, "y": 62.0, "z": 1800.0}, "level": 2, "name": None}],
            "min": {"x": 4140.0, "y": 0.0, "z": 1740.0}, "max": {"x": 4740.0, "y": 120.0, "z": 1860.0},
            "team": None, "players": [], "founder": None, "zone": None,
            "protect": {"on": False, "build": True, "kinds": ["door", "station", "altar", "container", "bed"], "transfer": True, "altar": True, "allowAdmins": True},
        }]
        self.objects = []
        self.powers = {}
        self.item_edits = []
        self.progression = {"levelCap": None, "skillPointsPerLevel": None, "skillCost": 1}
        self.deck_log = []

    # -------------------------------------------------------------------------------- helpers
    def note(self, what):
        self.deck_log.append(what)
        self.say("kiln-admin: " + what)

    def _name(self, req, key="name", max_len=48):
        v = req.get(key)
        if not isinstance(v, str) or not v.strip() or len(v.strip()) > max_len:
            raise _err(self._ma, f"{key}: 1 to {max_len} characters")
        return v.strip()

    def _num(self, req, key):
        v = req.get(key)
        if not isinstance(v, (int, float)) or isinstance(v, bool):
            raise _err(self._ma, f"{key} must be a number")
        return float(v)

    def spawner_view(self, s):
        place = next((p for p in self.places if p["name"] == s.get("place")), None)
        pos = place["pos"] if place else ({"x": s["x"], "y": s["y"], "z": s["z"]} if "x" in s else None)
        out = dict(s, pos=pos, status={"id": s["id"], "alive": s["count"] if s["enabled"] else 0, "active": False, "nextRespawnAt": None, "error": None})
        out.setdefault("place", None)
        return out

    def topic_data(self, topic):
        now = int(time.time() * 1000)
        if topic == "spawners":
            views = [self.spawner_view(s) for s in self.spawners]
            return {"at": now, "alive": sum(v["status"]["alive"] for v in views), "spawners": [v["status"] for v in views]}
        if topic == "raids":
            return {"at": now, "alive": sum(r["alive"] for r in self.raid_runs), "active": copy.deepcopy(self.raid_runs)}
        return None

    # -------------------------------------------------------------------------------- B3: places, spawners, groups, raids
    def op_places_list(self, _):
        return copy.deepcopy(self.places)

    def op_places_set(self, req):
        name = self._name(req)
        at = {"name": name, "pos": {"x": self._num(req, "x"), "y": self._num(req, "y"), "z": self._num(req, "z")}, "note": str(req.get("note") or "")[:256]}
        i = next((i for i, p in enumerate(self.places) if p["name"] == name), None)
        if i is None:
            if len(self.places) >= 128:
                raise _err(self._ma, "at most 128 places")
            self.places.append(at)
        else:
            self.places[i] = at
        self.note(f"place {name} saved by {req.get('by') or 'the panel'}")
        return self.op_places_list(req)

    def op_places_remove(self, req):
        name = self._name(req)
        if any(s.get("place") == name for s in self.spawners) or any(r.get("place") == name for r in self.raids):
            raise _err(self._ma, f"{name} is used by a spawner or a raid")
        self.places = [p for p in self.places if p["name"] != name]
        return self.op_places_list(req)

    def op_spawners_list(self, _):
        return [self.spawner_view(s) for s in self.spawners]

    def op_spawners_set(self, req):
        s = {k: req[k] for k in ("name", "what", "place", "x", "y", "z", "count", "level", "health", "damage", "respawnSeconds", "radius", "spread", "enabled") if k in req}
        s["name"] = self._name(req)
        if not isinstance(s.get("what"), str) or not s["what"]:
            raise _err(self._ma, "what: a creature")
        s.setdefault("place", None)
        for k, lo, hi in (("count", 1, 20), ("respawnSeconds", 10, 86400), ("radius", 32, 512)):
            if not isinstance(s.get(k), (int, float)) or not lo <= s[k] <= hi:
                raise _err(self._ma, f"{k}: {lo} to {hi}")
        s.setdefault("spread", 4)
        s.setdefault("enabled", True)
        s.setdefault("level", None), s.setdefault("health", None), s.setdefault("damage", None)
        sid = req.get("id") or f"sp{len(self.spawners) + 1}"
        s["id"] = sid
        i = next((i for i, x in enumerate(self.spawners) if x["id"] == sid), None)
        if i is None:
            self.spawners.append(s)
        else:
            self.spawners[i] = s
        self.note(f"spawner {s['name']} saved")
        return self.op_spawners_list(req)

    def op_spawners_remove(self, req):
        self.spawners = [s for s in self.spawners if s["id"] != req.get("id")]
        return self.op_spawners_list(req)

    def op_spawners_reset(self, req):
        return self.op_spawners_list(req)

    def op_groups_list(self, _):
        return copy.deepcopy(self.groups)

    def op_groups_set(self, req):
        name = self._name(req)
        lines = req.get("lines")
        if not isinstance(lines, list) or not 1 <= len(lines) <= 16:
            raise _err(self._ma, "lines: 1 to 16")
        g = {"name": name, "lines": lines, "size": sum(int(l.get("count", 1)) for l in lines)}
        i = next((i for i, x in enumerate(self.groups) if x["name"] == name), None)
        if i is None:
            self.groups.append(g)
        else:
            self.groups[i] = g
        return self.op_groups_list(req)

    def op_groups_remove(self, req):
        name = self._name(req)
        if any(r["group"] == name for r in self.raids):
            raise _err(self._ma, f"{name} is used by a raid")
        self.groups = [g for g in self.groups if g["name"] != name]
        return self.op_groups_list(req)

    def op_raids_list(self, _):
        return {"raids": copy.deepcopy(self.raids), "active": copy.deepcopy(self.raid_runs), "recent": []}

    def op_raids_set(self, req):
        r = {"id": req.get("id") or f"rd{len(self.raids) + 1}", "name": self._name(req), "group": self._name(req, "group"), "zone": req.get("zone"),
             "place": req.get("place"), "everyMinutes": req.get("everyMinutes"), "onlyWhenOccupied": bool(req.get("onlyWhenOccupied", True)),
             "warnSeconds": int(req.get("warnSeconds", 30)), "enabled": bool(req.get("enabled", False)), "nextAt": None, "waiting": False, "running": None}
        if not any(g["name"] == r["group"] for g in self.groups):
            raise _err(self._ma, f"no group {r['group']}")
        i = next((i for i, x in enumerate(self.raids) if x["id"] == r["id"]), None)
        if i is None:
            self.raids.append(r)
        else:
            self.raids[i] = r
        return self.op_raids_list(req)

    def op_raids_remove(self, req):
        self.raids = [r for r in self.raids if r["id"] != req.get("id")]
        return self.op_raids_list(req)

    def op_raid_launch(self, req):
        raid = next((r for r in self.raids if r["id"] == req.get("id")), None)
        group = raid["group"] if raid else req.get("group")
        if not any(g["name"] == group for g in self.groups):
            raise _err(self._ma, f"no group {group}")
        now = int(time.time() * 1000)
        run = {"run": f"run{len(self.raid_runs) + 1}", "raid": raid["id"] if raid else None, "name": raid["name"] if raid else group, "group": group,
               "target": (raid or {}).get("place") or req.get("place") or req.get("zone") or "?", "pos": {"x": 4300.0, "y": 61.0, "z": 1900.0},
               "phase": "warning", "startsAt": now + 30000, "endsAt": now + 900000, "alive": 0, "pending": 6, "total": 6, "killed": 0, "failed": 0,
               "error": None, "endReason": None, "endedAt": None}
        self.raid_runs.append(run)
        self.note(f"raid {run['name']} launched by {req.get('by') or 'the panel'}")
        return run

    def op_raid_stop(self, req):
        self.raid_runs = []
        return self.op_raids_list(req)

    # -------------------------------------------------------------------------------- B4: teams, PvP, bases, objects, chest labels
    def op_teams_list(self, _):
        return copy.deepcopy(self.teams)

    def op_teams_set(self, req):
        name = self._name(req)
        t = {"id": req.get("id") or f"t{len(self.teams) + 1}", "name": name, "color": req.get("color") or "#3e63dd", "friendlyFire": bool(req.get("friendlyFire", False)),
             "members": list(req.get("members") or []), "leaders": list(req.get("leaders") or []), "names": {}, "online": None, "createdBy": None}
        i = next((i for i, x in enumerate(self.teams) if x["id"] == t["id"]), None)
        if i is None:
            if len(self.teams) >= 32:
                raise _err(self._ma, "at most 32 teams")
            self.teams.append(t)
        else:
            t["names"] = self.teams[i]["names"]
            self.teams[i] = t
        self.note(f"team {name} saved by {req.get('by') or 'the panel'}")
        return self.op_teams_list(req)

    def op_teams_remove(self, req):
        self.teams = [t for t in self.teams if t["id"] != req.get("id")]
        for b in self.bases:
            if b["team"] == req.get("id"):
                b["team"] = None
        return self.op_teams_list(req)

    def op_teams_member(self, req):
        if "op" in req and "action" not in req:
            raise _err(self._ma, "action: add, remove, lead or unlead")
        t = next((t for t in self.teams if t["id"] == req.get("team")), None)
        if t is None:
            raise _err(self._ma, "no such team")
        sid, action = str(req.get("steamId")), req.get("action")
        if action == "add" and sid not in t["members"]:
            t["members"].append(sid)
        elif action == "remove":
            t["members"] = [m for m in t["members"] if m != sid]
            t["leaders"] = [m for m in t["leaders"] if m != sid]
        elif action == "lead" and sid in t["members"] and sid not in t["leaders"]:
            t["leaders"].append(sid)
        elif action == "unlead":
            t["leaders"] = [m for m in t["leaders"] if m != sid]
        elif action not in ("add", "remove", "lead", "unlead"):
            raise _err(self._ma, "action: add, remove, lead or unlead")
        return self.op_teams_list(req)

    def op_pvp_get(self, _):
        players = [{"entity": p["entity"], "steamId": p.get("steamId", ""), "name": p["name"], "team": None, "group": 0, "where": "open"} for p in self.deck_players()]
        return dict(self.pvp, available=True, reason=None, hostilePairs=0, players=players)

    def op_pvp_set(self, req):
        if req.get("mode") is not None:
            if req["mode"] not in ("off", "everywhere", "arenas"):
                raise _err(self._ma, "mode: off, everywhere or arenas")
            self.pvp["mode"] = req["mode"]
        if req.get("playersMayCreateTeams") is not None:
            self.pvp["playersMayCreateTeams"] = bool(req["playersMayCreateTeams"])
        self.note(f"pvp {self.pvp['mode']} by {req.get('by') or 'the panel'}")
        return self.op_pvp_get(req)

    # Kilnwarden's zone fields as Kiln.Admin 0.2.0-dev.32.1 has them (Ops.Gameplay.cs, Ops.ZoneEffects.cs): pvp "safe" |
    # "arena", kinds, base, the transfer and altar actions (since 0.2.0-dev.31.33), heal (1 to 25 percent of the maximum
    # health every 2 s) and calm (enemies leave the players inside alone). The kiln mock's zones_add knows only the
    # launcher's fields. On a zone that is there already EVERY key the request leaves out keeps what the zone had (null
    # clears; before 32.1 deny went back to the five defaults, owners to none and allowAdmins to true); a zone must refuse
    # an action, be a safe or PvP zone, heal or be calm.
    ZONE_ACTIONS = ["build", "break", "terraform", "interact", "loot", "craft", "spawn", "transfer", "altar"]
    ZONE_KINDS = ["container", "door", "station", "altar", "bed", "switch", "portal", "npc", "creature", "other"]
    ZONE_DEFAULT_DENY = ["build", "break", "terraform", "interact", "loot"]

    def op_gameplay_status(self, req):
        # the zone effects this Kiln.Admin has, and calm working (Combat.Shelter there)
        # and (0.2.0-dev.32.3) the zone shapes zones_add takes
        return {**super().op_gameplay_status(req), "zoneEffects": ["heal", "calm"], "calmActive": True, "calmReason": None, "zoneShapes": ["sphere", "box"]}

    @staticmethod
    def _zone_row(z):
        return {"kinds": None, "pvp": None, "base": None, "baseFound": None, "shape": "sphere", "min": None, "max": None, "size": None,
                **z, "heal": z.get("heal"), "calm": bool(z.get("calm")), "calmActive": bool(z.get("calm")), "calmReason": None}

    def op_zones_list(self, _):
        return [self._zone_row(z) for z in copy.deepcopy(self.zones)]

    def op_zones_add(self, req):
        ma = self._ma
        name = req.get("name").strip() if isinstance(req.get("name"), str) else ""
        if not name or len(name) > 64:
            raise _err(ma, "name required (up to 64 characters)")
        had = next((z for z in self.zones if z["name"].lower() == name.lower()), None)

        def kept(key):
            return had is not None and key not in req

        if isinstance(req.get("deny"), list):
            deny = list(req["deny"])
        else:
            deny = list(had.get("deny") or []) if kept("deny") else list(self.ZONE_DEFAULT_DENY)
        for a in deny:
            if a not in self.ZONE_ACTIONS:
                raise _err(ma, f"unknown action '{a}' ({', '.join(self.ZONE_ACTIONS)})")
        owners = list(had.get("owners") or []) if kept("owners") else [str(o) for o in (req.get("owners") or [])]
        for o in owners:
            if not str(o).isdigit() or int(o) <= 76561197960265728:
                raise _err(ma, "owners must be SteamID64s")
        allow = had.get("allowAdmins", True) if kept("allowAdmins") else req.get("allowAdmins", True) is not False
        kinds = had.get("kinds") if kept("kinds") else req.get("kinds")
        if kinds is not None and (not isinstance(kinds, list) or any(k not in self.ZONE_KINDS for k in kinds)):
            raise _err(ma, "kinds must be a list of " + ", ".join(self.ZONE_KINDS))
        pvp = (had.get("pvp") if kept("pvp") else req.get("pvp")) or None
        if pvp not in (None, "safe", "arena"):
            raise _err(ma, 'pvp must be "safe", "arena" or null')
        heal = had.get("heal") if kept("heal") else req.get("heal")
        if heal is not None and (isinstance(heal, bool) or not isinstance(heal, (int, float)) or not 1 <= heal <= 25):
            raise _err(ma, "heal must be a number from 1 to 25 (percent of the maximum health every 2 s), or null")
        calm = bool(had.get("calm")) if kept("calm") else req.get("calm") is True
        if not deny and pvp is None and heal is None and not calm:
            raise _err(ma, "a zone refuses at least one action, is a safe or arena zone, heals or is calm")
        base = (had.get("base") if kept("base") else req.get("base")) or None
        # the zone shapes (Kiln.Admin 0.2.0-dev.32.3): shape left out or null keeps the zone's (a new zone is a sphere); a
        # box is its centre and size {x, y, z} (each side 1 to 4000 m) and takes no radius but exactly the listed one
        shape = req.get("shape")
        if shape not in (None, "sphere", "box"):
            raise _err(ma, 'shape must be "sphere", "box" or null')
        if base and (shape == "sphere" or req.get("size") is not None):
            raise _err(ma, f"zone '{name}' follows a base: its shape and size are the base's box (send base: null to give it a shape of its own)")
        own = had if had and had.get("shape") == "box" and not had.get("base") else None
        box = not base and (shape == "box" or (shape is None and own is not None))
        z = {"name": name, "id": had["id"] if had else 100 + len(self.zones), "active": True, "deny": deny, "owners": owners,
             "allowAdmins": allow, "kinds": kinds, "pvp": pvp, "heal": heal, "calm": calm, "base": base}
        if base:
            b = next((b for b in self.bases if b["present"] and any(a["id"] == base for a in b["altars"])), None)
            if b is None:
                raise _err(ma, f"no base has the Flame Altar {base} now")
            mn, mx = b["min"], b["max"]
            z.update(pos={"x": (mn["x"] + mx["x"]) / 2, "y": mn["y"], "z": (mn["z"] + mx["z"]) / 2},
                     radius=((mx["x"] - mn["x"]) ** 2 + (mx["z"] - mn["z"]) ** 2) ** 0.5 / 2, shape="box", min=dict(mn), max=dict(mx), size={k: mx[k] - mn[k] for k in "xyz"}, baseFound=True)
        elif box:
            if req.get("radius") is not None and not (own and req["radius"] == own["radius"]):
                raise _err(ma, f"zone '{name}' is a box: its size is set per side (size {{x, y, z}}, in a newer Kilnwarden), not with radius"
                           if own else "a box has a size per side, not a radius: send size {x, y, z} and leave radius out")
            sz = req.get("size")
            ok = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and 1 <= v <= 4000
            if sz is not None and not (isinstance(sz, dict) and all(ok(sz.get(k)) for k in "xyz")):
                raise _err(ma, "size must be {x, y, z}, each 1 to 4000 metres (the full length of each side)")
            from_box = {k: had["max"][k] - had["min"][k] for k in "xyz"} if had and had.get("min") and had.get("max") else None
            size = dict(sz) if sz is not None else dict(own["size"]) if own else from_box
            if size is None:
                raise _err(ma, "a box zone needs size {x, y, z} (the full length of each side, 1 to 4000 metres)")
            # a base's box out of range: Kiln.Admin refuses it as a size out of range, with these words
            if not all(ok(v) for v in size.values()):
                raise _err(ma, "size must be {x, y, z}, each 1 to 4000 metres (send an explicit size when leaving this base)")
            pos = {k: (had["pos"][k] if kept(k) else self._num(req, k)) for k in "xyz"}
            z.update(pos=pos, size=size, radius=max(1.0, (size["x"] ** 2 + size["z"] ** 2) ** 0.5 / 2), shape="box",
                     min={k: pos[k] - size[k] / 2 for k in "xyz"}, max={k: pos[k] + size[k] / 2 for k in "xyz"}, baseFound=None)
        else:
            if req.get("size") is not None:
                raise _err(ma, 'size is for a box zone (shape "box")')
            # a centre or radius left out: the zone's
            radius = had["radius"] if kept("radius") else self._num(req, "radius")
            if not 1 <= radius <= 2000:
                raise _err(ma, "radius must be 1 to 2000 metres")
            z.update(pos={k: (had["pos"][k] if kept(k) else self._num(req, k)) for k in "xyz"}, radius=radius, shape="sphere", min=None, max=None, size=None, baseFound=None)
        self.zones = [x for x in self.zones if x["name"].lower() != name.lower()] + [z]
        self.note(f"zone '{name}' set: deny {','.join(deny) or '-'}" + (f", pvp {pvp}" if pvp else "") + (f", heals {heal:g}%" if heal else "") + (", calm" if calm else ""))
        return self.op_zones_list({})

    def op_bases_list(self, _):
        return copy.deepcopy(self.bases)

    def op_bases_set(self, req):
        b = next((b for b in self.bases if b["key"] == req.get("altar")), None)
        if b is None:
            raise _err(self._ma, "no such base")
        if "team" in req:
            b["team"] = req["team"] or None
        if "players" in req:
            b["players"] = list(req["players"] or [])
        if isinstance(req.get("protect"), dict):
            b["protect"].update(req["protect"])
        self.note(f"base {b['name']} protection {'on' if b['protect']['on'] else 'off'}")
        return self.op_bases_list(req)

    def op_objects_list(self, _):
        return copy.deepcopy(self.objects)

    def op_objects_protect(self, req):
        o = {"id": req.get("id") or f"ob{len(self.objects) + 1}", "template": req.get("template") or "chest", "templateName": "Chest", "pos": {"x": req.get("x", 0.0), "y": req.get("y", 0.0), "z": req.get("z", 0.0)},
             "entity": req.get("entity"), "protection": 1, "deny": req.get("deny") or ["interact", "loot", "transfer", "break"], "team": req.get("team"),
             "players": list(req.get("players") or []), "slots": req.get("slots"), "label": req.get("label") or "", "allowAdmins": bool(req.get("allowAdmins", True)), "missingSince": None}
        self.objects.append(o)
        return self.op_objects_list(req)

    def op_objects_remove(self, req):
        self.objects = [o for o in self.objects if o["id"] != req.get("id")]
        return self.op_objects_list(req)

    def op_chest_label(self, req):
        return {"entity": int(self._num(req, "entity")), "label": str(req.get("label") or "")[:64]}

    # -------------------------------------------------------------------------------- B5: powers, item edits, progression rules
    def powers_of(self, entity):
        p = next((p for p in self.deck_players() if p["entity"] == entity), None)
        if p is None:
            raise _err(self._ma, "That player is no longer in the world.")
        base = self.powers.get(entity, {})
        return p, {"god": False, "stamina": False, "mana": False, "noFall": False, "aura": False, **base}

    def op_powers_get(self, req):
        p, f = self.powers_of(int(self._num(req, "entity")))
        return {"entity": p["entity"], "name": p["name"], **f}

    def op_powers_set(self, req):
        p, f = self.powers_of(int(self._num(req, "entity")))
        for k in ("god", "stamina", "mana", "noFall", "aura"):
            if k in req:
                f[k] = bool(req[k])
        self.powers[p["entity"]] = f
        self.note(f"powers of {p['name']}: {', '.join(k for k, v in f.items() if v) or 'none'}")
        return {"entity": p["entity"], "name": p["name"], **f}

    def op_item_edit_fields(self, _):
        return copy.deepcopy(ITEM_FIELDS)

    def op_item_edits_list(self, _):
        return copy.deepcopy(self.item_edits)

    def op_item_edits_set(self, req):
        field = next((f for f in ITEM_FIELDS if f["field"] == req.get("field")), None)
        if field is None or not isinstance(req.get("item"), str) or not req["item"].strip():
            raise _err(self._ma, "item and field are needed")
        self.item_edits = [e for e in self.item_edits if not (e["item"] == req["item"] and e["field"] == req["field"])]
        self.item_edits.append({"item": req["item"], "field": req["field"], "value": req.get("value"), "applies": field["applies"]})
        self.note(f"item edit {req['item']}.{req['field']} saved by {req.get('by') or 'the panel'}")
        return {"applies": field["applies"], "live": {"applied": field["applies"] == "now"} if field["applies"] == "now" else None, "edits": copy.deepcopy(self.item_edits)}

    def op_item_edits_remove(self, req):
        self.item_edits = [e for e in self.item_edits if not (e["item"] == req.get("item") and e["field"] == req.get("field"))]
        return {"applies": "restart", "live": None, "untilRestart": True, "edits": copy.deepcopy(self.item_edits)}

    def op_progression_rules_get(self, _):
        return dict(self.progression, running={"levelCap": 40, "skillPointsPerLevel": 1}, skillCostNote="")

    def op_progression_rules_set(self, req):
        for k in ("levelCap", "skillPointsPerLevel", "skillCost"):
            if k in req:
                self.progression[k] = req[k]
        self.note(f"progression rules saved by {req.get('by') or 'the panel'}")
        return self.op_progression_rules_get(req)
