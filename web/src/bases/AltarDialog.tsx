// (0.2.6, AlphaNovaLight) Place a Flame Altar at a spot on the map, for a player, a team, the owners of another base, or
// nobody. The panel checks the spot first (/api/bases/altars/spot; 0.2.7: the game's own checks through Kiln, without
// placing: the ground, the world's altars and the limit its Flame level sets, a no-build zone, and the bases the new
// one's build area would reach, which the game makes one base with it), places it (POST /api/bases/altars: asked again,
// audited) and offers to take it back for a few minutes. Where it goes and which way it faces are under Advanced.
import { useAdminQuery, useHasOp, type AdminPlayer } from "@kiln/admin-ui";
import { useQuery } from "@tanstack/react-query";
import { Castle, Flame, User, Users, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { isApiError } from "../api/http";
import { SERVER_ID } from "../api/kapSocket";
import { api } from "../app/context";
import { usePlayerActivity } from "../pages/playerActivityHost";
import { Banner, Button, Modal, errorText } from "../ui/kit";
import { SegmentedControl, StepperControl } from "../ui/pick";
import { ownerBody, playerChoices, type Owner, type Spot } from "./model";

/** A base the new altar's build area would reach: the game makes them one base. */
export interface Touch {
  base: string;
  name: string;
  /** it has an owner: the new altar keeps it */
  owned: boolean;
}

export interface SpotAnswer {
  /** the ground's height there (Kiln's world_ground), or null (then groundReason) */
  ground: number | null;
  groundReason?: string | null;
  pending?: string | null;
  count: number;
  limit: number | null;
  flameLevel: number | null;
  gameMax: number;
  /** the game's refusal for this spot (no_build, outside, water, limit, game_limit, unloaded, no_ground) and its words */
  refusal: string | null;
  reason: string | null;
  touches: Touch[];
  newBaseHalf?: number;
  near: { name: string; metres: number }[];
  /** what Kiln does not check that the game checks for a player (slope, Shroud, a player's own limits), in words */
  uncheckedNote?: string | null;
  problems: string[];
}

export interface Placed {
  entity: number | null;
  id: string | null;
  base: string | null;
  pos: { x: number; y: number; z: number };
  heightFrom: "ground" | "given";
  owner: { kind: string; player?: string | null; team?: string | null; base?: string | null } | null;
  ownerSet: boolean | null;
  ownerError?: string;
  /** the base it joined (the game made them one), or null */
  joined?: string | null;
  count: number;
  limit: number | null;
  undoMinutes: number;
}


interface TeamRow { id: string; name: string; color?: string | null; members?: string[] }
interface BaseRow { key: string; name?: string | null; team?: string | null; players?: string[]; present?: boolean; altars?: { pos?: { x: number; z: number } }[] }

const FACING = [{ value: "0", label: "North" }, { value: "90", label: "East" }, { value: "180", label: "South" }, { value: "270", label: "West" }] as const;
// as the map writes a spot (whole metres, no grouping): the same numbers the admin saw in its menu
const fmt = (n: number) => String(Math.round(n));
/** Where a base's first altar stands, as the map writes a spot, or null. */
const baseWhere = (b: BaseRow) => {
  const at = b.altars?.find((a) => a.pos)?.pos;
  return at ? `X ${fmt(at.x)} · Z ${fmt(at.z)}` : null;
};
/** A base as players tell it apart, short enough for its tile: its name, else where it stands (bases have no name until
 *  one is given; the castle on the tile says it is a base). */
const baseName = (b: BaseRow) => b.name || baseWhere(b) || "A base";
/** The same for a sentence: "the owners of …". */
const baseInWords = (b: BaseRow) => b.name || (baseWhere(b) ? `the base at ${baseWhere(b)}` : "that base");

const spotUrl = (spot: Spot, y?: number) =>
  `/api/bases/altars/spot?x=${encodeURIComponent(spot.x)}&z=${encodeURIComponent(spot.z)}${y === undefined ? "" : `&y=${encodeURIComponent(y)}`}`;

/** <value> once it has stayed the same for <ms> (a height being stepped is checked once it settles). */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export function AltarDialog({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const nav = useNavigate();
  const [height, setHeight] = useState<number | null>(null);
  const checkedHeight = useSettled(height, 500);
  // the spot as it is (the ground found by Kiln), and again at the admin's own height once one is given
  const first = useQuery({ queryKey: ["kw", "altar-spot", spot.x, spot.z], queryFn: () => api.get<SpotAnswer>(spotUrl(spot)), retry: 0, staleTime: 0 });
  const atHeight = useQuery({
    queryKey: ["kw", "altar-spot", spot.x, spot.z, checkedHeight],
    queryFn: () => api.get<SpotAnswer>(spotUrl(spot, checkedHeight!)),
    enabled: checkedHeight !== null, retry: 0, staleTime: 0,
  });
  const check = height !== null ? atHeight : first;
  const players = useAdminQuery<AdminPlayer[]>("players", {}, { serverId: SERVER_ID, staleTime: 15_000 });
  const known = usePlayerActivity();
  const hasTeams = useHasOp(SERVER_ID, "teams_list");
  const teams = useAdminQuery<TeamRow[]>("teams_list", {}, { serverId: SERVER_ID, enabled: hasTeams, staleTime: 30_000 });
  const bases = useAdminQuery<BaseRow[]>("bases_list", {}, { serverId: SERVER_ID, staleTime: 30_000 });
  const people = useMemo(() => playerChoices(players.data, known), [players.data, known]);
  const [owner, setOwner] = useState<Owner>({ kind: "none" });
  const [pastLimit, setPastLimit] = useState(false);
  const [join, setJoin] = useState(false);
  const [facing, setFacing] = useState<string>("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [undone, setUndone] = useState(false);

  // while a new height settles, the last answer stays (no flicker); the Place button waits for the answer at that height
  const s = height !== null && checkedHeight !== height ? undefined : check.data;
  const shown = s ?? (height !== null ? atHeight.data ?? first.data : first.data);
  const ground = first.data?.ground ?? null;
  const refusal = s?.refusal ?? null;
  const atLimit = refusal === "limit" || (!!s && s.limit !== null && s.count >= s.limit);
  const full = refusal === "game_limit";
  const needsHeight = !!first.data && ground === null && height === null;
  const touches = s?.touches ?? [];
  const joins = touches.length === 1 ? touches[0] : null;
  // joining a base keeps its owners: an owner of the new altar's own only where that base has none
  const ownerLocked = !!joins && joins.owned;
  const blocked = !s || !!s.pending || full || touches.length > 1 || (!!joins && !join) || (refusal !== null && refusal !== "limit" && !(refusal === "no_ground" && height !== null))
    || (atLimit && !pastLimit) || needsHeight;
  useEffect(() => {
    if (ownerLocked) setOwner({ kind: "none" });
  }, [ownerLocked]);

  const place = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { x: spot.x, z: spot.z, yaw: Number(facing), owner: ownerBody(owner), pastLimit, join: !!joins && join };
      if (height !== null) body.y = height;
      setPlaced(await api.post<Placed>("/api/bases/altars", body));
    } catch (e) {
      setError(isApiError(e) && e.code === "reauth_required" ? "Confirm your identity in the dialog, then press Place again. Nothing was placed." : errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (!placed?.entity) return;
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/bases/altars/${placed.entity}`);
      setUndone(true);
    } catch (e) {
      setError(isApiError(e) && e.code === "reauth_required" ? "Confirm your identity in the dialog, then press Undo again." : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (placed) {
    const whose = placed.joined ? `as part of ${placed.joined}` : placed.ownerSet === false ? "with its owner not confirmed" : owner.kind === "none" ? "with no owner yet" : `for ${owner.name}`;
    return (
      <Modal title={undone ? "Altar taken back" : "Flame Altar placed"} onClose={onClose} footer={
        <>
          {!undone && placed.entity !== null && placed.undoMinutes > 0 && <Button kind="ghost" busy={busy} onClick={() => void undo()}>Undo</Button>}
          {!undone && <Button onClick={() => { onClose(); nav(`/servers/${SERVER_ID}/admin/bases`); }}>Open Bases</Button>}
          <Button kind="primary" onClick={onClose}>Done</Button>
        </>
      }>
        <div className="kw-altar-done" aria-live="polite">
          <span className="kw-altar-flame" aria-hidden><Flame size={34} /></span>
          {undone
            ? <p>The altar at X {fmt(placed.pos.x)} · Z {fmt(placed.pos.z)} is gone again.</p>
            : <>
                <p>At X {fmt(placed.pos.x)} · Z {fmt(placed.pos.z)}, {placed.heightFrom === "ground" ? "on the ground" : "at the height you gave"} ({fmt(placed.pos.y)} m), {whose}.</p>
                {placed.ownerSet === false && <Banner tone="warn" title="The owner is not set">{placed.ownerError ?? "Set it on the Bases page."}</Banner>}
                <p className="k-muted">This world now has {placed.count} {placed.count === 1 ? "altar" : "altars"}{placed.limit !== null ? ` (its Flame level allows ${placed.limit})` : ""}.{placed.undoMinutes > 0 ? ` Undo works for ${placed.undoMinutes} minutes.` : " Check Bases before placing another."}</p>
              </>}
          {error && <Banner tone="err" title={error} />}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Place a Flame Altar" onClose={onClose} footer={
      <>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={blocked} onClick={() => void place()}>Place altar</Button>
      </>
    }>
      <div className="kw-altar">
        <p className="kw-altar-where">
          <b>X {fmt(spot.x)} · Z {fmt(spot.z)}</b>
          <span className="k-muted">
            {first.isLoading || (height !== null && !s) ? " · checking the spot…" : height !== null ? ` · at ${fmt(height)} m (yours)` : ground !== null ? ` · on the ground, ${fmt(ground)} m` : s ? " · the ground is not known here" : ""}
          </span>
        </p>
        {check.isError && <Banner tone="err" title="The spot could not be checked">{errorText(check.error)}</Banner>}
        {shown?.pending && <Banner tone="warn" title="An altar change needs checking">
          <p>{shown.pending}</p>
          <Button size="s" onClick={() => { onClose(); nav(`/servers/${SERVER_ID}/admin/bases`); }}>Open Bases</Button>
          <Button size="s" busy={busy} onClick={() => {
            setBusy(true); setError(null);
            void api.del("/api/bases/altars/pending").then(() => Promise.all([first.refetch(), height !== null && atHeight.refetch()])).catch((e) => setError(errorText(e))).finally(() => setBusy(false));
          }}>I've checked Bases — dismiss notice</Button>
        </Banner>}
        {refusal && refusal !== "limit" && refusal !== "game_limit" && !(refusal === "no_ground" && height === null) && (
          <Banner tone="err" title="The game would not place it here">{s!.reason}</Banner>
        )}
        {full && <Banner tone="err" title="No room for another base">{s!.reason ?? `The game keeps at most ${s!.gameMax} bases.`}</Banner>}
        {!full && atLimit && (
          <Banner tone="warn" title={`${s!.count} of ${s!.limit} altars`}>
            This world's Flame level allows {s!.limit}.
            <label className="kw-altar-past"><input type="checkbox" checked={pastLimit} onChange={(e) => setPastLimit(e.target.checked)} /> Place one more anyway</label>
          </Banner>
        )}
        {touches.length > 1 && (
          <Banner tone="err" title={`Reaches ${touches.length} bases`}>
            Its build area would reach {touches.map((t) => t.name).join(", ")}: the game would make them all one base. Pick a spot that reaches one base at most.
          </Banner>
        )}
        {joins && (
          <Banner tone="warn" title={`Joins ${joins.name}`}>
            Its build area would reach {joins.name}{joins.owned ? ", which has an owner" : ""}: the game makes the two one base{joins.owned ? ", and the new altar keeps that base's owners" : ""}.
            <label className="kw-altar-join"><input type="checkbox" checked={join} onChange={(e) => setJoin(e.target.checked)} /> Join {joins.name}</label>
          </Banner>
        )}
        {s && touches.length === 0 && s.near.length > 0 && (
          <Banner tone="info" title={`${s.near[0].metres} m from ${s.near[0].name}`}>Close to another base: the build areas don't touch, but there is little room between them.</Banner>
        )}
        {needsHeight && <Banner tone="warn" title="The ground is not known here">{first.data?.groundReason ? `${first.data.groundReason[0].toUpperCase()}${first.data.groundReason.slice(1)}. ` : ""}Give a height under Advanced.</Banner>}

        <div className="kw-altar-label" id="kw-altar-owner">Whose is it?</div>
        {ownerLocked
          ? <p className="k-muted">The owners of {joins!.name}: an altar that joins a base keeps its owners.</p>
          : <div className="kw-altar-owners" role="radiogroup" aria-labelledby="kw-altar-owner">
          <OwnerTile on={owner.kind === "none"} icon={<X size={22} />} name="Nobody yet" sub="Set it later on Bases" onPick={() => setOwner({ kind: "none" })} />
          {people.map((p) => (
            <OwnerTile key={p.id} on={owner.kind === "player" && owner.id === p.id} icon={<User size={22} />} name={p.name} sub={p.online ? "Online" : "Player"} online={p.online}
              onPick={() => setOwner({ kind: "player", id: p.id, name: p.name })} />
          ))}
          {(teams.data ?? []).map((tm) => (
            <OwnerTile key={`t-${tm.id}`} on={owner.kind === "team" && owner.id === tm.id} icon={<Users size={22} />} name={tm.name} sub="Team" color={tm.color ?? undefined}
              onPick={() => setOwner({ kind: "team", id: tm.id, name: tm.name })} />
          ))}
          {(bases.data ?? []).filter((b) => b.present !== false && (b.team || b.players?.length)).map((b) => (
            <OwnerTile key={`b-${b.key}`} on={owner.kind === "base" && owner.id === b.key} icon={<Castle size={22} />} name={baseName(b)} sub="Same owners as this base"
              onPick={() => setOwner({ kind: "base", id: b.key, name: `the owners of ${baseInWords(b)}` })} />
          ))}
        </div>}

        <details className="kw-adv">
          <summary>Advanced</summary>
          <div className="kw-altar-adv">
            <span className="kw-altar-label" id="kw-altar-height">Height</span>
            {height === null
              ? <Button size="s" onClick={() => setHeight(Math.round(ground ?? spot.h ?? 100))}>{ground !== null ? "On the ground · change" : "Set a height"}</Button>
              : <>
                  <StepperControl value={height} onChange={setHeight} min={-500} max={5000} step={1} unit="m" width="s" labelledBy="kw-altar-height" />
                  {ground !== null && <Button size="s" kind="ghost" onClick={() => setHeight(null)}>Back to the ground</Button>}
                </>}
            <span className="kw-altar-label" id="kw-altar-facing">Facing</span>
            <SegmentedControl value={facing} onChange={setFacing} options={FACING.map((f) => ({ value: f.value, label: f.label }))} size="s" labelledBy="kw-altar-facing" />
          </div>
        </details>
        {shown?.uncheckedNote && <p className="k-muted kw-altar-unchecked">{shown.uncheckedNote}</p>}
        <div aria-live="polite">{error && <Banner tone="err" title={error} />}</div>
      </div>
    </Modal>
  );
}

function OwnerTile({ on, icon, name, sub, onPick, online, color }: { on: boolean; icon: ReactNode; name: string; sub: string; onPick: () => void; online?: boolean; color?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={"kw-owner" + (on ? " on" : "") + (online ? " online" : "")} onClick={onPick} title={name}>
      <span className="kw-owner-icon" aria-hidden style={color ? { color } : undefined}>{icon}</span>
      <span className="kw-owner-name">{name}</span>
      <span className="kw-owner-sub">{sub}</span>
    </button>
  );
}
