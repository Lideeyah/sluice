import { Account, Address, Keypair, Transaction, xdr } from "@stellar/stellar-sdk/base";
import { describe, expect, it } from "vitest";
import {
  buildTransaction,
  classify,
  formatAmount,
  parseAmount,
  plan,
  readIntent,
  SluiceError,
  verifyTransfer,
  type PlanInput,
  type TransferEvent,
} from "../src/index.js";
import { native, NETWORK, newAccount, newAddresses, newAsset, newInput, newToken } from "./fixtures.js";

const a = newAddresses(2n ** 64n - 1n);

function build(overrides: Partial<PlanInput>): Transaction {
  const planned = plan(newInput(overrides));
  return buildTransaction(planned, new Account(planned.source, "1"), { networkPassphrase: NETWORK });
}

/** The operation as it will be on the wire, read back from the encoded bytes. */
function wireOperation(tx: Transaction): xdr.OperationBody {
  const envelope = xdr.TransactionEnvelope.fromXDR(tx.toXDR(), "base64");
  if (envelope.type !== "envelopeTypeTx") throw new Error("unexpected envelope");
  expect(envelope.v1.tx.operations).toHaveLength(1);
  return envelope.v1.tx.operations[0]!.body;
}

describe("build", () => {
  it.each(["contract", "muxed-contract"] as const)("never builds a classic operation for a %s address", (c) => {
    for (const asset of [native, newAsset(), ...(c === "contract" ? [newToken()] : [])]) {
      expect(wireOperation(build({ destination: a[c], asset })).type).toBe("invokeHostFunction");
    }
  });

  it.each(["classic", "muxed"] as const)("builds a payment for a %s address", (c) => {
    for (const asset of [native, newAsset()]) {
      expect(wireOperation(build({ destination: a[c], asset })).type).toBe("payment");
    }
  });

  it("puts the id on the wire", () => {
    const body = wireOperation(build({ destination: a["muxed-contract"] }));
    if (body.type !== "invokeHostFunction") throw new Error("unexpected operation");
    const fn = body.invokeHostFunctionOp.hostFunction;
    if (fn.type !== "hostFunctionTypeInvokeContract") throw new Error("unexpected function");
    const to = Address.fromScVal(fn.invokeContract.args[1]!);
    expect(to.type).toBe("muxedContract");
    expect(to.toString()).toBe(a["muxed-contract"]);
  });

  it("refuses a blocked plan with its reason", () => {
    expect(() => build({ amount: "0" })).toThrow(SluiceError);
  });

  it("refuses an account the plan was not made for", () => {
    const planned = plan(newInput());
    expect(() => buildTransaction(planned, new Account(newAccount(), "1"), { networkPassphrase: NETWORK })).toThrow(TypeError);
  });

  it.each(["classic", "muxed", "contract", "muxed-contract"] as const)("can be read back for a %s address", (c) => {
    const asset = newAsset();
    const tx = build({ destination: a[c], asset, amount: "12.345678" });
    expect(readIntent(tx, NETWORK)).toEqual({ destination: classify(a[c]), amount: 12_3456780n, contract: asset.contract });
  });

  it("signs to the same hash after a round trip", () => {
    const tx = build({});
    tx.sign(Keypair.random());
    const copy = new Transaction(tx.toXDR(), NETWORK);
    expect(copy.hash()).toEqual(tx.hash());
  });
});

describe("verifyTransfer", () => {
  const contract = newAsset().contract;
  const destination = classify(a["muxed-contract"]);
  const expected = { destination, amount: 5n, contract };
  const event: TransferEvent = { type: "transfer", contract, to: destination.base, amount: 5n, toMuxedId: 2n ** 64n - 1n };

  const codeOf = (events: TransferEvent[], against = expected) => {
    try {
      verifyTransfer(events, against, "hash");
      return "ok";
    } catch (error) {
      expect((error as SluiceError).hash).toBe("hash");
      return (error as SluiceError).code;
    }
  };
  const { toMuxedId: _, ...withoutId } = event;

  it("accepts the matching event", () => expect(codeOf([event])).toBe("ok"));
  it("rejects a different id", () => expect(codeOf([{ ...event, toMuxedId: 1n }])).toBe("IDENTIFIER_MISMATCH"));
  it("rejects a missing id", () => expect(codeOf([withoutId])).toBe("IDENTIFIER_MISMATCH"));
  it("rejects a missing id even when the expected id is zero", () => {
    const zero = classify(newAddresses(0n)["muxed-contract"]);
    expect(codeOf([{ ...withoutId, to: zero.base }], { ...expected, destination: zero })).toBe("IDENTIFIER_MISMATCH");
    expect(codeOf([{ ...withoutId, to: zero.base, toMuxedId: 0n }], { ...expected, destination: zero })).toBe("ok");
  });
  it("rejects a different amount", () => expect(codeOf([{ ...event, amount: 4n }])).toBe("EVENT_MISMATCH"));
  it("ignores a lookalike from another contract", () =>
    expect(codeOf([{ ...event, contract: newAddresses().contract }])).toBe("EVENT_MISMATCH"));
  it("accepts an issuer's mint", () => expect(codeOf([{ ...event, type: "mint" }])).toBe("ok"));
});

describe("amounts", () => {
  it.each([
    ["1", 7, 10_000_000n, "1"],
    ["0.0000001", 7, 1n, "0.0000001"],
    ["001.50", 7, 15_000_000n, "1.5"],
    ["7", 0, 7n, "7"],
    ["922337203685.4775807", 7, 2n ** 63n - 1n, "922337203685.4775807"],
  ] as const)("%s at %i decimals", (text, decimals, units, formatted) => {
    expect(parseAmount(text, decimals)).toBe(units);
    expect(formatAmount(units, decimals)).toBe(formatted);
  });
});
