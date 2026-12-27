import type { Sluice } from "@sluice/core";
import { Account, type Keypair, rpc, type Transaction, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";

/**
 * Lets each account have one transaction in progress at a time.
 *
 * A Stellar account's transactions are strictly ordered, so two built at once
 * from the same starting point would cancel each other out.
 */
export class Signer {
  readonly #queues = new Map<string, Promise<unknown>>();
  /** Highest sequence number known to be used, in case the network's answer lags behind. */
  readonly #used = new Map<string, bigint>();

  constructor(readonly sluice: Sluice) {}

  exclusively<T>(address: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(address) ?? Promise.resolve();
    const next = previous.then(work, work);
    this.#queues.set(
      address,
      next.catch(() => undefined),
    );
    return next;
  }

  async account(address: string): Promise<Account> {
    const loaded = await this.sluice.loadAccount(address);
    const used = this.#used.get(address) ?? 0n;
    return used > BigInt(loaded.sequenceNumber()) ? new Account(address, used.toString()) : loaded;
  }

  markUsed(address: string, sequence: string): void {
    const value = BigInt(sequence);
    if (value > (this.#used.get(address) ?? 0n)) this.#used.set(address, value);
  }

  /**
   * Signs, submits and waits for one transaction outside the withdrawal queue:
   * account set-up, contract deployment and vault bookkeeping.
   */
  run(
    keypair: Keypair,
    operations: xdr.Operation[],
    others: Keypair[] = [],
  ): Promise<{ hash: string; returnValue: xdr.ScVal | undefined }> {
    const address = keypair.publicKey();
    return this.exclusively(address, async () => {
      const { server, networkPassphrase } = this.sluice;
      const builder = new TransactionBuilder(await this.account(address), { fee: "100000", networkPassphrase }).setTimeout(90);
      for (const operation of operations) builder.addOperation(operation);
      let transaction = builder.build();

      if (transaction.operations[0]?.type === "invokeHostFunction") {
        const simulated = await server.simulateTransaction(transaction);
        if (rpc.Api.isSimulationError(simulated)) throw new Error(simulated.error);
        transaction = rpc.assembleTransaction(transaction, simulated).build() as Transaction;
      }
      transaction.sign(keypair, ...others);
      const { hash } = await this.sluice.submit(transaction);
      const result = await server.pollTransaction(hash, { attempts: 60 });
      if (result.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new Error(`${hash} was not confirmed in time`);
      this.markUsed(address, transaction.sequence);
      if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`${hash} failed: ${JSON.stringify(result.resultXdr.result)}`);
      }
      return { hash, returnValue: result.returnValue };
    });
  }
}
