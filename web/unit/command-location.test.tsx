import { expect, test } from "bun:test";
import { install } from "./minidom";
import { useCommandLocation } from "../src/commands/location";

test("picking a command from the console opens its form on the same route", async () => {
  const doc = install();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { MemoryRouter, useNavigate } = await import("react-router-dom");
  const root = createRoot(doc.body.appendChild(doc.createElement("div")) as unknown as HTMLElement);
  let view!: ReturnType<typeof useCommandLocation>;
  let go!: ReturnType<typeof useNavigate>;
  function Page() {
    view = useCommandLocation();
    go = useNavigate();
    return null;
  }
  try {
    act(() => root.render(<MemoryRouter initialEntries={["/commands?command=time"]}><Page /></MemoryRouter>));
    await act(async () => { view.setTab("console"); });
    expect(view.tab).toBe("console");
    await act(async () => { void go("/commands?command=weather"); });
    expect([view.tab, view.picked]).toEqual(["forms", "weather"]);
  } finally { act(() => root.unmount()); }
});
