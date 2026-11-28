import { expect, test } from "bun:test";
import { sha256Hex } from "../src/api/ops";
import { Sha256 } from "../src/api/sha256";

const hex = (b: Uint8Array) => new Sha256().update(b).hex();
const enc = (s: string) => new TextEncoder().encode(s);

test("the NIST vectors", () => {
  expect(hex(enc(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(hex(enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(hex(enc("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  const million = new Sha256();
  const a = enc("a".repeat(1000));
  for (let i = 0; i < 1000; i++) million.update(a);
  expect(million.hex()).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
});

test("pieces of any size give WebCrypto's digest", async () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 4096 + 13]) {
    const data = new Uint8Array(n).map(() => Math.floor(rnd() * 256));
    const want = await sha256Hex(data);
    expect(hex(data)).toBe(want);
    const h = new Sha256();
    for (let off = 0; off < n;) {
      const step = 1 + Math.floor(rnd() * 97);
      h.update(data.subarray(off, Math.min(n, off + step)));
      off += step;
    }
    expect(h.hex()).toBe(want);
  }
});

test("a finished digest can't be fed again", () => {
  const h = new Sha256();
  h.update(enc("x"));
  h.hex();
  expect(() => h.update(enc("y"))).toThrow();
  expect(() => h.digest()).toThrow();
});
