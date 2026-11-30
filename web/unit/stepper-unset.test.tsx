// An amount that is not set yet (a command's optional number, an extension setting never saved) shows a stand-in: its
// default or its least. 0.2.1's stepper only sent a number that differed from what it showed, so the stand-in itself
// could not be chosen by typing it; with `unset` it can, and leaving the box untouched still sends nothing.
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { install, type MiniDocument, type MiniElement, type as typeInto } from "./minidom";

let doc: MiniDocument;
let React: typeof import("react");
let act: typeof import("react").act;
let createRoot: typeof import("react-dom/client").createRoot;
let pick: typeof import("../src/ui/pick");

beforeAll(async () => {
  doc = install();
  React = await import("react");
  act = React.act;
  ({ createRoot } = await import("react-dom/client"));
  pick = await import("../src/ui/pick");
});

const roots: { unmount(): void }[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  for (const c of [...doc.body.childNodes]) doc.body.removeChild(c);
});

/** A page that keeps the number: null until something is set, the stand-in 1 shown meanwhile. */
function Host({ start, sent }: { start: number | null; sent: number[] }) {
  const [n, setN] = React.useState<number | null>(start);
  return <pick.Stepper label="amount" value={n ?? 1} min={1} max={100} unset={n === null} onChange={(v) => { sent.push(v); setN(v); }} />;
}

function mount(unset: boolean) {
  const sent: number[] = [];
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  roots.push(root);
  act(() => root.render(<Host start={unset ? null : 1} sent={sent} />));
  const input = container.querySelector("input") as MiniElement;
  return { sent, input };
}

describe("a number that is not set yet", () => {
  test("typing the stand-in itself sets it", () => {
    const { sent, input } = mount(true);
    act(() => input.focus());
    act(() => typeInto(input, ""));
    act(() => typeInto(input, "1"));
    expect(sent).toEqual([1]);
  });
  test("passing through the box without typing sets nothing", () => {
    const { sent, input } = mount(true);
    act(() => input.focus());
    act(() => input.blur());
    expect(sent).toEqual([]);
  });
  test("a number that is set goes out only when it changes, as before", () => {
    const { sent, input } = mount(false);
    act(() => input.focus());
    act(() => typeInto(input, "1"));
    act(() => typeInto(input, "7"));
    act(() => input.blur());
    expect(sent).toEqual([7]);
  });
});

test("leaving a shorter duration preset untouched preserves its exact value", () => {
  const sent: number[] = [];
  function Host() {
    const [value, setValue] = React.useState(60);
    return <pick.DurationPicker label="Session idle time" value={value} unit="min" min={5} max={1440} presets={[15, 60]}
      onChange={(v) => { sent.push(v); setValue(v); }} />;
  }
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  roots.push(root);
  act(() => root.render(<Host />));
  act(() => container.querySelectorAll("button").find((b) => b.textContent === "15 min")!.click());
  const input = container.querySelector("input")!;
  act(() => input.focus());
  act(() => input.blur());
  expect(sent).toEqual([15]);
  expect(input.value).toBe("15");
});
