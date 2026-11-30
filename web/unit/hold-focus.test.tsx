import { expect, test } from "bun:test";
import { install, MiniEvent } from "./minidom";

test("leaving the window interrupts a keyboard hold even when the button keeps focus", async () => {
  const doc = install();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { HoldToConfirm } = await import("../src/ui/pick/HoldToConfirm");
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  try {
    act(() => root.render(<HoldToConfirm onConfirm={() => { throw new Error("Interrupted hold confirmed"); }}>Hold to stop</HoldToConfirm>));
    const button = container.querySelector("button")!;
    act(() => { button.focus(); button.dispatchEvent(new MiniEvent("keydown", true, { key: "Enter" })); });
    expect(button.classList.contains("holding")).toBe(true);
    act(() => doc.defaultView!.dispatchEvent(new MiniEvent("blur", false)));
    expect(button.classList.contains("holding")).toBe(false);
  } finally {
    act(() => root.unmount());
    doc.body.removeChild(container);
  }
});
