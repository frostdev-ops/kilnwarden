// Metrics: small multiples, one metric per chart (never two scales on one axis), a range picker above them, the
// fields Kiln.Admin does not report said plainly, and the alert rules (saving them needs recent proof).
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSession } from "../app/context";
import { isApiError } from "../api/http";
import type { AlertRule } from "../api/laneC";
import { lc } from "../ext/client";
import { can } from "../state/session";
import { sentence } from "../ui/format";
import { Activity, BellRing, Plus, Trash2 } from "lucide-react";
import { Combo, DurationPicker, Segmented, Stepper } from "../ui/pick";
import { Banner, Button, Card, Empty, LoadError, Loading, Page, Pill, Tabs, Toggle, explain } from "../ui/kit";
import { LineChart } from "../ui/LineChart";

const RANGES = ["10m", "1h", "6h", "24h", "7d", "30d"] as const;
const CHARTS = ["players", "tickP95Ms", "frameP95Ms", "cpuPercent", "workingSetBytes", "managedHeapBytes", "stepsPerS", "gcPauseMs", "modFaults", "saveAgeS"];
/** Titles for fields the server names only by their key (an unavailable field). */
const TITLES: Record<string, string> = { saveMs: "World save time" };
const RANGE_LABELS: Record<(typeof RANGES)[number], string> = { "10m": "10 min", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours", "7d": "7 days", "30d": "30 days" };

export function MetricsPage() {
  const me = useSession((s) => s.me);
  const [range, setRange] = useState<(typeof RANGES)[number]>("1h");
  const hist = useQuery({ queryKey: ["metrics", range], queryFn: () => lc.metricsHistory(range), refetchInterval: range === "10m" ? 4000 : 30_000 });
  const live = useQuery({ queryKey: ["metrics-live"], queryFn: lc.metricsLive, refetchInterval: 4000 });
  const fields = hist.data?.fields ?? [];
  const missing = fields.filter((f) => !f.available);
  return (
    <Page title="Metrics" wide sub="From Kiln.Admin's metrics, every 2 seconds. History: 24 hours at 10 s, 30 days at 5 min.">
      <div className="wa-row wa-metrics-bar">
        <Tabs label="Range" tabs={RANGES.map((r) => ({ id: r, label: RANGE_LABELS[r] }))} value={range} onChange={setRange} />
        <span className="k-spacer" />
        {live.data && (live.data.connected ? <Pill tone="ok">Connected</Pill> : <Pill tone="warn">Server not connected</Pill>)}
      </div>
      {hist.isError && <LoadError what="The metrics" error={hist.error} retry={() => void hist.refetch()} />}
      <div className="wa-grid">
        {CHARTS.map((key) => {
          const f = fields.find((x) => x.key === key);
          return (
            <Card key={key}>
              <LineChart title={f?.title ?? TITLES[key] ?? key} unit={f?.unit ?? null} t={hist.data?.t ?? []} values={hist.data?.series[key] ?? []}
                empty={!hist.data ? (hist.isError ? "No history." : "Loading…") : f && !f.available ? sentence(f.reason ?? "Not reported yet") : "No values in this range yet."} />
            </Card>
          );
        })}
      </div>
      {missing.length > 0 && (
        <Card title="Not available">
          <ul className="wa-list">{missing.map((f) => <li key={f.key}><strong>{f.title === f.key ? TITLES[f.key] ?? f.title : f.title}</strong>: <span className="k-muted">{sentence(f.reason ?? "not reported")}</span></li>)}</ul>
        </Card>
      )}
      <Alerts editable={can(me, "metrics.alerts.edit")} metrics={fields.filter((f) => f.unit).map((f) => [f.key, f.title] as const)} units={new Map(fields.map((f) => [f.key, f.unit]))} />
    </Page>
  );
}

export function nextAlertId(rules: Pick<AlertRule, "id">[]): string {
  let n = rules.length + 1;
  while (rules.some((rule) => rule.id === `rule-${n}`)) n++;
  return `rule-${n}`;
}

export function Alerts({ editable, metrics, units }: { editable: boolean; metrics: (readonly [string, string])[]; units: Map<string, string | null> }) {
  const q = useQuery({ queryKey: ["metrics-alerts"], queryFn: lc.alerts });
  const [draft, setDraft] = useState<AlertRule[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const rules = draft ?? q.data?.alerts ?? [];
  const set = (i: number, r: Partial<AlertRule>) => setDraft(rules.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const save = async () => {
    try {
      await lc.saveAlerts({ alerts: rules });
      setDraft(null);
      setMsg("Saved.");
      void q.refetch();
    } catch (e) {
      setMsg(isApiError(e) && e.code === "reauth_required" ? "Confirm it is you in the dialog, then save again. Nothing was saved." : `Not saved. ${explain(e)}`);
    }
  };
  return (
    <Card title="Alerts" sub={`A rule fires when it held for its time, then waits its cooldown. At most ${q.data?.maxAlertsPerHour ?? 6} alerts an hour; they go to webhooks that choose "metrics.alert".`}
      actions={editable && q.data && <Button size="s" onClick={() => setDraft([...rules, { id: nextAlertId(rules), metric: "tickP95Ms", op: ">", threshold: 40, forS: 60, cooldownS: 900, enabled: true }])}><Plus size={14} aria-hidden /> Add rule</Button>}>
      {q.isError && <LoadError what="The alert rules" error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading && <Loading label="Loading alert rules…" />}
      {!rules.length && q.isSuccess && <Empty title="No alert rules" icon={<BellRing size={19} strokeWidth={1.75} />}>{editable ? "Add a rule to get a webhook message when a metric stays above or below a value." : "Nobody has added one yet."}</Empty>}
      {rules.length > 0 && (
        <ul className="wa-rules" aria-label="Alert rules">
          {rules.map((r, i) => {
            const unit = units.get(r.metric) ?? undefined;
            return (
              <li key={i} className={"wa-rule" + (r.enabled ? "" : " off")}>
                <div className="wa-rule-head">
                  <Toggle label={`Rule ${i + 1}`} ariaLabel={`Rule ${i + 1} on`} checked={r.enabled} disabled={!editable} onChange={(on) => set(i, { enabled: on })} />
                  {editable && <Button size="s" kind="ghost" aria-label={`Remove rule ${i + 1}`} onClick={() => setDraft(rules.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /> Remove</Button>}
                </div>
                <div className="wa-rule-grid">
                  <Combo label="Metric" value={r.metric} disabled={!editable} onChange={(v) => v && set(i, { metric: v })}
                    options={metrics.map(([k, t]) => ({ value: k, label: t, sub: units.get(k) ?? undefined, icon: <Activity size={16} aria-hidden /> }))} />
                  <Segmented label="When it is" value={r.op} disabled={!editable} onChange={(op) => set(i, { op })} options={[{ value: ">", label: "above" }, { value: "<", label: "below" }]} />
                  <Stepper label="Value" value={r.threshold} unit={unit} step={r.threshold !== Math.round(r.threshold) || Math.abs(r.threshold) < 5 ? 0.5 : 1} disabled={!editable} onChange={(v) => set(i, { threshold: v })} />
                  <DurationPicker label="For" value={r.forS} unit="s" min={0} max={3600} presets={[0, 30, 60, 300]} disabled={!editable} onChange={(v) => set(i, { forS: v })} />
                  <DurationPicker label="Then wait" value={r.cooldownS} unit="s" min={300} max={86400} presets={[300, 900, 3600, 21600]} disabled={!editable} onChange={(v) => set(i, { cooldownS: v })} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editable && draft && <div className="wa-save-row"><Button kind="primary" onClick={() => void save()}>Save rules</Button><Button kind="ghost" onClick={() => setDraft(null)}>Discard</Button><span className="k-hint">Not saved yet.</span></div>}
      <div aria-live="polite">{msg && <Banner tone={msg === "Saved." ? "ok" : "warn"} title={msg} />}</div>
    </Card>
  );
}
