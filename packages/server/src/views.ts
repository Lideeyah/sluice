import { formatAmount } from "@sluice/core";
import type { Config } from "./config.js";
import type { AttemptRow, EventRow, WithdrawalRow } from "./store.js";
import { decimal } from "./withdrawals.js";

/** The part of the configuration a view needs. */
type Links = Pick<Config, "explorerUrl">;

const parse = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

const explorerTx = (config: Links, hash: string) => `${config.explorerUrl}/tx/${hash}`;

/** A withdrawal as the API returns it. 64-bit ids are strings throughout. */
export function withdrawalView(row: WithdrawalRow, config: Links) {
  const plan = parse(row.plan) as { explanation?: string; rule?: string; operation?: unknown; reasons?: unknown } | null;
  const simulation = parse(row.simulation) as Record<string, unknown> | null;
  return {
    id: row.id,
    state: row.state,
    destination: {
      address: row.destination,
      class: row.destination_class,
      base: row.destination_base,
      id: row.destination_id,
    },
    asset: { ref: row.asset, code: row.asset_code, decimals: row.asset_decimals, contract: row.asset_contract },
    amount: decimal(row),
    memo: parse(row.memo),
    fallbackDestination: row.fallback,
    route: row.route,
    explanation: plan?.explanation ?? null,
    plan,
    simulation: simulation && {
      ...simulation,
      status: "SIMULATED, NOT SUBMITTED",
      fee: xlm(simulation["fee"] as string),
    },
    problem: parse(row.problem),
    hash: row.hash,
    explorerUrl: row.hash && explorerTx(config, row.hash),
    receipt:
      row.state === "settled"
        ? {
            hash: row.hash!,
            explorerUrl: explorerTx(config, row.hash!),
            ledger: row.ledger!,
            closedAt: row.closed_at!,
            feeCharged: xlm(row.fee_charged!),
            toMuxedId: row.to_muxed_id,
            event: parse(row.event),
            credit: row.credit_state && {
              state: row.credit_state,
              hash: row.credit_hash,
              explorerUrl: row.credit_hash && explorerTx(config, row.credit_hash),
              balance: row.credit_balance && decimal(row, row.credit_balance),
            },
          }
        : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function historyView(attempts: AttemptRow[], events: EventRow[], config: Links) {
  return {
    attempts: attempts.map((attempt) => ({
      number: attempt.number,
      hash: attempt.hash,
      explorerUrl: explorerTx(config, attempt.hash),
      outcome: attempt.outcome,
      problem: parse(attempt.problem),
      createdAt: attempt.created_at,
      closedAt: attempt.closed_at,
    })),
    events: events.map((event) => ({
      kind: event.kind,
      from: event.from_state,
      to: event.to_state,
      detail: parse(event.detail),
      at: event.created_at,
    })),
  };
}

const PLACES = {
  classic: "a standard account",
  muxed: "an account address with a customer number",
  contract: "a smart contract address",
  "muxed-contract": "a smart contract address with a customer number",
} as const;

export type ProofBlock = ReturnType<typeof proofBlock>;

/** One settled withdrawal, stated as a claim with what is needed to check it. */
export function proofBlock(row: WithdrawalRow, config: Links) {
  const view = withdrawalView(row, config);
  const receipt = view.receipt!;
  const id = receipt.toMuxedId;
  return {
    claim:
      `${view.amount} ${view.asset.code} reached ${PLACES[view.destination.class]}` +
      (id === null ? "." : `, and the ledger recorded customer number ${id}, the same number the address contains.`),
    hash: receipt.hash,
    explorerUrl: receipt.explorerUrl,
    destination: view.destination,
    amount: view.amount,
    asset: view.asset,
    route: view.route,
    ledger: receipt.ledger,
    closedAt: receipt.closedAt,
    feeCharged: receipt.feeCharged,
    toMuxedId: id,
    event: receipt.event,
    credit: receipt.credit?.state === "credited" ? receipt.credit : null,
    dryRun: view.simulation && { status: view.simulation.status, fee: view.simulation.fee },
  };
}

export function xlm(stroops: string | bigint): string {
  return formatAmount(BigInt(stroops), 7);
}
