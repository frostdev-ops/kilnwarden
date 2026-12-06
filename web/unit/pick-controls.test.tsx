// The picker kit's controls (src/ui/pick) as they are first drawn: each is found by its label with the right role,
// says what is chosen, and keeps its helper buttons apart from the field's name. Drawn to text (no browser), so only
// what the first render holds is checked; what keys and pointers do is the logic's own test and the tours'.
import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { codeDigits } from "../src/ui/pick/CodeField";
import { rovingTarget } from "../src/ui/pick/field";
import { accepts, fileSize } from "../src/ui/pick/FileDrop";
import {
  ChipChoice, Chips, CodeField, Combo, DateTimePicker, DurationPicker, FileDrop, HoldToConfirm, MultiCombo, SecretField, Segmented, Stepper, Swatches, TimeList, TimePicker, TokenList,
} from "../src/ui/pick";
import { typedPart } from "../src/ui/pick/Time";

const nothing = () => undefined;
/** The markup, without the layout-effect notice React prints when a browser's document is around while drawing to text. */
function draw(el: ReactElement): string {
  const was = console.error;
  console.error = (...a: unknown[]) => { if (!String(a[0]).includes("useLayoutEffect")) was(...a); };
  try { return renderToStaticMarkup(el); } finally { console.error = was; }
}
/** The opening tags of `html` that carry `needle`. */
const tags = (html: string, needle: string) => (html.match(/<[a-z][^>]*>/g) ?? []).filter((t) => t.includes(needle));
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("each control, drawn", () => {
  test("Segmented: a radio group named by its label, one radio checked and in the tab order", () => {
    const html = draw(createElement(Segmented<"a" | "b" | "c">, { label: "Challenge", value: "b", onChange: nothing, options: [{ value: "a", label: "HTTP" }, { value: "b", label: "TLS" }, { value: "c", label: "DNS", disabled: true }], hint: "How the name is proved." }));
    const group = tags(html, 'role="radiogroup"')[0];
    const labelId = /aria-labelledby="([^"]+)"/.exec(group)![1];
    expect(html).toContain(`id="${labelId}">Challenge</span>`);
    expect(count(html, 'role="radio"')).toBe(3);
    expect(tags(html, 'aria-checked="true"').length).toBe(1);
    expect(tags(html, 'aria-checked="true"')[0]).toContain('tabindex="0"');
    expect(tags(html, 'aria-checked="false"').every((t) => t.includes('tabindex="-1"'))).toBe(true);
    expect(html).toContain("How the name is proved.");
  });
  test("Chips: a group of checkboxes; ChipChoice: a radio group", () => {
    const many = draw(createElement(Chips<string>, { label: "Roles", value: ["admin"], onChange: nothing, options: [{ value: "admin", label: "Admin" }, { value: "viewer", label: "Viewer" }] }));
    expect(tags(many, 'role="group"').length).toBe(1);
    expect(count(many, 'role="checkbox"')).toBe(2);
    expect(tags(many, 'aria-checked="true"').length).toBe(1);
    const one = draw(createElement(ChipChoice<string>, { label: "Grid", value: null, onChange: nothing, options: [{ value: "100", label: "100 m" }, { value: "250", label: "250 m" }] }));
    expect(tags(one, 'role="radiogroup"').length).toBe(1);
    // nothing chosen: the first one takes the Tab
    expect(tags(one, 'role="radio"').map((t) => /tabindex="(-?\d)"/.exec(t)![1])).toEqual(["0", "-1"]);
  });
  test("Combo: one combobox input named by the label, showing the chosen option; a value the list does not know is shown as it is", () => {
    const options = [{ value: "u1", label: "mara", sub: "admin" }, { value: "u2", label: "tobin" }];
    const html = draw(createElement(Combo<string>, { label: "User", value: "u1", onChange: nothing, options, clearable: true }));
    const input = tags(html, 'role="combobox"');
    expect(input.length).toBe(1);
    expect(input[0]).toContain('value="mara"');
    expect(input[0]).toContain('aria-expanded="false"');
    const id = /id="([^"]+)"/.exec(input[0])![1];
    expect(html).toContain(`for="${id}"`);
    expect(tags(html, 'aria-label="Clear"').length).toBe(1);
    const raw = draw(createElement(Combo<string>, { label: "Time zone", value: "Mars/Olympus", onChange: nothing, options, allowCustom: { hint: "A zone id the server knows." } }));
    expect(tags(raw, 'role="combobox"')[0]).toContain('value="Mars/Olympus"');
    expect(tags(raw, 'role="combobox"')[0]).toContain("kw-mono");
  });
  test("MultiCombo: the chosen ones as chips, each with its own remove button", () => {
    const html = draw(createElement(MultiCombo<string>, { label: "Denied commands", value: ["kick", "custom.node"], onChange: nothing, options: [{ value: "kick", label: "/kick" }, { value: "ban", label: "/ban" }] }));
    expect(tags(html, 'role="combobox"').length).toBe(1);
    expect(tags(html, 'aria-label="Remove /kick"').length).toBe(1);
    expect(tags(html, 'aria-label="Remove custom.node"').length).toBe(1);
  });
  test("Stepper: a spin button with its range, its value and unit, and the less and more buttons out of the tab order", () => {
    const html = draw(createElement(Stepper, { label: "Port", value: 8443, onChange: nothing, min: 0, max: 65535, unit: "tcp", presets: [{ value: 443, label: "443" }, { value: 8443, label: "8443" }] }));
    const spin = tags(html, 'role="spinbutton"')[0];
    expect(spin).toContain('aria-valuenow="8443"');
    expect(spin).toContain('aria-valuemin="0"');
    expect(spin).toContain('aria-valuemax="65535"');
    expect(spin).toContain('value="8443"');
    for (const name of ["Less", "More"]) expect(tags(html, `aria-label="${name}"`)[0]).toContain('tabindex="-1"');
    expect(tags(html, 'aria-pressed="true"').length).toBe(1);
    // at the end of its range the button that would leave it is off
    const end = draw(createElement(Stepper, { label: "Restarts", value: 10, onChange: nothing, min: 1, max: 10 }));
    expect(tags(end, 'aria-label="More"')[0]).toContain("disabled");
    expect(tags(end, 'aria-label="Less"')[0]).not.toContain("disabled");
  });
  test("DurationPicker: the amount in the largest unit that fits, the units the range reaches, the usual lengths", () => {
    const html = draw(createElement(DurationPicker, { label: "Countdown", value: 300, onChange: nothing, unit: "s", min: 0, max: 3600, presets: [0, 30, 60, 300, 600] }));
    expect(tags(html, 'role="spinbutton"')[0]).toContain('value="5"');
    const unit = tags(html, 'aria-label="Unit"');
    expect(unit.length).toBe(1);
    expect(count(html, 'role="radio"')).toBe(3);
    for (const label of ["0 s", "30 s", "1 min", "5 min", "10 min"]) expect(html).toContain(`>${label}</button>`);
    // a range under a minute has nothing to choose
    const short = draw(createElement(DurationPicker, { label: "Wait", value: 10, onChange: nothing, unit: "s", min: 1, max: 30 }));
    expect(count(short, 'role="radio"')).toBe(0);
  });
  test("TimeList and TimePicker: times as chips with remove buttons; one time as hours and minutes", () => {
    const list = draw(createElement(TimeList, { label: "Times", value: ["06:00", "18:30"], onChange: nothing }));
    expect(tags(list, 'role="group"').length).toBe(1);
    expect(tags(list, 'aria-label="Remove 06:00"').length).toBe(1);
    expect(list).toContain("Add a time");
    const one = draw(createElement(TimePicker, { label: "time", value: "07:30", onChange: nothing }));
    expect(tags(one, 'aria-label="time hours"')[0]).toContain('value="07"');
    expect(tags(one, 'aria-label="time minutes"')[0]).toContain('value="30"');
    expect(tags(one, 'aria-label="Pick from the grid"').length).toBe(1);
  });
  test("DateTimePicker: a read-only box that opens a dialog", () => {
    const html = draw(createElement(DateTimePicker, { label: "At", value: "2026-11-29T06:05", onChange: nothing }));
    const input = tags(html, 'role="combobox"')[0];
    expect(input).toContain("readonly");
    expect(input).toContain('aria-haspopup="dialog"');
    expect(/value="[^"]*2026[^"]*"/.test(input)).toBe(true);
  });
  test("Swatches: a radio group of colours named by their names, the chosen one checked, the hex behind Advanced", () => {
    const colors = [{ value: "#ff6a1a", label: "Ember" }, { value: "#17c8f4", label: "Frost" }];
    const html = draw(createElement(Swatches, { label: "Accent colour", value: "#17C8F4", onChange: nothing, colors, allowNone: { label: "Kiln's own" } }));
    expect(tags(html, 'aria-label="Frost"')[0]).toContain('aria-checked="true"');
    expect(tags(html, 'aria-label="Ember"')[0]).toContain('aria-checked="false"');
    expect(tags(html, "aria-label=\"Kiln&#x27;s own\"").length).toBe(1);
    expect(html).toContain("<summary>Advanced</summary>");
    // a colour that is not one of them is the custom one
    const own = draw(createElement(Swatches, { label: "Accent colour", value: "#123456", onChange: nothing, colors }));
    expect(tags(own, 'aria-label="Custom, #123456"')[0]).toContain('aria-checked="true"');
  });
  test("TokenList, FileDrop, CodeField and SecretField: one real input each, named by the label", () => {
    const tokens = draw(createElement(TokenList, { label: "Who may connect", value: ["10.0.0.0/8"], onChange: nothing, suggestions: [{ value: "127.0.0.1" }] }));
    // Only committed chips are sent. A rejected replacement must prevent the enclosing settings form from saving an empty list.
    const input = tags(tokens, 'type="text"')[0];
    const pattern = input.match(/ pattern="([^"]*)"/)?.[1];
    expect(pattern).toBeDefined();
    expect(new RegExp(`^(?:${pattern})$`).test("192.0.2.0/33")).toBe(false);
    expect(new RegExp(`^(?:${pattern})$`).test("")).toBe(true);
    expect(tags(tokens, 'aria-label="Remove 10.0.0.0/8"').length).toBe(1);
    expect(tags(tokens, 'aria-label="Add 127.0.0.1"').length).toBe(1);
    const file = draw(createElement(FileDrop, { label: "Mod zip", accept: ".zip", file: null, onChange: nothing }));
    expect(tags(file, 'type="file"')[0]).toContain('accept=".zip"');
    expect(file).toContain(`for="${/id="([^"]+)"/.exec(tags(file, 'type="file"')[0])![1]}"`);
    const code = draw(createElement(CodeField, { label: "Authenticator code", value: "12 34", onChange: nothing }));
    expect(tags(code, 'inputMode="numeric"')[0]).toContain('value="1234"');
    expect(tags(code, 'inputMode="numeric"')[0]).toContain('autoComplete="one-time-code"');
    expect(count(code, "kw-code-cell")).toBe(6 + 1); // six cells and their row
    const secret = draw(createElement(SecretField, { label: "Password", value: "hunter2", onChange: nothing, meter: { min: 12 } }));
    expect(tags(secret, 'type="password"').length).toBe(1);
    expect(tags(secret, 'aria-label="Show the characters"')[0]).toContain('aria-pressed="false"');
    expect(secret).toContain("7 of 12 characters");
    expect(draw(createElement(SecretField, { label: "Password", value: "a-long-enough-one", onChange: nothing, meter: { min: 12 } }))).toContain("Long enough");
  });
  test("HoldToConfirm: a button with its words, and a line for what it says back", () => {
    const html = draw(createElement(HoldToConfirm, { onConfirm: nothing, hint: "Hold the button for a second.", children: "Hold to delete" }));
    expect(html).toContain("Hold to delete");
    expect(tags(html, "k-btn-danger").length).toBe(1);
    expect(tags(html, 'role="status"').length).toBe(1);
    expect(html).toContain("Hold the button for a second.");
    expect(tags(draw(createElement(HoldToConfirm, { onConfirm: nothing, busy: true, children: "Hold to restart", kind: "primary" })), "k-btn-primary")[0]).toContain("disabled");
  });
  test("HoldToConfirm: a screen reader is told before the first press that two presses do it too", () => {
    const html = draw(createElement(HoldToConfirm, { onConfirm: nothing, children: "Hold to delete" }));
    const button = tags(html, "kw-hold ")[0] ?? tags(html, 'class="k-btn')[0];
    const ids = /aria-describedby="([^"]+)"/.exec(button)?.[1].split(" ") ?? [];
    const said = ids.map((id) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? "").join(" ");
    expect(said).toMatch(/press it twice/i);
  });
  test("HoldToConfirm: a finger that lands on the button can still scroll the page (no touch-action: none)", async () => {
    const css = await Bun.file(new URL("../src/theme/pick.css", import.meta.url)).text();
    const rule = /\.kw-hold\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("touch-action");
    expect(rule).not.toMatch(/touch-action:\s*none/);
  });
  test("a helper button's name never holds the field's label, so the label finds one control", () => {
    const html = draw(createElement("div", null,
      createElement(SecretField, { label: "Temporary password", value: "", onChange: nothing }),
      createElement(Stepper, { label: "Port", value: 1, onChange: nothing }),
      createElement(Combo<string>, { label: "Player", value: "p", onChange: nothing, options: [{ value: "p", label: "Brannoc" }], clearable: true })));
    for (const label of ["Temporary password", "Port", "Player"]) expect((html.match(/aria-label="([^"]*)"/g) ?? []).filter((a) => a.toLowerCase().includes(label.toLowerCase()))).toEqual([]);
  });
});

