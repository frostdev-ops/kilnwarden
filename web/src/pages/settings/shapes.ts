// The shapes of what the settings pages take as lists and ids, each as a check that answers with a sentence (or null
// when the value will do), and the accent colours offered on the Branding tab. The server checks everything again;
// these only keep an obvious slip out of a list before it is saved. Pure, for the unit test.

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i;

/** An IPv4 address. */
export const isIpv4 = (s: string) => V4.test(s);

/** An IPv6 address as people write it: hex groups and colons, "::" once, an IPv4 tail allowed. */
export function isIpv6(s: string): boolean {
  if (!s.includes(":") || /[^0-9a-f:.]/i.test(s) || s.includes(":::")) return false;
  const halves = s.split("::");
  if (halves.length > 2) return false;
  const groups = halves.flatMap((h) => (h === "" ? [] : h.split(":")));
  if (groups.some((g) => g === "")) return false;
  let count = 0;
  for (const [i, g] of groups.entries()) {
    if (g.includes(".")) {
      // an IPv4 tail takes the last two groups' place
      if (i !== groups.length - 1 || !isIpv4(g)) return false;
      count += 2;
    } else if (/^[0-9a-f]{1,4}$/i.test(g)) count += 1;
    else return false;
  }
  return halves.length === 2 ? count <= 7 : count === 8;
}

export const isIp = (s: string) => isIpv4(s) || isIpv6(s);

/** A DNS name: labels of letters, digits and dashes between dots, 253 characters at most. */
export function isDnsName(s: string): boolean {
  if (s.length < 1 || s.length > 253) return false;
  return s.replace(/\.$/, "").split(".").every((l) => LABEL.test(l));
}

/** A name or address a browser may ask the panel for (the Host header): a DNS name, localhost or an IP address. */
export function hostProblem(item: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(item)) return "Only the name, without https:// in front.";
  if (/[/?#]/.test(item)) return "Only the name, without a path.";
  if (/\s/.test(item)) return "A name has no spaces.";
  const bare = item.replace(/^\[(.*)\]$/, "$1");
  if (isIp(bare) || isDnsName(item)) return null;
  if (/:\d+$/.test(item)) return "Only the name, without a port.";
  return "A name such as panel.example.com, or an IP address.";
}

/** A name a certificate authority will certify: a DNS name with a dot, no wildcard, no IP address, not localhost. */
export function certNameProblem(item: string): string | null {
  if (item.includes("*")) return "No wildcards: one name for each address.";
  if (isIp(item.replace(/^\[(.*)\]$/, "$1"))) return "A DNS name: certificate authorities do not certify IP addresses here.";
  const basic = hostProblem(item);
  if (basic) return basic;
  const name = item.toLowerCase().replace(/\.$/, "");
  if (name === "localhost" || name.endsWith(".localhost")) return "Not localhost: a name others can look up.";
  if (!name.includes(".") || item.includes("_")) return "A full DNS name such as panel.example.com.";
  return null;
}

/** An address, or a range of them as a prefix (192.168.1.0/24, fd00::/8). */
export function addressRangeProblem(item: string): string | null {
  const [addr, prefix, more] = item.split("/");
  if (more !== undefined) return "An address or a range such as 192.168.1.0/24.";
  const v4 = isIpv4(addr), v6 = isIpv6(addr);
  if (!v4 && !v6) return "An address or a range such as 192.168.1.0/24.";
  if (prefix === undefined) return null;
  if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (v4 ? 32 : 128)) return `The part after the slash is 0 to ${v4 ? 32 : 128}.`;
  return null;
}

/** An https origin: https://name, a port if it has one, nothing after it. */
export function originProblem(item: string): string | null {
  let u: URL;
  try {
    u = new URL(item);
  } catch {
    return "An https origin such as https://frostdev.io.";
  }
  if (u.protocol !== "https:") return "It starts with https://.";
  if (u.username || u.password) return "No name or password in it.";
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return "Only the origin: nothing after the name (and its port).";
  return null;
}

/** A Discord id (a server's, a role's): digits only, 5 to 20 of them. */
export function discordIdProblem(item: string): string | null {
  if (!/^\d+$/.test(item)) return "A Discord id is digits only (right-click, Copy ID).";
  if (item.length < 5 || item.length > 20) return "A Discord id has 5 to 20 digits.";
  return null;
}

/** A Kiln permission group's name, as kiln/config/permissions.json has it. */
export function groupNameProblem(item: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(item) ? null : "Letters, digits, dots, dashes and underscores, starting with a letter or digit.";
}

/** The name this browser reached the panel by, when it is a DNS name worth offering (not localhost, not an IP address). */
export function ownHostName(hostname: string): string | null {
  const h = hostname.toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".localhost") || isIp(h.replace(/^\[(.*)\]$/, "$1")) || !isDnsName(h) || !h.includes(".")) return null;
  return h;
}

/** Names to offer for a list, each once, without the ones that are not names. */
export function nameSuggestions(...names: (string | null | undefined)[]): { value: string }[] {
  return [...new Set(names.filter((n): n is string => !!n))].map((value) => ({ value }));
}

// ---------------------------------------------------------------- the accent colours

/** The stone a button's text and the accent as text are read on (theme/tokens.css: --kw-on-ember, --kw-stone-2). */
export const ON_ACCENT = "#1a0a03";
export const STONE = "#1a1816";

/** Accents that read well both ways: dark text on them as a button (AA), and they themselves as text and icons on the
 * panel's stone (AA). The first is Kiln's own. */
export const ACCENTS: { value: string; label: string }[] = [
  { value: "#ff6a1a", label: "Ember" },
  { value: "#f5b83d", label: "Gold" },
  { value: "#a3d154", label: "Moss" },
  { value: "#4fd08a", label: "Jade" },
  { value: "#36c9c0", label: "Teal" },
  { value: "#4db5f5", label: "Sky" },
  { value: "#8f9bff", label: "Iris" },
  { value: "#c08cff", label: "Amethyst" },
  { value: "#ff7aa8", label: "Rose" },
  { value: "#ff6b5e", label: "Coral" },
];

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

/** The WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** What a custom accent is like to read, said under the picker: null when it reads well both ways. */
export function accentWarning(hex: string | null): string | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  if (contrast(hex, ON_ACCENT) < 4.5) return "This colour is dark: the words on buttons of this colour will be hard to read.";
  if (contrast(hex, STONE) < 3) return "This colour is close to the panel's ground: marks in it will be hard to see.";
  return null;
}

// ---------------------------------------------------------------- amounts

/** Bytes as people say them, for a field's hint: 1024 -> "1 KiB", 1048576 -> "1 MiB", 1500 -> "1.5 KiB". */
export function bytesLabel(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} bytes`;
  const units = ["KiB", "MiB", "GiB"];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${Number.isInteger(v) ? v : Number(v.toFixed(v >= 100 ? 0 : 1))} ${units[i]}`;
}

/** Milliseconds as people say them: 500 -> "0.5 s", 10000 -> "10 s", 120000 -> "2 min". */
export function msLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 60_000 || ms % 60_000 !== 0) return `${Number((ms / 1000).toFixed(1))} s`;
  return `${ms / 60_000} min`;
}
