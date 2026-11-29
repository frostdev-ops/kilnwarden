// 0.1.7 (AlphaNovaLight): an open dialog keeps the focus where the user put it, and what they typed, while the page
// behind it refreshes (the live status re-renders the dialog's parent about every second). Before 0.1.7 every
// re-render gave the dialog a new onClose, its effect ran again, and the focus jumped back to the first field.
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { install, MiniEvent, type MiniDocument, type MiniElement, type as typeInto } from "./minidom";

let doc: MiniDocument;
let React: typeof import("react");
let act: typeof import("react").act;
let createRoot: typeof import("react-dom/client").createRoot;
let kit: typeof import("../src/ui/kit");

beforeAll(async () => {
  doc = install();
  // react-dom looks for a DOM when it loads: import it (and what renders with it) after install()
  React = await import("react");
  act = React.act;
  ({ createRoot } = await import("react-dom/client"));
  kit = await import("../src/ui/kit");
});

/** the Stop dialog's shape: three fields, the state in the parent, an inline onClose, and a live value that changes */
function StopDialog({ live, autoFocusSecond }: { live: { tick: (f: (n: number) => number) => void }; autoFocusSecond?: boolean }) {
  const { useState } = React;
  const { Modal, TextField, Button } = kit;
  const [tick, setTick] = useState(0);
  live.tick = setTick;
  const [ask, setAsk] = useState(false);
  const [seconds, setSeconds] = useState("60");
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState("");
  return (
    <div>
      <span className="live">players online: {tick}</span>
      <Button onClick={() => setAsk(true)}>Stop the server</Button>
      {ask && (
        <Modal title="Stop the server" onClose={() => setAsk(false)} footer={<Button kind="danger" disabled={confirm !== "stop"}>Stop</Button>}>
          <TextField label="Countdown (seconds, 0 to 3600)" value={seconds} onChange={setSeconds} inputMode="numeric" />
          <TextField label="Message for the players (optional)" value={message} onChange={setMessage} autoFocus={autoFocusSecond} />
          <TextField label='Type "stop" to confirm' value={confirm} onChange={setConfirm} autoComplete="off" />
        </Modal>
      )}
    </div>
  );
}

const roots: { unmount(): void }[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  for (const c of [...doc.body.childNodes]) doc.body.removeChild(c);
});

function mount(autoFocusSecond?: boolean) {
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const live = { tick: (_: (n: number) => number) => {} };
  const root = createRoot(container as unknown as HTMLElement);
  roots.push(root);
  act(() => root.render(<StopDialog live={live} autoFocusSecond={autoFocusSecond} />));
  const opener = container.querySelector("button")!;
  opener.focus();
  return { container, live, root, opener };
}

/** the focused element, by its label (or its tag), so that a failure says where the focus went */
const where = () => {
  const el = doc.activeElement;
  const label = el.id ? doc.querySelectorAll("label").find((l) => l.getAttribute("for") === el.id) : null;
  return label ? label.textContent : el.localName + (el.textContent ? ` "${el.textContent}"` : "");
};
const COUNT = "Countdown (seconds, 0 to 3600)", MESSAGE = "Message for the players (optional)", CONFIRM = 'Type "stop" to confirm';
const fields = () => doc.querySelector(".wa-modal")!.querySelectorAll("input");
const refresh = (live: { tick: (f: (n: number) => number) => void }, times: number) => {
  for (let i = 0; i < times; i++) act(() => live.tick((n) => n + 1));
};

describe("dialogs keep the focus during live refreshes", () => {
  test("the focus goes to the first field once, then stays where the user moves it while the page refreshes", () => {
    const { live, opener } = mount();
    act(() => opener.click());
    const dialog = doc.querySelector(".wa-modal")!;
    let [count, message, confirm] = fields();
    expect(where()).toBe(COUNT);

    // the user moves to the message and types; the live status keeps updating
    act(() => message.focus());
    act(() => typeInto(message, "Back in 5 minutes"));
    expect(where()).toBe(MESSAGE);
    refresh(live, 5);
    expect(doc.querySelector(".wa-modal") === dialog).toBe(true); // the same dialog, not a new one
    [count, message, confirm] = fields();
    expect(where()).toBe(MESSAGE);
    expect(message.value).toBe("Back in 5 minutes");

    // then the confirmation field, through more refreshes
    act(() => confirm.focus());
    act(() => typeInto(confirm, "stop"));
    refresh(live, 5);
    expect(where()).toBe(CONFIRM);
    expect(confirm.value).toBe("stop");
    expect(message.value).toBe("Back in 5 minutes");
    expect(count.value).toBe("60");
    expect((doc.querySelector(".k-btn-danger") as MiniElement).disabled).toBe(false);

    // closing gives the focus back to the button that opened it
    act(() => { doc.dispatchEvent(new MiniEvent("keydown", true, { key: "Escape" })); });
    expect(doc.querySelector(".wa-modal") === null).toBe(true);
    expect(where()).toBe('button "Stop the server"');
  });

  test("a field with autoFocus keeps the first focus, and refreshes don't move it", () => {
    const { live, opener } = mount(true);
    act(() => opener.click());
    expect(where()).toBe(MESSAGE);
    act(() => typeInto(fields()[1], "Saving now"));
    refresh(live, 3);
    expect(where()).toBe(MESSAGE);
    expect(fields()[1].value).toBe("Saving now");
    // closing gives the focus back to the button that opened it, not to the field that took it
    act(() => { doc.dispatchEvent(new MiniEvent("keydown", true, { key: "Escape" })); });
    expect(doc.querySelector(".wa-modal") === null).toBe(true);
    expect(where()).toBe('button "Stop the server"');
  });
});
