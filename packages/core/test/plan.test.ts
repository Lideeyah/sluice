import { describe, expect, it } from "vitest";
import { checkMemo, plan, PROBLEM_CODES, problem, routeFor, type PlanInput, type ProblemCode } from "../src/index.js";
import { native, newAccount, newAddresses, newAsset, newInput, newSource, newToken } from "./fixtures.js";

const a = newAddresses();
const known = { exists: true, holdsAsset: true, authorised: true };

describe("routing", () => {
  it.each([
    ["classic", a.classic, "classic-payment", "payment"],
    ["muxed", a.muxed, "classic-payment", "payment"],
    ["contract", a.contract, "contract-transfer", "transfer"],
    ["muxed-contract", a["muxed-contract"], "contract-transfer", "transfer"],
  ] as const)("sends to a %s address the right way", (destinationClass, destination, route, operation) => {
    for (const asset of [native, newAsset()]) {
      const result = plan(newInput({ destination, asset }));
      expect(result).toMatchObject({ status: "ready", route, operation: { type: operation, destination, amount: 25_0000000n } });
      expect(routeFor(destinationClass).route).toBe(route);
    }
  });

  it("keeps the whole W address in the operation, not just the contract", () => {
    const result = plan(newInput({ destination: a["muxed-contract"] }));
    expect(result.status === "ready" && result.operation.destination).toBe(a["muxed-contract"]);
  });

  it("opens an unused account when sending enough XLM", () => {
    const recipient = { ...known, exists: false };
    expect(plan(newInput({ destination: a.classic, asset: native, amount: "1", recipient }))).toMatchObject({
      status: "ready",
      route: "classic-payment",
      operation: { type: "create-account" },
    });
  });

  it("moves a custom token through its own contract", () => {
    const asset = newToken();
    expect(plan(newInput({ destination: a.classic, asset, amount: "1.25" }))).toMatchObject({
      status: "ready",
      route: "contract-transfer",
      operation: { type: "transfer", contract: asset.contract, stellarAsset: false, amount: 125n },
    });
  });

  it("carries a memo to a classic address", () => {
    const memo = { type: "id", value: "77" } as const;
    expect(plan(newInput({ destination: a.classic, memo }))).toMatchObject({ status: "ready", operation: { memo } });
  });
});

