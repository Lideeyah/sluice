import {
  Account,
  Address,
  Asset,
  Networks,
  rpc,
  scValToNative,
  Transaction,
  type xdr,
} from "@stellar/stellar-sdk";
import { parseAmount } from "./amount.js";
import { buildTransaction, type BuildOptions } from "./build.js";
import { classify, type Destination } from "./classify.js";
import { decodeTransferEvent, verifyTransfer, type ExpectedTransfer, type TransferEvent } from "./events.js";
import { inspectParties, reading, resolveAsset } from "./ledger.js";
import { plan, type AssetSnapshot, type MemoInput, type WithdrawalPlan } from "./plan.js";
import { fail, problem, SluiceError, type Problem } from "./problems.js";

export interface SluiceConfig {
  rpcUrl: string;
  networkPassphrase?: string;
  maxFee?: number;
  validForSeconds?: number;
}

export interface WithdrawalRequest {
  /** The paying account, `G…`. */
  source: string;
  destination: string;
  /** "native", "CODE:ISSUER", or a token contract address. */
  asset: string;
  /** Decimal string, for example "25.5". */
  amount: string;
  memo?: MemoInput | undefined;
  fallbackDestination?: string | undefined;
}

export type Simulation =
  | {
      ok: true;
      /**
       * `network` ran the transfer against current ledger state without
       * committing it. `ledger-state` checked the same conditions by reading
       * balances and accounts, because the network only simulates contract calls.
       */
      method: "network" | "ledger-state";
      /** The most this transaction can cost, in stroops. */
      fee: bigint;
      /** The event the network predicted, for contract transfers. */
      event?: TransferEvent;
      /** Ready to sign. Contract transfers now carry their resources and fee. */
      transaction: Transaction;
    }
  | { ok: false; method: "network" | "ledger-state"; problem: Problem };

export interface Receipt {
  hash: string;
  ledger: number;
  /** ISO 8601 close time of that ledger. */
  closedAt: string;
  /** What was actually charged, in stroops. */
  feeCharged: bigint;
  destination: Destination;
  amount: bigint;
  event: TransferEvent;
  /** The id the ledger recorded, when the destination carries one. Already checked against the address. */
  toMuxedId?: bigint;
}

export type Lookup =
  | {
      status: "unknown";
      /** Close time of the newest ledger searched, in Unix seconds. */
      ledgerClosedAt: number;
      /** Close time of the oldest ledger the network still keeps, in Unix seconds. */
      oldestLedgerClosedAt: number;
    }
  | { status: "settled"; receipt: Receipt }
  | { status: "failed"; problem: Problem };

export interface Sluice {
  /** Reads the ledger, then plans. */
  plan(request: WithdrawalRequest): Promise<WithdrawalPlan>;
  resolveAsset(ref: string): Promise<AssetSnapshot>;
  loadAccount(address: string): Promise<Account>;
  build(plan: WithdrawalPlan, source: Account): Transaction;
  simulate(transaction: Transaction): Promise<Simulation>;
  /** Hands a signed transaction to the network. Submitting the same one twice is harmless. */
  submit(signed: Transaction): Promise<{ hash: string }>;
  /** Waits for the ledger, then checks the recorded transfer against the transaction. */
  confirm(hash: string, options?: { timeoutMs?: number; intervalMs?: number }): Promise<Receipt>;
  /** One look, no waiting. */
  lookup(hash: string): Promise<Lookup>;
  readonly server: rpc.Server;
  readonly networkPassphrase: string;
}

/** Errors a Stellar Asset Contract returns, translated. */
const ASSET_CONTRACT_ERRORS: Record<string, Parameters<typeof problem>[0]> = {
  "6": "DESTINATION_UNFUNDED",
  "10": "INSUFFICIENT_BALANCE",
  "11": "DESTINATION_NOT_AUTHORISED",
  "13": "DESTINATION_TRUSTLINE_MISSING",
};

