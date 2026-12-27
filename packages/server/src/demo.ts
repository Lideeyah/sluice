import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { encodeMuxed, readContract, type Sluice } from "@sluice/core";
import {
  Address,
  Asset,
  Contract,
  hash as sha256,
  Keypair,
  nativeToScVal,
  Operation,
  StrKey,
  xdr,
} from "@stellar/stellar-sdk";
import { ROOT, type Config } from "./config.js";
import type { Keys } from "./keys.js";
import type { Signer } from "./signer.js";

export const DEMO_ASSET = "TUSD";
const OPENING_BALANCE = "100000";
const TOP_UP = "10000";
const POINTS = 1_000_000n; // 10,000.00 at two decimals

export type StepId = "account" | "asset" | "vault" | "token";
export interface Step {
  id: StepId;
  label: string;
  status: "waiting" | "running" | "done" | "failed";
}

export interface DemoContracts {
  asset: string;
  assetContract: string;
  vault: string;
  token: string;
}

function salt(label: string): Uint8Array {
  return new Uint8Array(createHash("sha256").update(`sluice/${label}`).digest());
}

/** Where a contract deployed by this account with this salt will live. */
function contractAddress(networkPassphrase: string, deployer: string, saltBytes: Uint8Array): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: sha256(new TextEncoder().encode(networkPassphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt: saltBytes }),
      ),
    }),
  );
  return StrKey.encodeContract(sha256(preimage.toXDR()));
}

/**
 * Builds the counterparties a withdrawal needs: an asset, a vault that holds
 * customer balances, a custom token and a customer account.
 *
 * Every step looks at the ledger first and does only what is missing, so it can
 * be run again at any time, including after the test network is reset.
 */
export class Demo {
  readonly contracts: DemoContracts;
  readonly steps: Step[] = [
    { id: "account", label: "Opening a test account", status: "waiting" },
    { id: "asset", label: "Issuing test dollars", status: "waiting" },
    { id: "vault", label: "Creating a customer vault to pay into", status: "waiting" },
    { id: "token", label: "Creating a custom token", status: "waiting" },
  ];
  failure: string | undefined;
  #running: Promise<void> | undefined;

  constructor(
    private readonly config: Config,
    private readonly keys: Keys,
    private readonly signer: Signer,
    private readonly onAccountReady: () => void,
  ) {
    const asset = this.#asset();
    const owner = keys.vaultOwner.publicKey();
    this.contracts = {
      asset: `${DEMO_ASSET}:${keys.issuer.publicKey()}`,
      assetContract: asset.contractId(config.networkPassphrase),
      vault: contractAddress(config.networkPassphrase, owner, salt("vault")),
      token: contractAddress(config.networkPassphrase, owner, salt("token")),
    };
  }

