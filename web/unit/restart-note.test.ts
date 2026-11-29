// 0.1.7 (AlphaNovaLight, GTXGaming): on rented hosts the host's own watchdog starts the server again after Kilnwarden's
// Stop, so the Stop (or Restart) dialog says so plainly. Text only: the button still saves and stops the server.
import { expect, test } from "bun:test";
import { hostRestartNote } from "../src/api/ops";

const HOST_SAYS = "Your host starts the server again when it stops. To keep it off, use your host's own panel; to restart it, use Restart.";
const HOSTED_UNKNOWN = "On a rented host, the host usually starts the server again when it stops. To keep it off, use your host's own panel.";

test("the host brings the server back (via host, KILN_RESTART=host): the dialog says so, wherever the panel is reached", () => {
  expect(hostRestartNote({ supported: "supported", via: "host" }, "shroudscrappers420.kiln.nexus")).toBe(HOST_SAYS);
  expect(hostRestartNote({ supported: "supported", via: "host" }, "192.168.1.20")).toBe(HOST_SAYS);
  // no Restart in the panel without a known route: the note leaves that part out
  expect(hostRestartNote({ supported: "unknown", via: "host" }, "192.168.1.20")).toBe("Your host starts the server again when it stops. To keep it off, use your host's own panel.");
});

test("the restart route is unknown on a hosted (kiln.nexus) panel: the Stop dialog warns that the host may start it again", () => {
  expect(hostRestartNote({ supported: "unknown", via: null }, "shroudscrappers420.kiln.nexus")).toBe(HOSTED_UNKNOWN);
  expect(hostRestartNote(null, "Shroudscrappers420.Kiln.Nexus.")).toBe(HOSTED_UNKNOWN);
});

test("no note where the panel knows better: kilnctl's unit, the launcher, supervise, or an unknown route on the owner's own address", () => {
  for (const via of ["kilnctl", "launcher", "supervise", "systemd"]) expect(hostRestartNote({ supported: "supported", via }, "myserver.kiln.nexus")).toBeNull();
  expect(hostRestartNote({ supported: "unknown", via: null }, "panel.example.com")).toBeNull();
  expect(hostRestartNote({ supported: "unknown", via: null }, "127.0.0.1")).toBeNull();
  expect(hostRestartNote(undefined, "kiln.nexus.example.com")).toBeNull();
});
