import { describe, expect, it } from "vitest";
import { openSealed, sealBytes } from "./seal.js";

const key = new Uint8Array(32).fill(7);

describe("backup seal", () => {
  it("round-trips plaintext and rejects a flipped byte or the wrong key", () => {
    const plain = Buffer.from("manifest-line\n");
    expect(openSealed(key, sealBytes(key, Buffer.alloc(0))).length).toBe(0);
    const sealed = sealBytes(key, plain);
    expect(sealed.subarray(0, 4).toString("utf8")).toBe("ubk1");
    expect(openSealed(key, sealed).equals(plain)).toBe(true);
    const flipped = Buffer.from(sealed);
    flipped[flipped.length - 1] ^= 0xff;
    expect(() => openSealed(key, flipped)).toThrow("backup_key_rejected");
    expect(() => openSealed(new Uint8Array(32).fill(8), sealed)).toThrow(
      "backup_key_rejected",
    );
  });
});
