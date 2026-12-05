import { useId, useState } from "react";
import type { Json } from "@kiln/admin-ui";
import { SERVER_FIELDS, SHAPER_NODES, shaperNumberRange, type ShaperConfig, type ShaperEntry, type ShaperPermissions, type Tier } from "../api/shaper";
import { Button, Toggle } from "../ui/kit";
import { Segmented, TokenList } from "../ui/pick";

export const LABELS: Record<string, string> = {
  digRadius: "Pickaxe size and damage", rakeRadius: "Rake strength", overgrowthRadius: "Overgrowth strength", decayRadius: "Decay strength",
  mineAnyMaterial: "Mine any material", buildInShroud: "Build in the shroud", maxSelectionCells: "Largest selection (cells)",
  operationsPerMinute: "Changes per minute", brushStrokesPerSecond: "Brush strokes per second", brushReachMetres: "Brush reach (metres)",
  ownBasesOnly: "Only bases the player may build in", noProps: "No props", noSchematicImport: "No importing schematics",
  maxPropsPerEdit: "Objects per edit", waterColumnsPerEdit: "Water columns per edit", waterMaxHeight: "Water height (cells)", waterColumnsPerStep: "Water columns per server tick",
  historyEntries: "Undo steps per player", historyCells: "Undo history cells per player", temporaryByDefault: "Make new edits temporary by default",
  previewFaces: "Preview faces", editMsPerTick: "Edit time per server tick (milliseconds)", editChunksPerTick: "Edit chunks per server tick",
  editObjectsPerTick: "Edit objects per server tick", editPartCells: "Cells per edit part", schematicMemoryMiB: "Schematic memory (MiB)", unsafeProps: "Excluded prop templates",
};
export const NODE_LABELS: Record<typeof SHAPER_NODES[number], string> = {
  "shaper.use": "Use Kiln Shaper", "shaper.bases": "Edit in bases", "shaper.props": "Place and change props",
  "shaper.props.refund": "Return prop items when dismantled", "shaper.schematics.import": "Import schematics",
  "shaper.schematics.server": "Manage server schematics", "shaper.share": "Share schematics", "shaper.chests": "Set up loot chests",
  "shaper.zones": "Set up Architect zones", "shaper.tuning": "Change tool settings", "shaper.water.fill": "Add water", "shaper.water.drain": "Drain water",
  "shaper.admin": "Full Shaper admin access",
};
const TABS = ["Select", "Shape", "Brush", "Clipboard", "Schematics", "Props", "Chests", "Zones", "Tuning", "History", "Settings"];
const NO_LIMIT = new Set(["maxSelectionCells", "operationsPerMinute", "brushStrokesPerSecond", "brushReachMetres", "maxPropsPerEdit", "waterColumnsPerEdit", "waterMaxHeight"]);

