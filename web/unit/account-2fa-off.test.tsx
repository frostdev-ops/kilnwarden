// Turning two-factor off takes the password and a code: the app's six digits, or one of the recovery codes (the server
// takes either there, so whoever lost their phone can still turn it off). 0.2.1's six-digit cells kept the letters of a
// recovery code out; the step offers the recovery code as its own box again.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { act, StrictMode } from "react";
import { install } from "./minidom";
import { RecoveryCodes, TwoFactorOffCode } from "../src/pages/Account";

const nothing = () => undefined;
const inputs = (html: string) => html.match(/<input[^>]*>/g) ?? [];

describe("the code that turns two-factor off", () => {
  test("the app's code by default, with a way to a recovery code instead", () => {
    const html = renderToStaticMarkup(<TwoFactorOffCode value="123456" onChange={nothing} recovery={false} onRecovery={nothing} />);
    expect(html).toContain("Code from your authenticator app");
    expect(inputs(html).some((i) => i.includes('inputMode="numeric"') || i.includes('inputmode="numeric"'))).toBe(true);
    expect(html).toContain("Use a recovery code instead");
  });
  test("a recovery code keeps its letters and its dash", () => {
    const html = renderToStaticMarkup(<TwoFactorOffCode value="ABCDE-FGHJK" onChange={nothing} recovery onRecovery={nothing} />);
    expect(html).toContain("Recovery code");
    expect(inputs(html).some((i) => i.includes('value="ABCDE-FGHJK"'))).toBe(true);
    expect(html).toContain("Use the code from my app");
  });
});

test("the recovery-code download stays live through StrictMode setup and is revoked when dismissed", async () => {
  const doc = install();
  const { createRoot } = await import("react-dom/client");
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  const codes = ["ABCDE-FGHJK", "LMNPQ-RSTVW"];
  let href = "";
  try {
    act(() => root.render(<StrictMode><RecoveryCodes codes={codes} onSaved={nothing} /></StrictMode>));
    href = container.querySelector("a[download]")!.getAttribute("href")!;
    expect(href).toStartWith("blob:");
    expect(await (await fetch(href)).text()).toBe(codes.join("\n") + "\n");
  } finally {
    act(() => root.unmount());
    doc.body.removeChild(container);
  }
  await expect(fetch(href)).rejects.toThrow();
});
