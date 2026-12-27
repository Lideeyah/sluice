import { createSluice, formatAmount, readContract, type Sluice } from "@sluice/core";
import { Address, Asset, nativeToScVal } from "@stellar/stellar-sdk";
import type { Config } from "./config.js";
import { Demo, DEMO_ASSET } from "./demo.js";
import { ApiError, serviceProblem } from "./errors.js";
import { deriveKeys } from "./keys.js";
import { Signer } from "./signer.js";
import { Store, type OperatorRow } from "./store.js";
import { VaultBookkeeper } from "./vault.js";
import { Watcher } from "./watcher.js";
import { Withdrawals } from "./withdrawals.js";

export interface Log {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
}

/** Everything the API needs, wired together once. */
export class Service {
  readonly sluice: Sluice;
  readonly store: Store;
  readonly demo: Demo;
  readonly vault: VaultBookkeeper;
  readonly withdrawals: Withdrawals;
  readonly watcher: Watcher;
  readonly operator: OperatorRow;

  constructor(
    readonly config: Config,
    private readonly log: Log,
  ) {
    const keys = deriveKeys(config.operatorSecret);
    this.store = new Store(config.database);
    this.sluice = createSluice({ rpcUrl: config.rpcUrl, networkPassphrase: config.networkPassphrase });
    const signer = new Signer(this.sluice);
    this.operator = this.store.ensureOperator(keys.operator.publicKey(), config.networkPassphrase);
    this.demo = new Demo(config, keys, signer, () => this.store.markFunded(this.operator.id));
    const warn = (message: string) => (error: unknown) => log.warn({ reason: String(error) }, message);
    this.vault = new VaultBookkeeper(this.store, signer, keys.vaultOwner, this.demo.contracts.vault, warn("vault credit will be retried"));
    this.withdrawals = new Withdrawals(this.store, signer, keys.operator, this.operator, this.vault);
    this.watcher = new Watcher(this.store, this.withdrawals, this.vault, warn("confirmation will be retried"));
  }

  start(): void {
    this.watcher.start();
    this.seed().then(
      () => this.log.info({ vault: this.demo.contracts.vault }, "test account ready"),
      (error: unknown) => this.log.warn({ reason: String(error) }, "test account set-up stopped"),
    );
  }

  async stop(): Promise<void> {
    await this.watcher.stop();
    this.store.close();
  }

  async seed(): Promise<void> {
    try {
      await this.demo.seed();
      this.store.setSetting("contracts", this.demo.contracts);
    } catch (error) {
      throw new ApiError(502, serviceProblem("SETUP_FAILED", String(error)));
    }
  }

  async provision(topUp: boolean): Promise<void> {
    try {
      await this.demo.fund(deriveKeys(this.config.operatorSecret).operator);
      this.store.markFunded(this.operator.id);
      if (topUp) await this.demo.topUp();
    } catch (error) {
      throw new ApiError(502, serviceProblem("SETUP_FAILED", String(error)));
    }
  }

  /** The operator as the console shows it. */
  async overview() {
    const { config, demo } = this;
    const address = this.operator.public_key;
    const { asset, assetContract, token, vault } = demo.contracts;
    const holder = nativeToScVal(Address.fromString(address));
    const read = async (contract: string, decimals: number): Promise<string | null> => {
      try {
        const units = await readContract(this.sluice.server, config.networkPassphrase, contract, "balance", [holder]);
        return formatAmount(units as bigint, decimals);
      } catch {
        return null; // Not created yet, or not held.
      }
    };
    const [xlm, dollars, points] = await Promise.all([
      read(Asset.native().contractId(config.networkPassphrase), 7),
      read(assetContract, 7),
      read(token, 2),
    ]);
    const operator = this.store.ensureOperator(address, config.networkPassphrase);
    return {
      operator: {
        address,
        explorerUrl: `${config.explorerUrl}/account/${address}`,
        funded: xlm !== null,
        fundedAt: operator.funded_at,
      },
      network: { name: "Stellar testnet", rpcUrl: config.rpcUrl, explorerUrl: config.explorerUrl },
      assets: [
        { ref: asset, code: DEMO_ASSET, name: "Test dollars", kind: "classic", balance: dollars },
        { ref: "native", code: "XLM", name: "Lumens", kind: "native", balance: xlm },
        { ref: token, code: "PTS", name: "Points, a custom token", kind: "token", balance: points },
      ],
      setup: { status: demo.status, steps: demo.steps, failure: demo.failure ?? null },
      samples: { ...demo.addresses, vault },
      hasSettled: this.store.withdrawals(operator.id, { state: "settled" }).length > 0,
    };
  }
}