export function ShaperControls({ config, tier, disabled, save }: { config: ShaperConfig; tier: Tier | "server"; disabled: boolean; save: (path: string, value: Json) => Promise<void> }) {
  const entry = (path: string) => config.entries.find(e => e.path === path);
  const limitFields = ["maxSelectionCells", "operationsPerMinute", "brushStrokesPerSecond", "brushReachMetres", "ownBasesOnly", "noProps", "maxPropsPerEdit", "waterColumnsPerEdit", "waterMaxHeight", "waterColumnsPerStep", "noSchematicImport"];
  const tuningFields = ["digRadius", "rakeRadius", "overgrowthRadius", "decayRadius", "mineAnyMaterial", "buildInShroud"];
  const row = (e: ShaperEntry | undefined, name: string) => e && <Setting key={e.path + JSON.stringify(e.value)} entry={e} label={name} disabled={disabled} save={save} />;
  const tabs = tier === "server" ? undefined : entry(`${tier}.tabs`);
  const selectedTabs = Array.isArray(tabs?.value) ? tabs.value : [];
  return <div className="wa-form">
    {tier !== "server" && limitFields.map(f => row(entry(`${tier}.${f}`), LABELS[f]))}
    {tabs && <fieldset disabled={disabled}><legend>Allowed tabs</legend>{TABS.map(tab => <Toggle key={tab} label={tab} checked={selectedTabs.includes(tab)} disabled={disabled}
      onChange={on => void save(tabs.path, on ? [...selectedTabs, tab] : selectedTabs.filter(t => t !== tab))} />)}</fieldset>}
    {tuningFields.map(f => {
      const base = `tuning.${tier}.${f}`;
      const override = tier === "server" ? undefined : entry(base + ".override");
      return <div key={f}>{override && row(override, "Use this group's own value — " + LABELS[f])}{row(entry(base + (tier === "server" ? "" : ".value")), LABELS[f])}</div>;
    })}
    {tier === "server" && SERVER_FIELDS.map(f => row(entry(f), LABELS[f]))}
  </div>;
}
function Setting({ entry, label, disabled, save }: { entry: ShaperEntry; label: string; disabled: boolean; save: (path: string, value: Json) => Promise<void> }) {
  const id = useId();
  const [number, setNumber] = useState(typeof entry.value === "number" ? entry.value : 1);
  if (typeof entry.value === "boolean") return <Toggle label={label} checked={entry.value} disabled={disabled} onChange={v => void save(entry.path, v)} />;
  if (entry.path === "unsafeProps" && Array.isArray(entry.value) && entry.value.every((v): v is string => typeof v === "string")) {
    return <PropList value={entry.value} disabled={disabled} save={value => save(entry.path, value)} />;
  }
  if (typeof entry.value !== "number") return null;
  const field = entry.path.split(".").at(-1)!;
  const { min, max } = shaperNumberRange(entry);
  const step = entry.step ?? (entry.path.startsWith("tuning.") || field === "editMsPerTick" ? .25 : 1);
  const shown = number === 0 && NO_LIMIT.has(field) ? "No limit" : number === 0 && field === "editChunksPerTick" ? "Auto" : number.toLocaleString();
  return <div className="k-field"><label className="k-label" htmlFor={id}>{label}</label><div className="wa-row">
    <Button disabled={disabled || number <= min} title={`Less ${label}`} onClick={() => setNumber(Math.max(min, number - step))}>−</Button>
    <input id={id} type="range" min={min} max={max} step={step} value={number} aria-valuetext={shown} disabled={disabled} onChange={e => setNumber(Number(e.target.value))} />
    <Button disabled={disabled || number >= max} title={`More ${label}`} onClick={() => setNumber(Math.min(max, number + step))}>+</Button>
    <output htmlFor={id}>{shown}</output>
    <Button disabled={disabled || number === entry.value} onClick={() => void save(entry.path, number)}>Save</Button>
  </div></div>;
}
function PropList({ value, disabled, save }: { value: string[]; disabled: boolean; save: (value: string[]) => Promise<void> }) {
  const [draft, setDraft] = useState(value);
  return <div className="wa-form">
    <TokenList label={LABELS.unsafeProps} value={draft} onChange={setDraft} disabled={disabled} mono hint="Prop templates to leave out of Shaper's picker. Add each with Enter." />
    <Button disabled={disabled || JSON.stringify(draft) === JSON.stringify(value)} onClick={() => void save(draft)}>Save</Button>
  </div>;
}

export function PermissionChoices({ nodes, available, disabled, choose }: { nodes: string[]; available: ShaperPermissions["nodes"]; disabled: boolean; choose: (node: typeof SHAPER_NODES[number], allow: boolean | null) => void }) {
  return <div className="wa-form">{SHAPER_NODES.filter(node => available?.some(n => n.node === node)).map(node => <Segmented key={node} label={NODE_LABELS[node]} hint={node}
    value={nodes.includes("-" + node) ? "deny" : nodes.includes(node) ? "allow" : "default"} disabled={disabled}
    options={[{ value: "default", label: "Default" }, { value: "allow", label: "Allow" }, { value: "deny", label: "Deny" }]}
    onChange={v => choose(node, v === "default" ? null : v === "allow")} />)}</div>;
}
