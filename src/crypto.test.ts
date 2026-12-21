import { describe, it, expect, vi, afterEach } from "vitest";
import { randomCodeVerifier } from "./crypto";

describe("randomCodeVerifier rejection sampling (G32-②)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("skips rejected bytes (>=198) across batches and returns 43 unreserved chars", () => {
    const batches = [
      Uint8Array.from([198, 199, 255, ...new Array(40).fill(0)]),
      Uint8Array.from([0, 0, 0]),
    ];
    let call = 0;
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((array: any) => {
      const source = batches[call++];
      array.set(source);
      return array;
    });

    const verifier = randomCodeVerifier();
    expect(verifier).toBe("A".repeat(43));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("maps accepted bytes with modulo alphabet length and preserves shape", () => {
    vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((array: any) => {
      for (let i = 0; i < array.length; i++) array[i] = i;
      return array;
    });
    const verifier = randomCodeVerifier();
    expect(verifier).toHaveLength(43);
    expect(verifier).toMatch(/^[A-Za-z0-9._~-]+$/);
  });
});
