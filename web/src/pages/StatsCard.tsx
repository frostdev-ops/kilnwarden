// The overview's "Server stats" card (0.2.0, the admin deck-out): uptime, Kiln and mod API, game build, players and slots,
// frame and tick time (p50, p95, max), CPU, memory, GC, entities, the world save and when it was last saved. Kiln.Admin's
// server_stats every 15 s, and the metrics topic's newest 2-second window while the card is on screen.
import { useAdminQuery, useAdminState, useMetricsTopic, type ServerStats } from "@kiln/admin-ui";
import { SERVER_ID } from "../api/kapSocket";
import { Card, LoadError, Loading } from "../ui/kit";
import { statsTiles } from "./statsModel";

export function StatsCard() {
  const hub = useAdminState(SERVER_ID);
  const stats = useAdminQuery<ServerStats>("server_stats", {}, { serverId: SERVER_ID, refetchInterval: 15_000 });
  const metrics = useMetricsTopic(SERVER_ID);
  // the metrics topic is on offer: its tiles keep their places until the first window comes (the card never grows after it is drawn)
  const tiles = statsTiles(stats.data, metrics, Date.now(), !!hub.session?.topics.includes("metrics"));
  return (
    <Card title="Server stats" sub={metrics ? "Frame, tick, CPU and memory are live (every 2 seconds)." : undefined} className="wa-stats-card">
      {stats.isError && <LoadError what="The server's stats" error={stats.error} retry={() => void stats.refetch()} />}
      {!tiles.length && !stats.isError && (hub.ready ? <Loading /> : <p className="k-muted">{hub.status === "error" ? "Not connected to Kiln.Admin." : "Connecting…"}</p>)}
      {tiles.length > 0 && (
        <div className="wa-stat-grid" role="list" aria-label="Server stats">
          {tiles.map((t) => (
            <div key={t.key} role="listitem" className="ka-stat wa-stat" data-stat={t.key}>
              <div className="ka-stat-k">{t.label}</div>
              {/* a figure that changed ticks over (a short fade; none under reduced motion) */}
              <div className="ka-stat-v"><span key={String(t.value)} className="kw-tick">{t.value}</span></div>
              {t.sub && <div className="ka-stat-s">{t.sub}</div>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
