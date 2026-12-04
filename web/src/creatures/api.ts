// (0.2.6) The server's creature tiers: /api/spawners/tiers (any signed-in user reads them; spawners.tiers_edit changes them).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../app/context";
import type { Tier, TiersAnswer } from "./model";

export const TIERS_KEY = ["kw", "creature-tiers"] as const;

export function useTiers(enabled = true) {
  return useQuery({ queryKey: TIERS_KEY, queryFn: () => api.get<TiersAnswer>("/api/spawners/tiers"), enabled, staleTime: 60_000, retry: 0 });
}

export function useTierActions() {
  const qc = useQueryClient();
  const keep = (a: TiersAnswer) => { qc.setQueryData(TIERS_KEY, a); return a; };
  return {
    save: (tiers: Tier[]) => api.put<TiersAnswer>("/api/spawners/tiers", { tiers }).then(keep),
    reset: () => api.del<TiersAnswer>("/api/spawners/tiers").then(keep),
  };
}
