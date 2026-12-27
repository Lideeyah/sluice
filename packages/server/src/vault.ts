import { readContract } from "@sluice/core";
import { Address, nativeToScVal, Operation, type Keypair } from "@stellar/stellar-sdk";
import type { Signer } from "./signer.js";
import type { Store, WithdrawalRow } from "./store.js";

/**
 * Keeps the demo vault's customer balances in step with what the ledger says
 * arrived.
 *
 * This is the receiving institution's half of the job, run here so a visitor can
 * see it. It takes the token, id, amount and transaction from the settled event
 * and reports them to the vault, which refuses to credit a transaction twice.
 */
export class VaultBookkeeper {
  #busy = false;
  #retryAt = 0;

  constructor(
    private readonly store: Store,
    private readonly signer: Signer,
    private readonly owner: Keypair,
    readonly vault: string,
    private readonly onError: (error: unknown) => void,
  ) {}

  async balanceOf(token: string, id: string): Promise<bigint> {
    const value = await this.#read("balance_of", token, id);
    return typeof value === "bigint" ? value : 0n;
  }

  #read(method: string, token: string, id: string): Promise<unknown> {
    const { server, networkPassphrase } = this.signer.sluice;
    return readContract(server, networkPassphrase, this.vault, method, [
      nativeToScVal(Address.fromString(token)),
      nativeToScVal(BigInt(id), { type: "u64" }),
    ]);
  }

  /** Credits whatever is due, one at a time. Safe to call as often as liked. */
  async tick(): Promise<void> {
    if (this.#busy || Date.now() < this.#retryAt) return;
    this.#busy = true;
    try {
      for (const row of this.store.creditsDue()) await this.#credit(row);
    } catch (error) {
      this.#retryAt = Date.now() + 5_000;
      this.onError(error);
    } finally {
      this.#busy = false;
    }
  }

  async #credit(row: WithdrawalRow): Promise<void> {
    const event = JSON.parse(row.event!) as { contract: string; amount: string; toMuxedId: string };
    const { server, networkPassphrase } = this.signer.sluice;
    const transaction = nativeToScVal(new Uint8Array(Buffer.from(row.hash!, "hex")));

    let creditHash = row.credit_hash;
    // Already done if an earlier run stopped between crediting and recording it.
    if ((await readContract(server, networkPassphrase, this.vault, "is_credited", [transaction])) !== true) {
      const { hash } = await this.signer.run(this.owner, [
        Operation.invokeContractFunction({
          contract: this.vault,
          function: "credit",
          args: [
            nativeToScVal(Address.fromString(event.contract)),
            nativeToScVal(BigInt(event.toMuxedId), { type: "u64" }),
            nativeToScVal(BigInt(event.amount), { type: "i128" }),
            transaction,
          ],
        }),
      ]);
      creditHash = hash;
    }
    const balance = await this.balanceOf(event.contract, event.toMuxedId);
    this.store.atomically(() => {
      this.store.update(row.id, { credit_state: "credited", credit_hash: creditHash, credit_balance: balance.toString() });
      this.store.recordEvent(row.id, "credited", { detail: { hash: creditHash, id: event.toMuxedId, balance } });
    });
  }
}
