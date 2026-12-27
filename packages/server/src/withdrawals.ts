import { createHash } from "node:crypto";
import {
  classify,
  formatAmount,
  parseAmount,
  problem as describe,
  SluiceError,
  type Destination,
  type MemoInput,
  type Receipt,
  type WithdrawalPlan,
  type WithdrawalRequest,
} from "@sluice/core";
import { type Keypair, Transaction } from "@stellar/stellar-sdk";
import { ApiError, refuse, serviceProblem, toApiError, type ApiProblem } from "./errors.js";
import type { Signer } from "./signer.js";
import { toJson, type AttemptRow, type OperatorRow, type Store, type WithdrawalRow } from "./store.js";
import type { VaultBookkeeper } from "./vault.js";

export interface CreateInput {
  destination: string;
  asset: string;
  amount: string;
  memo?: MemoInput | undefined;
  fallbackDestination?: string | undefined;
}

/** Problems with the instruction itself. These are returned, not queued. */
const MALFORMED = new Set(["AMOUNT_INVALID", "ASSET_INVALID"]);
/** Problems found after money moved. Sending again would pay twice. */
const MONEY_MOVED = new Set(["IDENTIFIER_MISMATCH", "EVENT_MISMATCH"]);

const EARLIER_PAYMENT_WAIT_MS = 45_000;

export class Withdrawals {
  readonly #creating = new Map<string, Promise<WithdrawalRow>>();

  constructor(
    private readonly store: Store,
    private readonly signer: Signer,
    private readonly keypair: Keypair,
    private readonly operator: OperatorRow,
    private readonly vault: VaultBookkeeper,
  ) {}

  get(id: string): WithdrawalRow {
    const row = this.store.withdrawal(id);
    if (!row || row.operator_id !== this.operator.id) return refuse("NOT_FOUND");
    return row;
  }

  // Create

  async create(input: CreateInput, key: string): Promise<{ row: WithdrawalRow; replayed: boolean }> {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([input.destination, input.asset, input.amount, input.memo ?? null, input.fallbackDestination ?? null]))
      .digest("hex");
    const earlier = this.#recall("create", key, fingerprint);
    if (earlier) return { row: earlier, replayed: true };

