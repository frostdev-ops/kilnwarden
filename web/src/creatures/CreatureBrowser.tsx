// (0.2.6, AlphaNovaLight) The creature browser: every creature the server knows (Kiln.Admin's creature_catalog, the whole
// list, not the picker's first 60) as a grid of pictures, with a search and a row of kinds; the chosen one large, with its
// level and, under Details, the game's own numbers for it (template_fields). Where the form has level, health and damage,
// a row of tiers (the server's named presets, /api/spawners/tiers) and a level; the tiers are changed under Advanced.
// "Use this creature" hands the choice back to the page's own picker (the admin pages' Browse button, AdminHost
// .creatureBrowse; seams/api.ts). Pictures: Kiln's asset API, the same as the admin pages' pickers
// (AdminHost.creatureIconsRoot); without them, a glyph of the creature's kind. 0.2.7: the creature's health and a hit's
// damage in numbers at the chosen level, with each tier's factors on top (Kiln.Admin's creature_stats).
import { useAdminCaller, useAdminQuery, useHasOp } from "@kiln/admin-ui";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Crown, PawPrint, Search, Skull, Swords, User } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { hostCreatureIconsRoot } from "../api/gameArt";
import { SERVER_ID } from "../api/kapSocket";
import { Button, Modal, Pill, errorText } from "../ui/kit";
import { StepperControl } from "../ui/pick";
import { useTiers } from "./api";
import {
  KIND_LABEL, KIND_ONE, filterCreatures, kindCounts, kindOf, levelText, nameOf, pct, portraitUrl, statsFrom, statsLevel, strengthText, tierValues,
  times, uniqueRows, type CreatureRow, type KindFilter, type StatsAnswer, type TemplateField, type Tier,
} from "./model";
import { TierEditor } from "./TierEditor";

export interface Choice {
  creature: CreatureRow;
  /** what the form's level, health and damage get (only where the form has them) */
  values: { level: number | null; health: number | null; damage: number | null } | null;
  tier: Tier | null;
}

const FILTERS: KindFilter[] = ["all", "enemy", "wildlife", "animal", "villager", "boss", "other"];
const FILTER_LABEL: Record<KindFilter, string> = { all: "All", boss: "Bosses", ...KIND_LABEL };

/** A creature's picture, or its kind's glyph where there is none (no pictures on this panel, or none for this one). */
export function Portrait({ c, size, className }: { c: CreatureRow; size: 64 | 128 | 256; className?: string }) {
  const url = portraitUrl(hostCreatureIconsRoot(), c.name, size);
  const [failed, setFailed] = useState<string | null>(null);
  const kind = kindOf(c);
  const Glyph = c.boss ? Skull : kind === "villager" ? User : kind === "enemy" ? Swords : PawPrint;
  return (
    <span className={["kw-cb-pic", className, c.boss && "boss"].filter(Boolean).join(" ")} data-kind={kind} aria-hidden>
      {url && failed !== url
        ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(url)} />
        : <Glyph size={size === 256 ? 64 : size === 128 ? 34 : 22} strokeWidth={1.6} />}
    </span>
  );
}

