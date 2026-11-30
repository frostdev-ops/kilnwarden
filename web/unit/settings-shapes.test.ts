import { describe, expect, test } from "bun:test";
import {
  ACCENTS, ON_ACCENT, STONE, accentWarning, addressRangeProblem, bytesLabel, certNameProblem, contrast, discordIdProblem, groupNameProblem, hostProblem, isIpv6, msLabel,
  nameSuggestions, originProblem, ownHostName,
} from "../src/pages/settings/shapes";

describe("the settings lists' shapes", () => {
  test("host names: DNS names, localhost and IP addresses; no scheme, path, port or spaces", () => {
    for (const ok of ["panel.example.com", "localhost", "my-server", "embervale.kiln.nexus", "192.168.1.20", "::1", "[fd00::1]", "a_b.example.com"]) expect(hostProblem(ok)).toBeNull();
    expect(hostProblem("https://panel.example.com")).toMatch(/without https/);
    expect(hostProblem("panel.example.com/admin")).toMatch(/without a path/);
    expect(hostProblem("panel.example.com:8443")).toMatch(/without a port/);
    expect(hostProblem("my panel")).toMatch(/no spaces/);
    expect(hostProblem("-bad-.example.com")).not.toBeNull();
  });

  test("names to certify: full DNS names only", () => {
    for (const ok of ["panel.example.com", "embervale.kiln.nexus", "A.B.example.org"]) expect(certNameProblem(ok)).toBeNull();
    expect(certNameProblem("*.example.com")).toMatch(/wildcards/);
    expect(certNameProblem("192.168.1.20")).toMatch(/IP addresses/);
    expect(certNameProblem("localhost")).toMatch(/localhost/);
    expect(certNameProblem("panel.localhost")).toMatch(/localhost/);
    expect(certNameProblem("myserver")).toMatch(/full DNS name/);
    expect(certNameProblem("https://panel.example.com")).toMatch(/without https/);
  });

  test("addresses and ranges, IPv4 and IPv6", () => {
    for (const ok of ["192.168.1.20", "192.168.1.0/24", "10.0.0.0/8", "0.0.0.0/0", "::1", "fd00::/8", "2001:db8::1/64", "::ffff:192.168.1.1", "1:2:3:4:5:6:7:8"]) expect(addressRangeProblem(ok)).toBeNull();
    for (const bad of ["192.168.1", "256.1.1.1", "192.168.1.0/33", "fd00::/129", "example.com", "1.2.3.4/5/6", "1:2:3:4:5:6:7:8:9", "1::2::3", "12345::"]) expect(addressRangeProblem(bad)).not.toBeNull();
    expect(addressRangeProblem("192.168.1.0/40")).toMatch(/0 to 32/);
    expect(isIpv6("::")).toBe(true);
    expect(isIpv6("1.2.3.4")).toBe(false);
  });

  test("origins: https, a name, a port, nothing more", () => {
    for (const ok of ["https://frostdev.io", "https://relay.example.com:8443", "https://frostdev.io/"]) expect(originProblem(ok)).toBeNull();
    expect(originProblem("http://frostdev.io")).toMatch(/https/);
    expect(originProblem("https://frostdev.io/kiln")).toMatch(/Only the origin/);
    expect(originProblem("https://user:pw@frostdev.io")).toMatch(/No name or password/);
    expect(originProblem("frostdev.io")).toMatch(/https origin/);
  });

  test("Discord ids and permission groups, as the server reads them", () => {
    expect(discordIdProblem("1568454645683195976")).toBeNull();
    expect(discordIdProblem("12345")).toBeNull();
    expect(discordIdProblem("1234")).toMatch(/5 to 20/);
    expect(discordIdProblem("moderators")).toMatch(/digits only/);
    expect(groupNameProblem("admins")).toBeNull();
    expect(groupNameProblem("vip.gold_2")).toBeNull();
    expect(groupNameProblem("_x")).not.toBeNull();
    expect(groupNameProblem("has space")).not.toBeNull();
  });

  test("the name this browser used is offered only when it is a real DNS name", () => {
    expect(ownHostName("panel.example.com")).toBe("panel.example.com");
    expect(ownHostName("Embervale.Kiln.Nexus")).toBe("embervale.kiln.nexus");
    for (const no of ["localhost", "127.0.0.1", "[::1]", "myserver", ""]) expect(ownHostName(no)).toBeNull();
    expect(nameSuggestions("a.example.com", null, "a.example.com", undefined, "b.example.com")).toEqual([{ value: "a.example.com" }, { value: "b.example.com" }]);
  });
});

describe("the accent colours", () => {
  test("every offered accent reads well as a button's ground and as text on the stone (WCAG AA)", () => {
    expect(ACCENTS.length).toBeGreaterThanOrEqual(8);
    expect(ACCENTS.length).toBeLessThanOrEqual(10);
    expect(ACCENTS[0]).toEqual({ value: "#ff6a1a", label: "Ember" });
    for (const a of ACCENTS) {
      expect(a.value).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrast(a.value, ON_ACCENT), `${a.label} under dark text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.value, STONE), `${a.label} on the stone`).toBeGreaterThanOrEqual(4.5);
      expect(accentWarning(a.value)).toBeNull();
    }
    expect(new Set(ACCENTS.map((a) => a.value)).size).toBe(ACCENTS.length);
    expect(new Set(ACCENTS.map((a) => a.label)).size).toBe(ACCENTS.length);
  });

  test("a custom colour that is hard to read says so", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(accentWarning("#3a1a8f")).toMatch(/dark/);
    expect(accentWarning("#ff6a1a")).toBeNull();
    expect(accentWarning(null)).toBeNull();
    expect(accentWarning("#12")).toBeNull();
  });
});

describe("amounts as people say them", () => {
  test("bytes and milliseconds", () => {
    expect(bytesLabel(512)).toBe("512 bytes");
    expect(bytesLabel(1024)).toBe("1 KiB");
    expect(bytesLabel(1536)).toBe("1.5 KiB");
    expect(bytesLabel(1048576)).toBe("1 MiB");
    expect(bytesLabel(67108864)).toBe("64 MiB");
    expect(msLabel(500)).toBe("0.5 s");
    expect(msLabel(10000)).toBe("10 s");
    expect(msLabel(120000)).toBe("2 min");
    expect(msLabel(90000)).toBe("90 s");
  });
});