  get #sluice(): Sluice {
    return this.signer.sluice;
  }

  #asset(): Asset {
    return new Asset(DEMO_ASSET, this.keys.issuer.publicKey());
  }

  get status(): "waiting" | "running" | "ready" | "failed" {
    if (this.#running) return "running";
    if (this.steps.some((step) => step.status === "failed")) return "failed";
    return this.steps.every((step) => step.status === "done") ? "ready" : "waiting";
  }

  /** Runs every step. Calls made while it is running share the same run. */
  seed(): Promise<void> {
    this.#running ??= this.#seed().finally(() => (this.#running = undefined));
    return this.#running;
  }

  async #seed(): Promise<void> {
    this.failure = undefined;
    for (const step of this.steps) step.status = "waiting";
    await this.#step("account", async () => {
      await this.fund(this.keys.operator);
      this.onAccountReady();
    });
    // The outside parties are only needed from here on.
    const funded = Promise.all([this.keys.issuer, this.keys.vaultOwner, this.keys.customer].map((key) => this.fund(key)));
    const results = await Promise.allSettled([
      this.#step("asset", async () => {
        await funded;
        await Promise.all([this.#issueAsset(), this.#deployAssetContract()]);
      }),
      this.#step("vault", async () => {
        await funded;
        await this.#deploy("sluice_vault.wasm", "vault", this.contracts.vault, [
          nativeToScVal(Address.fromString(this.keys.vaultOwner.publicKey())),
        ]);
      }),
      this.#step("token", async () => {
        await funded;
        await this.#deployToken();
      }),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  async #step(id: StepId, work: () => Promise<void>): Promise<void> {
    const step = this.steps.find((candidate) => candidate.id === id)!;
    step.status = "running";
    try {
      await retry(work);
      step.status = "done";
    } catch (error) {
      step.status = "failed";
      this.failure ??= String(error);
      throw error;
    }
  }

  async #onLedger(key: xdr.LedgerKey): Promise<boolean> {
    return (await this.#sluice.server.getLedgerEntries(key)).entries.length > 0;
  }

  #accountExists(address: string): Promise<boolean> {
    const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
    return this.#onLedger(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })));
  }

  #holdsAsset(address: string): Promise<boolean> {
    const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
    const asset = this.#asset().toTrustLineXdrObject();
    return this.#onLedger(xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset })));
  }

  #contractExists(contract: string): Promise<boolean> {
    return this.#onLedger(new Contract(contract).getFootprint());
  }

  /** Opens an account from the test network's faucet, unless it is already open. */
  async fund(key: Keypair): Promise<void> {
    const address = key.publicKey();
    if (await this.#accountExists(address)) return;
    const response = await fetch(`${this.config.friendbotUrl}/?addr=${address}`);
    // The faucet can time out after having paid, so the ledger has the last word.
    for (let i = 0; i < 20; i++) {
      if (await this.#accountExists(address)) return;
      if (!response.ok && i >= 3) break;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    throw new Error(`The faucet answered ${response.status}`);
  }

  /**
   * Adds money to the operator. The faucet pays an address only once, so a new
   * account is opened and emptied into the operator's.
   */
  async topUp(): Promise<void> {
    const temporary = Keypair.random();
    await this.fund(temporary);
    await this.signer.run(temporary, [Operation.accountMerge({ destination: this.keys.operator.publicKey() })]);
    await this.signer.run(this.keys.issuer, [
      Operation.payment({ destination: this.keys.operator.publicKey(), asset: this.#asset(), amount: TOP_UP }),
    ]);
  }

  async #issueAsset(): Promise<void> {
    const { operator, issuer, customer } = this.keys;
    const asset = this.#asset();
    const [ours, theirs] = await Promise.all(
      [operator, customer].map((key) => this.#holdsAsset(key.publicKey())),
    );
    const operations: xdr.Operation[] = [];
    const signers: Keypair[] = [];
    if (!ours) {
      operations.push(
        Operation.changeTrust({ asset }),
        Operation.payment({ source: issuer.publicKey(), destination: operator.publicKey(), asset, amount: OPENING_BALANCE }),
      );
      signers.push(issuer);
    }
    if (!theirs) {
      operations.push(Operation.changeTrust({ source: customer.publicKey(), asset }));
      signers.push(customer);
    }
    if (operations.length > 0) await this.signer.run(operator, operations, signers);
  }

  async #deployAssetContract(): Promise<void> {
    if (await this.#contractExists(this.contracts.assetContract)) return;
    await this.signer.run(this.keys.issuer, [Operation.createStellarAssetContract({ asset: this.#asset() })]);
  }

  async #deploy(file: string, name: string, address: string, constructorArgs: xdr.ScVal[]): Promise<void> {
    if (await this.#contractExists(address)) return;
    const wasm = new Uint8Array(readFileSync(resolve(ROOT, "contracts/wasm", file)));
    const wasmHash = sha256(wasm);
    try {
      await this.#sluice.server.getContractWasmByHash(wasmHash);
    } catch {
      await this.signer.run(this.keys.vaultOwner, [Operation.uploadContractWasm({ wasm })]);
    }
    await this.signer.run(this.keys.vaultOwner, [
      Operation.createCustomContract({
        address: Address.fromString(this.keys.vaultOwner.publicKey()),
        wasmHash,
        salt: salt(name),
        constructorArgs,
      }),
    ]);
  }

  async #deployToken(): Promise<void> {
    const admin = this.keys.vaultOwner;
    const { token } = this.contracts;
    await this.#deploy("sluice_token.wasm", "token", token, [
      nativeToScVal(Address.fromString(admin.publicKey())),
      nativeToScVal("Sluice Points", { type: "string" }),
      nativeToScVal("PTS", { type: "string" }),
    ]);
    const holder = nativeToScVal(Address.fromString(this.keys.operator.publicKey()));
    const held = await readContract(this.#sluice.server, this.#sluice.networkPassphrase, token, "balance", [holder]);
    if (held !== 0n) return;
    await this.signer.run(admin, [
      Operation.invokeContractFunction({
        contract: token,
        function: "mint",
        args: [holder, nativeToScVal(POINTS, { type: "i128" })],
      }),
    ]);
  }

  /** Addresses a visitor can pay without having any of their own. */
  get addresses() {
    const customer = this.keys.customer.publicKey();
    return { classic: customer, muxed: encodeMuxed(customer, 1042n), contract: this.contracts.vault };
  }
}

async function retry(work: () => Promise<void>, attempts = 3): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
    }
  }
}