export function createSluice(config: SluiceConfig): Sluice {
  const networkPassphrase = config.networkPassphrase ?? Networks.TESTNET;
  const server = new rpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith("http://") });
  const buildOptions: BuildOptions = {
    networkPassphrase,
    ...(config.maxFee === undefined ? {} : { maxFee: config.maxFee }),
    ...(config.validForSeconds === undefined ? {} : { validForSeconds: config.validForSeconds }),
  };

  async function makePlan(request: WithdrawalRequest): Promise<WithdrawalPlan> {
    let destination: Destination | undefined;
    try {
      destination = classify(request.destination);
    } catch (error) {
      if (!(error instanceof SluiceError)) throw error; // plan() reports it.
    }
    const asset = await resolveAsset(server, networkPassphrase, request.asset);
    const parties = await inspectParties(server, networkPassphrase, request.source, asset, destination);
    return plan({
      destination: request.destination,
      amount: request.amount,
      memo: request.memo,
      fallbackDestination: request.fallbackDestination,
      asset,
      ...parties,
    });
  }

  async function simulate(transaction: Transaction): Promise<Simulation> {
    const operation = transaction.operations[0];
    if (operation?.type !== "invokeHostFunction") return checkClassic(transaction);

    const result = await reading(() => server.simulateTransaction(transaction));
    if (rpc.Api.isSimulationError(result)) {
      const code = /Error\(Contract, #(\d+)\)/.exec(result.error)?.[1];
      const known = code === undefined ? undefined : ASSET_CONTRACT_ERRORS[code];
      const intended = readIntent(transaction, networkPassphrase);
      // Custom tokens number their own errors, so only translate the asset contract's.
      const translate = known !== undefined && (await isStellarAsset(intended.contract));
      return {
        ok: false,
        method: "network",
        problem: problem(translate ? known : "SIMULATION_FAILED", { detail: result.error }),
      };
    }
    const prepared = rpc.assembleTransaction(transaction, result).build() as Transaction;
    const event = result.events
      .map((diagnostic) => decodeTransferEvent(diagnostic.event))
      .find((decoded) => decoded !== undefined);
    return {
      ok: true,
      method: "network",
      fee: BigInt(prepared.fee),
      ...(event === undefined ? {} : { event }),
      transaction: prepared,
    };
  }

  async function isStellarAsset(contract: string): Promise<boolean> {
    try {
      return (await resolveAsset(server, networkPassphrase, contract)).kind !== "token";
    } catch {
      return false;
    }
  }

  async function checkClassic(transaction: Transaction): Promise<Simulation> {
    const operation = transaction.operations[0];
    if (operation?.type !== "payment" && operation?.type !== "createAccount") {
      throw new TypeError("Only transactions built by Sluice can be simulated");
    }
    const { memo } = transaction;
    const checked = await makePlan({
      source: transaction.source,
      destination: operation.destination,
      asset:
        operation.type === "createAccount" || operation.asset.isNative()
          ? "native"
          : `${operation.asset.getCode()}:${operation.asset.getIssuer()}`,
      amount: operation.type === "createAccount" ? operation.startingBalance : operation.amount,
      memo:
        memo.type === "id" || memo.type === "text"
          ? { type: memo.type, value: typeof memo.value === "string" ? memo.value : new TextDecoder().decode(memo.value ?? undefined) }
          : undefined,
    });
    if (checked.status === "blocked") return { ok: false, method: "ledger-state", problem: checked.reasons[0] };
    return { ok: true, method: "ledger-state", fee: BigInt(transaction.fee), transaction };
  }

  async function submit(signed: Transaction): Promise<{ hash: string }> {
    const hash = toHex(signed.hash());
    for (let attempt = 1; ; attempt++) {
      let response: rpc.Api.SendTransactionResponse;
      try {
        response = await server.sendTransaction(signed);
      } catch (error) {
        // The request may or may not have arrived. The hash lets the caller find out.
        return fail("NETWORK_UNREACHABLE", { detail: String(error), cause: error, hash });
      }
      if (response.status === "PENDING" || response.status === "DUPLICATE") return { hash };
      if (response.status === "TRY_AGAIN_LATER") {
        if (attempt >= 5) return fail("NETWORK_BUSY", { hash });
        await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
        continue;
      }
      const reason = response.errorResult?.result.type ?? "unknown";
      return fail("SUBMISSION_REJECTED", { detail: reason, hash });
    }
  }

  async function lookup(hash: string): Promise<Lookup> {
    const response = await reading(() => server.getTransaction(hash));
    if (response.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      return {
        status: "unknown",
        ledgerClosedAt: Number(response.latestLedgerCloseTime),
        oldestLedgerClosedAt: Number(response.oldestLedgerCloseTime),
      };
    }
    if (response.status === rpc.Api.GetTransactionStatus.FAILED) {
      return {
        status: "failed",
        problem: problem("TRANSACTION_FAILED", { detail: describeFailure(response.resultXdr) }),
      };
    }
    const transaction = new Transaction(response.envelopeXdr, networkPassphrase);
    const intended = readIntent(transaction, networkPassphrase);
    const events = response.events.contractEventsXdr
      .flat()
      .map(decodeTransferEvent)
      .filter((event) => event !== undefined);
    const event = verifyTransfer(events, intended, hash);
    return {
      status: "settled",
      receipt: {
        hash,
        ledger: response.ledger,
        closedAt: new Date(Number(response.createdAt) * 1000).toISOString(),
        feeCharged: response.resultXdr.feeCharged,
        destination: intended.destination,
        amount: event.amount,
        event,
        ...(intended.destination.id === undefined || event.toMuxedId === undefined
          ? {}
          : { toMuxedId: event.toMuxedId }),
      },
    };
  }

  async function confirm(hash: string, { timeoutMs = 60_000, intervalMs = 1_000 } = {}): Promise<Receipt> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = await lookup(hash);
      if (found.status === "settled") return found.receipt;
      if (found.status === "failed") throw new SluiceError(found.problem, { hash });
      if (Date.now() >= deadline) return fail("CONFIRMATION_TIMEOUT", { hash });
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  return {
    server,
    networkPassphrase,
    plan: makePlan,
    resolveAsset: (ref) => resolveAsset(server, networkPassphrase, ref),
    loadAccount: async (address) => {
      const loaded = await reading(() => server.getAccount(address));
      return new Account(loaded.accountId(), loaded.sequenceNumber());
    },
    build: (planned, source) => buildTransaction(planned, source, buildOptions),
    simulate,
    submit,
    confirm,
    lookup,
  };
}

