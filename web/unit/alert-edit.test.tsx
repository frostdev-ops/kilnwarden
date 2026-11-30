import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { Alerts, nextAlertId } from "../src/pages/Metrics";

test("alert rules can be added only after the stored list is available, including an empty list", () => {
  const client = new QueryClient();
  const markup = () => renderToStaticMarkup(<QueryClientProvider client={client}>
    <Alerts editable metrics={[]} units={new Map()} />
  </QueryClientProvider>);
  expect(markup()).not.toContain("Add rule");
  client.setQueryData(["metrics-alerts"], { alerts: [] });
  expect(markup()).toContain("Add rule");
});

test("removing an earlier rule leaves newer rule IDs reserved", () => {
  expect(nextAlertId([{ id: "rule-2" }])).toBe("rule-3");
});
