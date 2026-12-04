// (0.2.6) The server's creature tiers, changed: a name, health and damage (times the game's) and a level (or the
// creature's own) for each; add, remove, back to the defaults. Saved for everyone on this panel (spawners.tiers_edit).
// 0.2.7: no upper ends (any factor above 0, any whole level from 1).
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Banner, Button, Modal, errorText } from "../ui/kit";
import { StepperControl } from "../ui/pick";
import { useTierActions } from "./api";
import { tierProblem, type Tier, type TiersAnswer } from "./model";

let made = 0;
const newId = () => `new-${Date.now().toString(36)}-${made++}`;

export function TierEditor({ answer, onClose }: { answer: TiersAnswer; onClose: () => void }) {
  const l = answer.limits;
  const [tiers, setTiers] = useState<Tier[]>(() => answer.tiers.map((t) => ({ ...t })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = useTierActions();
  const problem = tierProblem(tiers, l);
  const up = (i: number, v: Partial<Tier>) => setTiers((ts) => ts.map((t, j) => (j === i ? { ...t, ...v } : t)));
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Creature tiers" onClose={onClose} wide footer={
      <>
        {answer.custom && <Button kind="ghost" busy={busy} onClick={() => void run(act.reset)}>Back to the defaults</Button>}
        <span className="k-spacer" />
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={!!problem} onClick={() => void run(() => act.save(tiers))}>Save tiers</Button>
      </>
    }>
      <p className="k-muted">Each tier makes a creature tougher: its health and damage are multiplied, and a level can be set. There is no top end: a big number makes a very strong creature. Everyone on this panel sees the same tiers.</p>
      <div className="kw-tiers" role="list" aria-label="Tiers">
        {tiers.map((t, i) => (
          <div key={t.id} className="kw-tier-row" role="listitem">
            <input className="k-input kw-tier-name" aria-label={`Tier ${i + 1} name`} value={t.name} maxLength={l.nameMax} onChange={(e) => up(i, { name: e.target.value })} />
            <label className="kw-tier-num"><span id={`tier-h-${t.id}`}>Health ×</span>
              <StepperControl value={t.health} onChange={(v) => up(i, { health: v })} step={0.25} width="s" labelledBy={`tier-h-${t.id}`} />
            </label>
            <label className="kw-tier-num"><span id={`tier-d-${t.id}`}>Damage ×</span>
              <StepperControl value={t.damage} onChange={(v) => up(i, { damage: v })} step={0.25} width="s" labelledBy={`tier-d-${t.id}`} />
            </label>
            <span className="kw-tier-num"><span id={`tier-l-${t.id}`}>Level</span>
              {t.level === null
                ? <Button size="s" onClick={() => up(i, { level: 10 })} aria-label={`${t.name || `Tier ${i + 1}`}: set a level`}>Its own</Button>
                : <>
                    <StepperControl value={t.level} onChange={(v) => up(i, { level: v })} min={l.level.min} step={1} width="s" labelledBy={`tier-l-${t.id}`} />
                    <Button size="s" kind="ghost" onClick={() => up(i, { level: null })} aria-label={`${t.name || `Tier ${i + 1}`}: the creature's own level`}>Its own</Button>
                  </>}
            </span>
            <button type="button" className="k-btn k-btn-ghost k-btn-s" aria-label={`Remove ${t.name || `tier ${i + 1}`}`} disabled={tiers.length <= 1}
              onClick={() => setTiers((ts) => ts.filter((_, j) => j !== i))}><Trash2 size={16} aria-hidden /></button>
          </div>
        ))}
      </div>
      <Button size="s" disabled={tiers.length >= l.tiers} onClick={() => setTiers((ts) => [...ts, { id: newId(), name: `Tier ${ts.length + 1}`, health: 2, damage: 1.5, level: null }])}>
        <Plus size={16} aria-hidden /> Add a tier
      </Button>
      <div aria-live="polite">
        {problem && <p className="k-err kw-tier-problem">{problem}</p>}
        {error && <Banner tone="err" title="Not saved">{error}</Banner>}
      </div>
    </Modal>
  );
}