/**
 * Reads the intended transfer back out of a transaction.
 *
 * Confirmation compares the ledger's event with this, not with anything the
 * caller remembers, so a receipt can be checked from its hash alone.
 */
export function readIntent(transaction: Transaction, networkPassphrase: string): ExpectedTransfer {
  const operation = transaction.operations[0];
  switch (operation?.type) {
    case "payment":
      return {
        destination: classify(operation.destination),
        amount: parseAmount(operation.amount, 7),
        contract: operation.asset.contractId(networkPassphrase),
      };
    case "createAccount":
      return {
        destination: classify(operation.destination),
        amount: parseAmount(operation.startingBalance, 7),
        contract: Asset.native().contractId(networkPassphrase),
      };
    case "invokeHostFunction": {
      const { func } = operation;
      if (func.type === "hostFunctionTypeInvokeContract") {
        const call = func.invokeContract;
        const [, to, amount] = call.args as (xdr.ScVal | undefined)[];
        if (String(call.functionName) === "transfer" && to && amount) {
          return {
            destination: classify(Address.fromScVal(to).toString()),
            amount: scValToNative(amount) as bigint,
            contract: Address.fromScAddress(call.contractAddress).toString(),
          };
        }
      }
    }
  }
  throw new TypeError("This transaction is not a withdrawal");
}

function describeFailure(result: xdr.TransactionResult): string {
  const body = result.result;
  if (body.type !== "txFailed") return body.type;
  return JSON.stringify(body);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
