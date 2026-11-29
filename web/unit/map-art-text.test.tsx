// 0.1.8 (AlphaNovaLight): the Map page's "no map art yet" notice read as if a button made the art. Kiln's launcher makes
// it by itself (crates/kiln-manage/src/gameart/map.rs writes <data>/admin-assets/map/; the data root is
// %LOCALAPPDATA%\Kiln on Windows and ~/.local/share/kiln on Linux, or where Settings moved it): the notice says so, and
// where to copy it from and to.
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MapArtSteps, NO_ART_BODY, NO_ART_MARKERS } from "../src/pages/MapArt";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

test("the steps: the launcher makes the art by itself; copy it from its admin-assets folder into the server's map-assets", () => {
  expect(NO_ART_BODY).toContain("Kiln's launcher makes the map art automatically.");
  const s = text(renderToStaticMarkup(<MapArtSteps folder="kiln/data/kilnwarden/map-assets" />));
  expect(s).toContain("Copy its map and data folders from %LOCALAPPDATA%");
  expect(s).toContain("%LOCALAPPDATA%\\Kiln\\admin-assets (Windows)");
  expect(s).toContain("~/.local/share/kiln/admin-assets (Linux)");
  expect(s).toContain("or from that folder inside your Kiln data folder if you moved it in Settings");
  expect(s).toContain("into kiln/data/kilnwarden/map-assets on the server");
  expect(s).not.toContain("Game art");  // no button or page makes it
});

test("the Markers tab points at the notice instead of the launcher's own words", () => {
  expect(NO_ART_MARKERS).toBe("No markers without the map art: see the notice above the map.");
});