describe("blocked reasons", () => {
  const cases: [ProblemCode, string, Partial<PlanInput>][] = [
    ["ADDRESS_EMPTY", "no destination", { destination: "" }],
    ["ADDRESS_MISTYPED", "a damaged destination", { destination: a["muxed-contract"].slice(0, -2) }],
    ["MEMO_ON_MUXED_CONTRACT", "a memo with a W address", { destination: a["muxed-contract"], memo: { type: "text", value: "x" } }],
    ["MEMO_ON_CONTRACT", "a memo with a C address", { destination: a.contract, memo: { type: "text", value: "x" } }],
    ["MEMO_ON_CONTRACT", "a memo with a custom token", { destination: a.classic, asset: newToken(), memo: { type: "id", value: "1" } }],
    ["MEMO_ON_MUXED", "a memo with an M address", { destination: a.muxed, memo: { type: "id", value: "1" } }],
    ["MEMO_INVALID", "a memo that is too long", { destination: a.classic, memo: { type: "text", value: "x".repeat(29) } }],
    ["MEMO_INVALID", "a memo that is not a number", { destination: a.classic, memo: { type: "id", value: "abc" } }],
    ["TOKEN_CANNOT_CARRY_ID", "a custom token to a W address", { asset: newToken() }],
    ["TOKEN_CANNOT_CARRY_ID", "a custom token to an M address", { destination: a.muxed, asset: newToken() }],
    ["ASSET_CONTRACT_MISSING", "an asset with no contract", { asset: newAsset({ contractDeployed: false }) }],
    ["AMOUNT_INVALID", "a zero amount", { amount: "0" }],
    ["AMOUNT_INVALID", "too many decimals", { amount: "0.00000001" }],
    ["AMOUNT_INVALID", "a negative amount", { amount: "-5" }],
    ["AMOUNT_INVALID", "scientific notation", { amount: "1e5" }],
    ["AMOUNT_INVALID", "more than the ledger can hold", { amount: "922337203685.4775808" }],
    ["SOURCE_UNFUNDED", "an unopened paying account", { source: newSource({ exists: false }) }],
    ["SOURCE_TRUSTLINE_MISSING", "a paying account without the asset", { source: newSource({ holdsAsset: false }) }],
    ["SOURCE_NOT_AUTHORISED", "a frozen paying account", { source: newSource({ authorised: false }) }],
    ["INSUFFICIENT_BALANCE", "too little of the asset", { source: newSource({ available: 1n }) }],
    ["INSUFFICIENT_BALANCE", "XLM needed for the fee", { asset: native, source: newSource({ available: 25_0000000n }) }],
    ["INSUFFICIENT_FEE_BALANCE", "no XLM for the fee", { source: newSource({ availableForFees: 1n }) }],
    ["DESTINATION_CONTRACT_MISSING", "nothing deployed at the contract", { recipient: { ...known, exists: false } }],
    ["DESTINATION_UNFUNDED", "an unopened receiving account", { destination: a.classic, recipient: { ...known, exists: false } }],
    ["DESTINATION_UNFUNDED", "an unopened M account, which cannot be opened by payment", { destination: a.muxed, asset: native, recipient: { ...known, exists: false } }],
    ["DESTINATION_TRUSTLINE_MISSING", "a receiver without the asset", { destination: a.classic, recipient: { ...known, holdsAsset: false } }],
    ["DESTINATION_NOT_AUTHORISED", "a frozen receiver", { destination: a.classic, recipient: { ...known, authorised: false } }],
    ["DESTINATION_LIMIT_REACHED", "a receiver at its limit", { destination: a.classic, recipient: { ...known, room: 1n } }],
  ];

  it.each(cases)("%s: %s", (code, _, overrides) => {
    const result = plan(newInput(overrides));
    expect(result.status).toBe("blocked");
    expect(result.route).toBe("blocked");
    if (result.status !== "blocked") return;
    expect(result.reasons.map((reason) => reason.code)).toEqual([code]);
  });

  it("reports every reason at once, most fundamental first", () => {
    const result = plan(newInput({ memo: { type: "id", value: "1" }, asset: newToken(), amount: "0", source: newSource({ exists: false }) }));
    expect(result.status === "blocked" && result.reasons.map((r) => r.code)).toEqual([
      "MEMO_ON_MUXED_CONTRACT",
      "TOKEN_CANNOT_CARRY_ID",
      "AMOUNT_INVALID",
      "SOURCE_UNFUNDED",
    ]);
  });

  it("offers the fallback address when one was supplied", () => {
    const fallback = newAccount();
    for (const asset of [newToken(), newAsset({ contractDeployed: false })]) {
      const result = plan(newInput({ asset, fallbackDestination: fallback }));
      expect(result.status === "blocked" && result.reasons[0]).toMatchObject({ remedy: "use-fallback", fallback });
    }
  });

  it.each([["a contract", a.contract], ["a muxed address", a.muxed], ["rubbish", "nope"]])(
    "does not offer %s as a fallback",
    (_, fallbackDestination) => {
      const result = plan(newInput({ asset: newToken(), fallbackDestination }));
      expect(result.status === "blocked" && result.reasons[0]).toMatchObject({ remedy: "add-fallback" });
      expect(result.status === "blocked" && result.reasons[0].fallback).toBeUndefined();
    },
  );
});

describe("explanations", () => {
  const jargon = /CAP-84|strkey|\bSAC\b|XDR|Soroban|invocation|envelope|trustline|stroop/i;

  it.each(PROBLEM_CODES)("%s has a cause and a next step in plain words", (code) => {
    const { message, action } = problem(code);
    expect(message).toMatch(/^[A-Z].*\.$/);
    expect(action).toMatch(/^[A-Z].*\.$/);
    expect(`${message} ${action}`).not.toMatch(jargon);
  });

  it.each(["classic", "muxed", "contract", "muxed-contract"] as const)("explains a %s address in plain words", (c) => {
    expect(routeFor(c).explanation).not.toMatch(jargon);
  });

  it("applies the memo rule without a full plan", () => {
    expect(checkMemo("muxed-contract", { type: "text", value: "x" })?.code).toBe("MEMO_ON_MUXED_CONTRACT");
    expect(checkMemo("classic", { type: "text", value: "x" })).toBeUndefined();
    expect(checkMemo("contract", undefined)).toBeUndefined();
  });
});
