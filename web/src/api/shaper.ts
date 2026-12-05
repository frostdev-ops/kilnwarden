// Kiln Shaper is a focused view of Kiln.Admin's existing config/permissions operations. The KAP gateway remains
// the authority: its normal module switches, account permissions, recent identity proof and audit log apply.
import type { AdminCall, Json } from "@kiln/admin-ui";

export const SHAPER_NODES = ["shaper.use", "shaper.bases", "shaper.props", "shaper.props.refund", "shaper.schematics.import", "shaper.schematics.server", "shaper.share", "shaper.chests", "shaper.zones", "shaper.tuning", "shaper.water.fill", "shaper.water.drain", "shaper.admin"] as const;
export const SERVER_FIELDS = ["historyEntries", "historyCells", "temporaryByDefault", "previewFaces", "editMsPerTick", "editChunksPerTick", "editObjectsPerTick", "editPartCells", "schematicMemoryMiB", "unsafeProps"] as const;
export const TIERS = ["admin", "trusted", "builder", "limited"] as const;
export type Tier = typeof TIERS[number];
export interface ShaperEntry { path: string; value: Json; min?: number; max?: number; step?: number }
export interface ShaperConfig { id: string; mod: string; kind: string; file: string; entries: ShaperEntry[]; error?: string | null }
export interface ShaperPermissions {
  groups: Record<string, { nodes?: string[]; admin?: boolean }>;
  players?: Record<string, { name?: string | null; groups?: string[]; nodes?: string[] }>;
  nodes?: { node: string }[];
}
export interface ShaperPlayer { steamId: string | null; name: string }
const isShaper = (c: ShaperConfig) => c.mod === "kiln-shaper" && c.kind === "server" && /(^|[/\\])kiln-shaper-server\.json$/.test(c.file);
const tuning = /^tuning\.(server\.(digRadius|rakeRadius|overgrowthRadius|decayRadius|mineAnyMaterial|buildInShroud)|(admin|trusted|builder|limited)\.(digRadius|rakeRadius|overgrowthRadius|decayRadius|mineAnyMaterial|buildInShroud)\.(value|override))$/;
const limits = /^(admin|trusted|builder|limited)\.(maxSelectionCells|operationsPerMinute|brushStrokesPerSecond|brushReachMetres|ownBasesOnly|noProps|maxPropsPerEdit|waterColumnsPerEdit|waterMaxHeight|waterColumnsPerStep|noSchematicImport|tabs)$/;

// Server metadata wins. These match Shaper 1.2.0; maxPropsPerEdit has no Range attribute in its settings class.
const RANGES: Record<string, [number, number]> = {
  maxSelectionCells: [0, Number.MAX_SAFE_INTEGER], operationsPerMinute: [0, 10000], brushStrokesPerSecond: [0, 1000], brushReachMetres: [0, 100000],
  maxPropsPerEdit: [0, 2147483647], waterColumnsPerEdit: [0, 2147483647], waterMaxHeight: [0, 2147483647], waterColumnsPerStep: [1, 256],
  historyEntries: [0, 1024], historyCells: [0, 1073741824], previewFaces: [1000, 500000], editMsPerTick: [0.25, 50], editChunksPerTick: [0, 4096],
  editObjectsPerTick: [1, 4096], editPartCells: [32768, 67108864], schematicMemoryMiB: [16, 4096],
};
export function shaperNumberRange(entry: ShaperEntry) {
  const field = entry.path.split(".").at(-1)!;
  const [min, max] = RANGES[field] ?? [1, 4];
  const integer = !entry.path.startsWith("tuning.") && field !== "brushReachMetres" && field !== "editMsPerTick";
  // KAP can advertise Int64.MaxValue, which JSON numbers round outside the server's integer range.
  return { min: entry.min ?? min, max: integer ? Math.min(entry.max ?? max, Number.MAX_SAFE_INTEGER) : entry.max ?? max, integer };
}

const matchesGroup = (line: string, group: string) => line.indexOf("=") > 0 && line.slice(0, line.indexOf("=")).trim().toLowerCase() === group.toLowerCase();
export function groupTier(lines: string[], group: string): string | undefined {
  const line = lines.find(line => matchesGroup(line, group));
  return line?.slice(line.indexOf("=") + 1).trim().toLowerCase();
}
export function groupTierLines(lines: string[], group: string, tier: Tier | null): string[] {
  const match = (line: string) => matchesGroup(line, group);
  const first = lines.findIndex(match);
  const result = lines.filter(line => !match(line));
  if (tier) result.splice(first < 0 ? result.length : first, 0, `${group}=${tier}`);
  return result;
}

export function shaperApi(call: AdminCall) {
  function node(n: string) { if (!(SHAPER_NODES as readonly string[]).includes(n)) throw new Error("Choose a Shaper permission."); }
  return {
    async config(): Promise<ShaperConfig | null> {
      const files = await call<ShaperConfig[]>("config_list");
      const file = files.find(isShaper);
      return file ? call<ShaperConfig>("config_get", { id: file.id }) : null;
    },
    permissions: () => call<ShaperPermissions>("permissions_get"),
    players: () => call<ShaperPlayer[]>("players"),
    async set(file: ShaperConfig, path: string, value: Json): Promise<ShaperConfig> {
      if (!isShaper(file) || !(path === "groups" || (SERVER_FIELDS as readonly string[]).includes(path) || limits.test(path) || tuning.test(path))) throw new Error("Choose a Kiln Shaper setting.");
      const entry = file.entries.find(e => e.path === path);
      if (!entry) throw new Error("This setting is not available. Refresh the page.");
      if (typeof value !== typeof entry.value || Array.isArray(value) !== Array.isArray(entry.value) || (Array.isArray(value) && !value.every(v => typeof v === "string"))) throw new Error("Choose a value of the right kind.");
      if (typeof value === "number") {
        const { min, max, integer } = shaperNumberRange(entry);
        if (!Number.isFinite(value) || value < min || value > max) throw new Error("Choose a value within the server's limits.");
        if (integer && !Number.isInteger(value)) throw new Error("Choose a whole number.");
      }
      return call<ShaperConfig>("config_set", { id: file.id, path, value });
    },
    async playerNode(steamId: string, n: string, allow: boolean | null) {
      node(n);
      if (!/^\d{1,20}$/.test(steamId)) throw new Error("Choose a player.");
      return call<ShaperPermissions>("permissions_player_node", { steamId, node: n, allow });
    },
    async groupNode(group: string, n: string, allow: boolean | null) {
      node(n);
      return call<ShaperPermissions>("permissions_group", { group, node: n, allow });
    },
  };
}