export function CreatureBrowser({ current, presets, onChoose, onClose }: {
  /** the picker's creature now (a template name or GUID), shown first */
  current?: string;
  /** the form has level, health and damage: offer the tiers */
  presets: boolean;
  onChoose: (c: Choice) => void;
  onClose: () => void;
}) {
  const has = useHasOp(SERVER_ID, "creature_catalog");
  const cat = useAdminQuery<CreatureRow[]>("creature_catalog", {}, { serverId: SERVER_ID, enabled: has, staleTime: 60_000 });
  const rows = useMemo(() => uniqueRows(cat.data ?? []), [cat.data]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const counts = useMemo(() => kindCounts(rows), [rows]);
  const shown = useMemo(() => filterCreatures(rows, { query, kind }), [rows, query, kind]);
  const [picked, setPicked] = useState<CreatureRow | null>(null);
  // the phone shows one thing at a time: the grid, then the chosen creature
  const [step, setStep] = useState<"grid" | "one">("grid");
  const [tierId, setTierId] = useState<string>("");
  const [level, setLevel] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const tiers = useTiers(presets);
  const tierList = tiers.data?.tiers ?? [];
  const tier = tierList.find((t) => t.id === tierId) ?? null;

  // the picker's creature first, once the catalog is in
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !rows.length) return;
    started.current = true;
    const now = current?.trim().toLowerCase();
    // the picker shows the name players see; its value is the template's name or GUID
    const hit = now ? rows.find((r) => r.name.toLowerCase() === now || r.guid.toLowerCase() === now) ?? rows.find((r) => nameOf(r).name.toLowerCase() === now) : undefined;
    if (hit) setPicked(hit);
  }, [rows, current]);

  const choose = (c: CreatureRow) => { setPicked(c); setStep("one"); };
  const use = () => {
    if (!picked) return;
    onChoose({ creature: picked, tier, values: presets ? tierValues(tier, level) : null });
  };

  const empty = !cat.isLoading && !cat.isError && has && rows.length === 0;
  return (
    <Modal title="Choose a creature" onClose={onClose} wide footer={
      <>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" onClick={use} disabled={!picked}>{picked ? `Use ${nameOf(picked).name}` : "Use this creature"}</Button>
      </>
    }>
      <div className={"kw-cb" + (step === "one" && picked ? " kw-cb-one" : "")}>
        <div className="kw-cb-list">
          <label className="kw-cb-search">
            <Search size={17} aria-hidden />
            <input className="k-input" type="search" placeholder="Search by name" aria-label="Search creatures" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </label>
          <div className="kw-chips kw-cb-kinds" role="radiogroup" aria-label="Kind">
            {FILTERS.filter((f) => f === "all" || counts[f] > 0).map((f) => (
              <button key={f} type="button" role="radio" aria-checked={kind === f} className={"kw-chip kw-chip-s" + (kind === f ? " on" : "")} onClick={() => setKind(f)}>
                {f === "boss" && <Crown size={14} aria-hidden />}{FILTER_LABEL[f]} <span className="kw-cb-n">{counts[f]}</span>
              </button>
            ))}
          </div>
          {!has && <p className="k-muted">This server's Kiln has no creature list (Kiln 0.2.0-dev.31.35 or later has one).</p>}
          {cat.isLoading && <p className="k-muted" role="status">Loading the creatures…</p>}
          {cat.isError && <p className="k-err" role="alert">The creature list did not load: {errorText(cat.error)}</p>}
          {empty && <p className="k-muted">The server lists no creatures yet.</p>}
          {rows.length > 0 && (
            <>
              <p className="kw-cb-count k-muted" aria-live="polite">{shown.length === rows.length ? `${rows.length} creatures` : `${shown.length} of ${rows.length}`}</p>
              <div className="kw-cb-grid" role="listbox" aria-label="Creatures">
                {shown.map((c) => {
                  const n = nameOf(c);
                  const on = picked?.name === c.name;
                  return (
                    <button key={c.name} type="button" role="option" aria-selected={on} className={"kw-cb-tile" + (on ? " on" : "")} title={c.name}
                      onClick={() => choose(c)} onDoubleClick={() => { setPicked(c); onChoose({ creature: c, tier, values: presets ? tierValues(tier, level) : null }); }}>
                      <Portrait c={c} size={128} />
                      <span className={"kw-cb-name" + (n.guess ? " guess" : "")}>{n.name}</span>
                      <span className="kw-cb-sub">{levelText(c) ?? KIND_ONE[kindOf(c)]}</span>
                    </button>
                  );
                })}
              </div>
              {!shown.length && <p className="k-muted">No creature matches. Try another word or kind.</p>}
            </>
          )}
        </div>
        <div className="kw-cb-one-pane">
          {picked
            ? <One c={picked} presets={presets} tiers={tierList} tierId={tierId} setTierId={setTierId} level={level} setLevel={setLevel}
                canEdit={!!tiers.data?.canEdit} onEdit={() => setEditing(true)} onBack={() => setStep("grid")} />
            : <p className="k-muted kw-cb-hint">Pick a creature to see it here.</p>}
        </div>
      </div>
      {editing && tiers.data && <TierEditor answer={tiers.data} onClose={() => setEditing(false)} />}
    </Modal>
  );
}

