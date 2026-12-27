import { Keypair, StrKey } from "@stellar/stellar-sdk/base";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classify, encodeMuxed, encodeMuxedContract, MAX_ID, SluiceError, type ProblemCode } from "../src/index.js";
import { newAccount, newAddresses, newContract } from "./fixtures.js";

function codeOf(run: () => unknown): ProblemCode | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof SluiceError) return error.code;
    throw error;
  }
  return undefined;
}

describe("classify", () => {
  const a = newAddresses(987654321n);

  it.each([
    ["classic", a.classic, a.account, undefined],
    ["muxed", a.muxed, a.account, 987654321n],
    ["contract", a.contract, a.contract, undefined],
    ["muxed-contract", a["muxed-contract"], a.contract, 987654321n],
  ] as const)("reads a %s address", (destinationClass, address, base, id) => {
    const result = classify(address);
    expect(result.class).toBe(destinationClass);
    expect(result.address).toBe(address);
    expect(result.base).toBe(base);
    expect(result.id).toBe(id);
  });

  it("ignores whitespace picked up when pasting", () => {
    expect(classify(`  ${a.classic}\n`).address).toBe(a.classic);
  });

  it("agrees with the published SEP-23 vectors", () => {
    const base = "CA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUWDA";
    expect(classify("WA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAAWWC")).toMatchObject({ base, id: 0n });
    expect(classify("WA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVAAAAAAAAAAAACWJY")).toMatchObject({ base, id: 2n ** 63n });
  });

  it.each([
    ["nothing", "", "ADDRESS_EMPTY"],
    ["only spaces", "   ", "ADDRESS_EMPTY"],
    ["another network's address", "0x52908400098527886E0F7030069857D2E4169EE7", "ADDRESS_UNRECOGNISED"],
    ["a name", "customer 4242", "ADDRESS_UNRECOGNISED"],
    ["a truncated address", a["muxed-contract"].slice(0, -1), "ADDRESS_MISTYPED"],
    ["a lower-cased address", a.classic.toLowerCase(), "ADDRESS_MISTYPED"],
    ["a W address with a bad checksum", "WA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAAWWA", "ADDRESS_MISTYPED"],
    ["a W address with stray trailing bits", "WA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAAWWD", "ADDRESS_MISTYPED"],
    ["a secret key", Keypair.random().secret(), "ADDRESS_IS_SECRET"],
    ["a liquidity pool", StrKey.encodeLiquidityPool(crypto.getRandomValues(new Uint8Array(32))), "ADDRESS_UNSUPPORTED"],
  ] as const)("refuses %s", (_, input, code) => {
    expect(codeOf(() => classify(input))).toBe(code);
  });

  it("never repeats a secret key in the error", () => {
    const secret = Keypair.random().secret();
    try {
      classify(secret);
      expect.unreachable();
    } catch (error) {
      expect(JSON.stringify([(error as SluiceError).problem, (error as Error).message])).not.toContain(secret);
    }
  });

  it("notices any single wrong character", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    fc.assert(
      fc.property(fc.nat({ max: 68 }), fc.nat({ max: 31 }), (position, replacement) => {
        const original = a["muxed-contract"];
        const changed = original.slice(0, position) + alphabet[replacement] + original.slice(position + 1);
        fc.pre(changed !== original);
        expect(codeOf(() => classify(changed))).toBeDefined();
      }),
    );
  });
});

describe("encoding round trip", () => {
  const bytes32 = fc.uint8Array({ minLength: 32, maxLength: 32 });
  const id = fc.bigInt({ min: 0n, max: MAX_ID });

  it("returns the contract and id exactly, for any contract and id", () => {
    fc.assert(
      fc.property(bytes32, id, (raw, n) => {
        const contract = StrKey.encodeContract(raw);
        expect(classify(encodeMuxedContract(contract, n))).toMatchObject({ class: "muxed-contract", base: contract, id: n });
      }),
      { examples: [[new Uint8Array(32), 0n], [new Uint8Array(32).fill(255), MAX_ID]] },
    );
  });

  it("returns the account and id exactly, for any id", () => {
    const account = newAccount();
    fc.assert(
      fc.property(id, (n) => {
        expect(classify(encodeMuxed(account, n))).toMatchObject({ class: "muxed", base: account, id: n });
      }),
      { examples: [[0n], [MAX_ID]] },
    );
  });

  it.each([-1n, MAX_ID + 1n])("refuses %s, which does not fit", (n) => {
    expect(() => encodeMuxedContract(newContract(), n)).toThrow(RangeError);
  });
});