describe("small rules of the controls", () => {
  test("arrow keys among a group's buttons wrap; in a grid Up and Down move by rows and stop at the edges", () => {
    expect(rovingTarget("ArrowRight", 2, 3)).toBe(0);
    expect(rovingTarget("ArrowLeft", 0, 3)).toBe(2);
    expect(rovingTarget("Home", 2, 3)).toBe(0);
    expect(rovingTarget("End", 0, 3)).toBe(2);
    expect(rovingTarget("ArrowDown", 3, 24, 6)).toBe(9);
    expect(rovingTarget("ArrowDown", 20, 24, 6)).toBe(20);
    expect(rovingTarget("ArrowUp", 3, 24, 6)).toBe(3);
    expect(rovingTarget("a", 0, 3)).toBeNull();
    expect(rovingTarget("ArrowRight", 0, 0)).toBeNull();
  });
  test("two digits typed into an hours or minutes box", () => {
    expect(typedPart("2", 23)).toBe(2);
    expect(typedPart("023", 23)).toBe(23);
    expect(typedPart("029", 23)).toBe(9);
    expect(typedPart("073", 59)).toBe(3);
    expect(typedPart("045", 59)).toBe(45);
    expect(typedPart("", 59)).toBeNull();
    expect(typedPart("ab", 59)).toBeNull();
  });
  test("a code is its digits, no more than it has", () => {
    expect(codeDigits("123 456", 6)).toBe("123456");
    expect(codeDigits("12-34-56-78", 6)).toBe("123456");
    expect(codeDigits("abc", 6)).toBe("");
  });
  test("a file's size, and whether a zone takes it", () => {
    expect(fileSize(812)).toBe("812 B");
    expect(fileSize(14_540)).toBe("14.2 KB");
    expect(fileSize(3_565_158)).toBe("3.4 MB");
    expect(fileSize(-1)).toBe("");
    expect(accepts(".zip,application/zip", "Mod.ZIP", "")).toBe(true);
    expect(accepts(".zip,application/zip", "mod", "application/zip")).toBe(true);
    expect(accepts(".zip", "mod.dll", "application/octet-stream")).toBe(false);
    expect(accepts(".zip,.kiln,application/zip", "cool-mod-1.2.0.kiln", "")).toBe(true); // 0.3.0: a mod's .kiln package
    expect(accepts("image/*", "logo.png", "image/png")).toBe(true);
    expect(accepts(undefined, "anything", "")).toBe(true);
  });
});