/** The game's health and a hit's damage for <c> at <level>, for one player (creature_stats); undefined while unknown or
 *  where this server's Kiln cannot say (no creature_stats, a creature it has no numbers for). */
function useCreatureStats(c: CreatureRow, level: number): StatsAnswer | undefined {
  const has = useHasOp(SERVER_ID, "creature_stats");
  const call = useAdminCaller(SERVER_ID);
  const q = useQuery({
    queryKey: ["kw", "creature-numbers", c.name, level],
    enabled: has,
    staleTime: 5 * 60_000,
    retry: 0,
    queryFn: () => call<StatsAnswer>("creature_stats", { template: c.name, level, players: 1 }),
  });
  return q.data;
}

/** A tier's numbers on its button: the creature's at the tier's level (or the one chosen), times the tier's factors. */
function TierNumbers({ c, level, tier }: { c: CreatureRow; level: number; tier: Tier | null }) {
  const text = strengthText(useCreatureStats(c, level), tier);
  return text ? <span className="kw-cb-tier-n">{text}</span> : null;
}

function One({ c, presets, tiers, tierId, setTierId, level, setLevel, canEdit, onEdit, onBack }: {
  c: CreatureRow; presets: boolean; tiers: Tier[]; tierId: string; setTierId: (id: string) => void; level: number | null; setLevel: (l: number | null) => void;
  canEdit: boolean; onEdit: () => void; onBack: () => void;
}) {
  const n = nameOf(c);
  const kind = kindOf(c);
  const tier = tiers.find((t) => t.id === tierId) ?? null;
  const asked = statsLevel(level, presets ? tier : null, c);
  const stats = useCreatureStats(c, asked);
  const strength = strengthText(stats, presets ? tier : null);
  return (
    <div className="kw-cb-detail">
      <button type="button" className="k-btn k-btn-ghost k-btn-s kw-cb-back" onClick={onBack}><ArrowLeft size={16} aria-hidden /> All creatures</button>
      <div className="kw-cb-hero">
        <Portrait c={c} size={256} className="big" />
        <div className="kw-cb-who">
          <h3 className={n.guess ? "guess" : undefined}>{n.name}</h3>
          <div className="kw-cb-tags">
            <Pill tone="idle">{KIND_ONE[kind]}</Pill>
            {levelText(c) && <Pill tone="info">{levelText(c)}</Pill>}
            {c.boss && <Pill tone="ember">Boss</Pill>}
            {c.runtime && <Pill tone="gold">From a mod</Pill>}
          </div>
          {strength && (
            <p className="kw-cb-strength-now" aria-live="polite">
              <b>{strength}</b>
              <span className="k-muted"> at level {stats!.level}{presets && tier ? `, ${tier.name}` : ""}, for one player</span>
            </p>
          )}
        </div>
      </div>
      {presets && (
        <div className="kw-cb-strength">
          <div className="kw-cb-label" id="kw-cb-tiers">Strength</div>
          <div className="kw-cb-tiers" role="radiogroup" aria-labelledby="kw-cb-tiers">
            <button type="button" role="radio" aria-checked={tierId === ""} className={"kw-cb-tier" + (tierId === "" ? " on" : "")} onClick={() => setTierId("")}>
              <b>As the game has it</b><span>Health ×1 · Damage ×1</span>
              <TierNumbers c={c} level={statsLevel(level, null, c)} tier={null} />
            </button>
            {tiers.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={tierId === t.id} className={"kw-cb-tier" + (tierId === t.id ? " on" : "")} onClick={() => setTierId(t.id)}>
                <b>{t.name}</b><span>Health {times(t.health)} · Damage {times(t.damage)}{t.level ? ` · Level ${t.level}` : ""}</span>
                <TierNumbers c={c} level={statsLevel(level, t, c)} tier={t} />
              </button>
            ))}
          </div>
          <div className="kw-cb-level">
            <span className="kw-cb-label" id="kw-cb-level">Level</span>
            {level === null
              ? <Button size="s" onClick={() => setLevel(c.level ?? 10)}>{tiers.find((t) => t.id === tierId)?.level ? "The tier's" : "The creature's own"} · change</Button>
              : <>
                  <StepperControl value={level} onChange={(v) => setLevel(v)} min={1} step={1} width="s" labelledBy="kw-cb-level" />
                  <Button size="s" kind="ghost" onClick={() => setLevel(null)}>Back to {tiers.find((t) => t.id === tierId)?.level ? "the tier's" : "its own"}</Button>
                </>}
          </div>
          {stats && stats.level < asked && (
            <p className="k-muted kw-cb-note">This creature goes up to level {stats.level}: the game keeps it there, so a higher level makes it no stronger.</p>
          )}
        </div>
      )}
      <details className="kw-adv kw-cb-details">
        <summary>Details</summary>
        <Stats c={c} numbers={stats} />
      </details>
      {presets && canEdit && (
        <details className="kw-adv">
          <summary>Advanced</summary>
          <div className="kw-adv-body"><Button size="s" onClick={onEdit}>Edit tiers…</Button></div>
        </details>
      )}
    </div>
  );
}

