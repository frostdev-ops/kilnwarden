import { expect, test } from "bun:test";
import { install, MiniEvent } from "./minidom";

test("an owner can clear a saved optional number while keeping a required number", async () => {
  const doc = install();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SchemaForm } = await import("../src/ext/SchemaForm");
  const root = createRoot(doc.body.appendChild(doc.createElement("div")) as unknown as HTMLElement);
  const saved: Record<string, unknown>[] = [];
  try {
    act(() => root.render(<SchemaForm schema={{
      properties: { retries: { type: "integer" }, interval: { type: "number" } }, required: ["interval"],
    }} initial={{ retries: 3, interval: 1.5 }} submit="Save" onSubmit={(v) => saved.push(v)} />));
    const clear = doc.body.querySelector('[aria-label="Clear retries"]');
    expect(clear).not.toBeNull();
    expect(doc.body.querySelector('[aria-label="Clear interval"]')).toBeNull();
    act(() => clear!.click());
    act(() => { doc.body.querySelector("form")!.dispatchEvent(new MiniEvent("submit")); });
    expect(saved).toEqual([{ interval: 1.5 }]);
  } finally {
    act(() => root.unmount());
  }
});
