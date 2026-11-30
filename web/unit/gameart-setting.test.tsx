import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { GameArtCard } from "../src/pages/Settings";

test("a configured art mirror is identified and its cross-origin JSON requests are disclosed", () => {
  const client = new QueryClient();
  client.setQueryData(["core-settings"], { settings: { gameArt: { cdn: true, cdnBase: "https://mirror.example/v1/" } } });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><GameArtCard edit /></QueryClientProvider>);
  expect(html).toContain("mirror.example");
  expect(html).toContain("send the panel&#x27;s origin");
  expect(html).not.toContain("Cloudflare");
});