    // Two copies of one request can arrive together, before either is stored.
    const running = this.#creating.get(key);
    if (running) {
      await running.catch(() => undefined);
      return this.create(input, key);
    }
    const work = this.#create(input, key, fingerprint).finally(() => this.#creating.delete(key));
    this.#creating.set(key, work);
    return { row: await work, replayed: false };
  }

  #recall(scope: string, key: string, fingerprint: string): WithdrawalRow | undefined {
    const earlier = this.store.remembered(scope, key);
    if (!earlier) return undefined;
    if (earlier.fingerprint !== fingerprint) refuse("IDEMPOTENCY_KEY_REUSED");
    return this.get(earlier.withdrawal_id);
  }

  async #create(input: CreateInput, key: string, fingerprint: string): Promise<WithdrawalRow> {
    // Read the address first: a mistyped one, or a secret key, is never stored.
    const destination: Destination = classify(input.destination);
    const plan = await this.signer.sluice.plan({ ...input, source: this.operator.public_key });
    if (plan.status === "blocked") {
      const malformed = plan.reasons.find((reason) => MALFORMED.has(reason.code));
      if (malformed) throw new SluiceError(malformed);
    }
    return this.store.atomically(() => {
      const row = this.store.createWithdrawal({
        operator_id: this.operator.id,
        destination: destination.address,
        destination_class: destination.class,
        destination_base: destination.base,
        destination_id: destination.id?.toString() ?? null,
        asset: plan.asset.ref,
        asset_code: plan.asset.code,
        asset_decimals: plan.asset.decimals,
        asset_contract: plan.asset.contract,
        amount: parseAmount(input.amount, plan.asset.decimals).toString(),
        fallback: input.fallbackDestination?.trim() || null,
        memo: input.memo,
      });
      this.store.remember("create", key, fingerprint, row.id);
      this.#applyPlan(row.id, plan);
      return this.get(row.id);
    });
  }

  /** Moves a withdrawal to `planned` or `blocked`, storing why. */
  #applyPlan(id: string, plan: WithdrawalPlan): void {
    const { state } = this.get(id);
    const changes = {
      route: plan.route,
      plan: toJson(plan),
      simulation: null,
      problem: plan.status === "blocked" ? toJson(plan.reasons[0]) : null,
    };
    if (plan.status === "ready") {
      if (state === "planned") this.store.update(id, changes);
      else this.store.transition(id, "planned", changes, { route: plan.route, rule: plan.rule });
    } else if (state === "blocked") {
      this.store.update(id, changes);
    } else {
      // A failed withdrawal has to be planned again before it can be blocked.
      if (state === "failed") this.store.transition(id, "planned");
      this.store.transition(id, "blocked", changes, { reasons: plan.reasons.map((reason) => reason.code) });
    }
  }

  #request(row: WithdrawalRow): WithdrawalRequest {
    return {
      source: this.operator.public_key,
      destination: row.destination,
      asset: row.asset,
      amount: decimal(row),
      memo: row.memo === null ? undefined : (JSON.parse(row.memo) as MemoInput),
      fallbackDestination: row.fallback ?? undefined,
    };
  }

  #refuseIfSent(row: WithdrawalRow): void {
    if (row.state === "submitting" || row.state === "pending" || row.state === "settled") refuse("ALREADY_SENT");
    const problem = row.problem === null ? undefined : (JSON.parse(row.problem) as ApiProblem);
    if (row.state === "failed" && problem && MONEY_MOVED.has(problem.code)) refuse("FUNDS_ALREADY_MOVED");
  }

  // Dry run

  async dryRun(id: string): Promise<WithdrawalRow> {
    this.#refuseIfSent(this.get(id));
    const { sluice } = this.signer;
    const plan = await sluice.plan(this.#request(this.get(id)));
    if (plan.status === "blocked") {
      this.#refuseIfSent(this.get(id));
      this.#applyPlan(id, plan);
      return this.get(id);
    }
    const transaction = sluice.build(plan, await sluice.loadAccount(this.operator.public_key));
    const result = await sluice.simulate(transaction);

    return this.store.atomically(() => {
      // A release may have started while the network was answering.
      this.#refuseIfSent(this.get(id));
      this.#applyPlan(id, plan);
      if (result.ok) {
        const simulation = {
          method: result.method,
          fee: result.fee,
          event: result.event,
          envelope: result.transaction.toXDR(),
          operation: plan.operation,
          at: new Date().toISOString(),
        };
        this.store.transition(id, "simulated", { simulation: toJson(simulation) }, { fee: result.fee, method: result.method });
      } else {
        this.store.transition(id, "blocked", { problem: toJson(result.problem) }, { reasons: [result.problem.code] });
      }
      return this.get(id);
    });
  }

  // Release

  /**
   * Builds, signs and submits.
   *
   * The signed transaction is stored before it is sent. From then on there is
   * one hash for this release, whatever happens to this process: a repeat of the
   * request finds the key, and a restart finds the attempt.
   */
  async release(id: string, key: string): Promise<{ row: WithdrawalRow; replayed: boolean }> {
    const before = this.#recall("release", key, id);
    if (before) return { row: before, replayed: true };
    this.#refuseIfSent(this.get(id));

    return this.signer.exclusively(this.operator.public_key, async () => {
      const earlier = this.#recall("release", key, id);
      if (earlier) return { row: earlier, replayed: true };
      this.#refuseIfSent(this.get(id));
      if (this.get(id).state !== "simulated") refuse("DRY_RUN_NEEDED");
      await this.#earlierPaymentsSettled();

      const { sluice } = this.signer;
      // Balances may have changed since the dry run, so decide again.
      const plan = await sluice.plan(this.#request(this.get(id)));
      if (plan.status === "blocked") {
        this.#applyPlan(id, plan);
        throw new ApiError(422, plan.reasons[0]);
      }
      const built = sluice.build(plan, await this.signer.account(this.operator.public_key));
      const simulated = await sluice.simulate(built);
      if (!simulated.ok) {
        this.store.transition(id, "blocked", { problem: toJson(simulated.problem) }, { reasons: [simulated.problem.code] });
        throw new ApiError(422, simulated.problem);
      }
      const { transaction } = simulated;
      transaction.sign(this.keypair);
      const hash = Buffer.from(transaction.hash()).toString("hex");

      this.store.atomically(() => {
        if (this.get(id).state !== "simulated") refuse("DRY_RUN_NEEDED");
        this.store.remember("release", key, id, id);
        const attempt = this.store.openAttempt(id, {
          hash,
          envelope: transaction.toXDR(),
          validUntil: Number(transaction.timeBounds!.maxTime),
        });
        this.store.transition(id, "submitting", { hash, problem: null, plan: toJson(plan) }, { hash, attempt: attempt.number });
      });
      await this.#send(id, transaction);
      return { row: this.get(id), replayed: false };
    });
  }

  async #send(id: string, transaction: Transaction): Promise<void> {
    try {
      await this.signer.sluice.submit(transaction);
      if (this.get(id).state === "submitting") this.store.transition(id, "pending");
    } catch (error) {
      const { problem } = toApiError(error);
      if (problem.code !== "SUBMISSION_REJECTED") {
        // It may have arrived. The watcher will find out, or send the same one again.
        this.store.recordEvent(id, "submission-uncertain", { detail: problem });
        return;
      }
      const attempt = this.#openAttempt(id);
      if (attempt) this.#fail(attempt, problem);
    }
  }

  #openAttempt(id: string): AttemptRow | undefined {
    return this.store.attempts(id).find((attempt) => attempt.outcome === "open");
  }

  async #earlierPaymentsSettled(): Promise<void> {
    const deadline = Date.now() + EARLIER_PAYMENT_WAIT_MS;
    while (this.store.openAttempts().length > 0) {
      if (Date.now() > deadline) refuse("EARLIER_PAYMENT_UNCONFIRMED");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  // Confirm

  /** Checks one open attempt against the ledger and records what it finds. */
  async settle(attempt: AttemptRow): Promise<void> {
    const { sluice } = this.signer;
    const transaction = new Transaction(attempt.envelope, sluice.networkPassphrase);

    let found: Awaited<ReturnType<typeof sluice.lookup>>;
    try {
      found = await sluice.lookup(attempt.hash);
    } catch (error) {
      if (error instanceof SluiceError && MONEY_MOVED.has(error.code)) {
        this.signer.markUsed(this.operator.public_key, transaction.sequence);
        this.#fail(attempt, error.problem);
        return;
      }
      throw error;
    }

    if (found.status === "settled") {
      this.signer.markUsed(this.operator.public_key, transaction.sequence);
      this.#settled(attempt, found.receipt);
    } else if (found.status === "failed") {
      this.signer.markUsed(this.operator.public_key, transaction.sequence);
      this.#fail(attempt, found.problem);
    } else if (attempt.valid_until < found.oldestLedgerClosedAt) {
      // The service was off for longer than the network keeps records.
      this.store.update(attempt.withdrawal_id, { problem: toJson(serviceProblem("HISTORY_UNAVAILABLE", attempt.hash)) });
    } else if (found.ledgerClosedAt > attempt.valid_until) {
      // No later ledger can include it, so it is certain that nothing was sent.
      this.#fail(attempt, describe("TRANSACTION_EXPIRED"));
    } else if (this.get(attempt.withdrawal_id).state === "submitting") {
      // Never known to have arrived. Sending identical bytes cannot pay twice.
      try {
        await sluice.submit(transaction);
        if (this.get(attempt.withdrawal_id).state === "submitting") this.store.transition(attempt.withdrawal_id, "pending");
      } catch {
        // Looked up again on the next pass.
      }
    }
  }

  #settled(attempt: AttemptRow, receipt: Receipt): void {
    const row = this.get(attempt.withdrawal_id);
    const credit = receipt.toMuxedId !== undefined && receipt.destination.base === this.vault.vault;
    this.store.atomically(() => {
      this.store.closeAttempt(attempt.id, "settled");
      this.store.transition(
        row.id,
        "settled",
        {
          hash: receipt.hash,
          ledger: receipt.ledger,
          closed_at: receipt.closedAt,
          fee_charged: receipt.feeCharged.toString(),
          to_muxed_id: receipt.toMuxedId?.toString() ?? null,
          event: toJson(receipt.event),
          problem: null,
          credit_state: credit ? "due" : null,
        },
        { hash: receipt.hash, ledger: receipt.ledger, toMuxedId: receipt.toMuxedId },
      );
    });
  }

  #fail(attempt: AttemptRow, problem: ApiProblem): void {
    this.store.atomically(() => {
      this.store.closeAttempt(attempt.id, "failed", problem);
      this.store.transition(attempt.withdrawal_id, "failed", { problem: toJson(problem) }, { code: problem.code, hash: attempt.hash });
    });
  }
}

export function decimal(row: Pick<WithdrawalRow, "amount" | "asset_decimals">, units: string = row.amount): string {
  return formatAmount(BigInt(units), row.asset_decimals);
}
