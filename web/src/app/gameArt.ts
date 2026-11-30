// The panel's game art loader (api/gameArt.ts) on the app's API client. The names follow the admin pages' own
// language when a page asks (gameNamesSeam).
import { loadGameArt, type GameArtConfig } from "../api/gameArt";
import { api } from "./context";

/** Asks the panel where the pictures and names are, then the API (after a sign-in, after the setting went off). */
export const reloadGameArt = () => loadGameArt(() => api.get<GameArtConfig>("/api/core/gameart"));