/** The game's own numbers for this creature, from its template (asked when Details opens). */
function Stats({ c, numbers }: { c: CreatureRow; numbers: StatsAnswer | undefined }) {
  const has = useHasOp(SERVER_ID, "template_fields");
  const call = useAdminCaller(SERVER_ID);
  const q = useQuery({
    queryKey: ["kw", "creature-stats", c.name],
    enabled: has,
    staleTime: 5 * 60_000,
    retry: 0,
    queryFn: async () => {
      const ask = (prefix: string) => call<TemplateField[]>("template_fields", { entry: c.name, prefix }).catch(() => [] as TemplateField[]);
      const [scaling, damage] = await Promise.all([ask("EnemyScaling"), ask("DamageMod")]);
      return statsFrom([...scaling, ...damage]);
    },
  });
  const s = q.data;
  return (
    <>
    <dl className="kw-cb-stats">
      <dt>Level</dt><dd>{levelText(c)?.replace("Level ", "") ?? "Set by where it spawns"}</dd>
      {numbers && numbers.health !== null && (
        <><dt>At level {numbers.level}</dt><dd>{strengthText(numbers)}, for one player, before any tier</dd></>
      )}
      <dt>Faction</dt><dd>{c.faction || "—"}</dd>
      {!has && <><dt>Health and damage</dt><dd>Your role cannot read the game's data (Game data), so these are not shown.</dd></>}
      {has && q.isLoading && <><dt>Health and damage</dt><dd>Reading the game's data…</dd></>}
      {has && s && (
        <>
          <dt>Damage</dt><dd>{s.damage !== undefined ? `${times(s.damage)} of a usual creature of its level` : "Not in the game's data"}</dd>
          <dt>Health</dt><dd>{s.healthPerLevel !== undefined ? `${pct(s.healthPerLevel)} for each level` : "Not in the game's data"}</dd>
          {(s.playerHealth !== undefined || s.playerDamage !== undefined) && (
            <><dt>Each extra player</dt><dd>{[s.playerHealth !== undefined && `health ${pct(s.playerHealth)}`, s.playerDamage !== undefined && `damage ${pct(s.playerDamage)}`].filter(Boolean).join(", ")}</dd></>
          )}
        </>
      )}
      <dt>Template</dt><dd className="kw-mono">{c.name}</dd>
    </dl>
    <p className="k-muted kw-cb-note">The game works out a creature's health and damage from its level and the number of players when it spawns: the numbers here are for one player, with this world's settings. Tiers multiply them.</p>
    </>
  );
}
