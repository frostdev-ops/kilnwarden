import { expect, test } from "bun:test";
import { install, type as typeInto } from "./minidom";
import { token } from "../src/commands/line";
import type { CommandNode } from "@kiln/admin-ui";

test("the command line uses exactly the number in the field, including omitted and invalid values", async () => {
  const doc = install();
  const { act, useState } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { NumberInput } = await import("../src/commands/NumberInput");
  const root = createRoot(doc.body.appendChild(doc.createElement("div")) as unknown as HTMLElement);
  let argument = "";
  function Form({ node }: { node: CommandNode }) {
    const [text, setText] = useState("");
    argument = text;
    return <NumberInput label="Amount" value={text} onChange={setText} node={node} whole placeholder="" />;
  }
  try {
    for (const node of [{ type: "long" }, { type: "int", min: 1, max: 10 }]) {
      act(() => root.render(<Form key={node.type} node={{ kind: "argument", name: "amount", ...node }} />));
      const input = doc.body.querySelector("input")!;
      act(() => input.focus());
      const text = node.type === "long" ? "9007199254740993" : "5";
      act(() => typeInto(input, text));
      expect(argument).toBe(text);
      if (node.type === "int") {
        act(() => typeInto(input, "50"));
        expect(token({ kind: "argument", name: "amount", ...node }, "amount", argument).problem).toBeTruthy();
      }
      act(() => typeInto(input, ""));
      act(() => input.blur());
      expect(argument).toBe("");
    }
  } finally { act(() => root.unmount()); }
});
