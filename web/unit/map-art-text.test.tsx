// 0.1.8 (AlphaNovaLight): the Map page's "no map art yet" notice read as if a button made the art. Kiln's launcher makes
// it by itself (crates/kiln-manage/src/gameart/map.rs writes <data>/admin-assets/map/; the data root is
// %LOCALAPPDATA%\Kiln on Windows and ~/.local/share/kiln on Linux, or where Settings moved it): the notice says so, and
// where to copy it from and to. 0.3.5: the notice stays away while the Map page draws the asset API's map art.
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { MapArtSource } from "@kiln/admin-ui";
import { MapArtSteps, NO_ART_BODY, NO_ART_MARKERS, hostedArtHidesNotice } from "../src/pages/MapArt";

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

test("0.3.5 the notice and the hosted map art: away only while the asset API is on and the page draws its art or is still asking", () => {
  const hosted: MapArtSource = { root: "https://assets.kiln.nexus/v1/map-art/1326332/", remote: true, build: "1326332", wanted: null };
  const other: MapArtSource = { ...hosted, build: "1326332", wanted: "1330000" };
  const local: MapArtSource = { root: "/api/core/map-assets/map/", remote: false, build: null, wanted: null };
  // the asset API on: the hosted art drawn (also another build than the server's: the map says so in its own line)
  expect(hostedArtHidesNotice(true, hosted)).toBe(true);
  expect(hostedArtHidesNotice(true, other)).toBe(true);
  // the page has not decided yet (its probe takes up to 10 s): no flash of the notice
  expect(hostedArtHidesNotice(true, null)).toBe(true);
  // nothing hosted for the build, or the API did not answer (the page offers Retry): the notice shows
  expect(hostedArtHidesNotice(true, false)).toBe(false);
  // the panel's own copy is not hosted art (the notice is off then anyway: the art is present)
  expect(hostedArtHidesNotice(true, local)).toBe(false);
  // the setting off: as before 0.3.5, whatever the page says
  const every: (MapArtSource | false | null)[] = [hosted, null, false, local];
  for (const shown of every) expect(hostedArtHidesNotice(false, shown)).toBe(false);
});
