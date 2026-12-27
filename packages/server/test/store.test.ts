import { describe, expect, it } from "vitest";
import { STATES, assertTransition, IllegalTransition, type State } from "../src/states.js";
import { Store, type NewWithdrawal } from "../src/store.js";

const LEGAL: Record<State, State[]> = {
  draft: ["planned", "blocked"],
  planned: ["simulated", "blocked"],
  simulated: ["planned", "submitting", "blocked"],
  submitting: ["pending", "settled", "failed"],
  pending: ["settled", "failed"],
  blocked: ["planned"],
  failed: ["planned"],
  settled: [],
};

describe("state machine", () => {
  const pairs = STATES.flatMap((from) => STATES.map((to) => [from, to] as const));
  it.each(pairs)("%s to %s", (from, to) => {
    if (LEGAL[from].includes(to)) expect(() => assertTransition(from, to)).not.toThrow();
    else expect(() => assertTransition(from, to)).toThrow(IllegalTransition);
  });
});

function setup() {
  const store = new Store(":memory:");
  const operator = store.ensureOperator("GTEST", "testnet");
  const input: NewWithdrawal = {
    operator_id: operator.id,
    destination: "W",
    destination_class: "muxed-contract",
    destination_base: "C",
    destination_id: (2n ** 64n - 1n).toString(),
    asset: "native",
    asset_code: "XLM",
    asset_decimals: 7,
    asset_contract: "C",
    amount: "250000000",
    fallback: null,
    memo: undefined,
  };
  return { store, operator, create: () => store.createWithdrawal(input) };
}

describe("store", () => {
  it("keeps a 64-bit id exactly", () => {
    expect(setup().create().destination_id).toBe("18446744073709551615");
  });

  it("records every transition", () => {
    const { store, create } = setup();
    const { id } = create();
    store.transition(id, "planned");
    store.transition(id, "simulated");
    expect(store.events(id).map((event) => [event.from_state, event.to_state])).toEqual([
      [null, "draft"],
      ["draft", "planned"],
      ["planned", "simulated"],
    ]);
  });

  it("writes nothing when a transition is illegal", () => {
    const { store, create } = setup();
    const { id } = create();
    expect(() => store.transition(id, "settled", { hash: "abc" })).toThrow(IllegalTransition);
    expect(store.withdrawal(id)).toMatchObject({ state: "draft", hash: null });
    expect(store.events(id)).toHaveLength(1);
  });

  it("cannot mark a withdrawal settled without its evidence", () => {
    const { store, create } = setup();
    const { id } = create();
    for (const state of ["planned", "simulated", "submitting"] as const) store.transition(id, state);
    expect(() => store.transition(id, "settled", { hash: "abc" })).toThrow(/CHECK/);
    expect(store.withdrawal(id)).toMatchObject({ state: "submitting", hash: null });
  });

  it("allows one open attempt per withdrawal", () => {
    const { store, create } = setup();
    const { id } = create();
    const first = store.openAttempt(id, { hash: "a", envelope: "x", validUntil: 1 });
    expect(() => store.openAttempt(id, { hash: "b", envelope: "x", validUntil: 1 })).toThrow(/UNIQUE/);
    store.closeAttempt(first.id, "failed");
    expect(store.openAttempt(id, { hash: "b", envelope: "x", validUntil: 1 }).number).toBe(2);
  });

  it("filters by state and class", () => {
    const { store, operator, create } = setup();
    create();
    store.transition(create().id, "blocked");
    expect(store.withdrawals(operator.id)).toHaveLength(2);
    expect(store.withdrawals(operator.id, { state: "blocked" })).toHaveLength(1);
    expect(store.withdrawals(operator.id, { class: "classic" })).toHaveLength(0);
  });
});
