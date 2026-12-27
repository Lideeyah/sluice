import {
  Address,
  Asset,
  nativeToScVal,
  Operation,
  TransactionBuilder,
  type Account,
  type Transaction,
} from "@stellar/stellar-sdk/base";
import { formatAmount } from "./amount.js";
import { toMemo, type WithdrawalPlan } from "./plan.js";
import { SluiceError } from "./problems.js";

export interface BuildOptions {
  networkPassphrase: string;
  /** The most to bid for inclusion, in stroops. Default 10,000 (0.001 XLM). */
  maxFee?: number;
  /** How long the transaction stays valid. After this it can never settle. Default 60 seconds. */
  validForSeconds?: number;
}

/**
 * Builds the transaction a plan describes, unsigned.
 *
 * `source` supplies the sequence number and is advanced by one, as the Stellar
 * SDK does. Contract transfers still have to go through `simulate`, which
 * attaches the resources and fee they need.
 */
export function buildTransaction(plan: WithdrawalPlan, source: Account, options: BuildOptions): Transaction {
  if (plan.status === "blocked") throw new SluiceError(plan.reasons[0]);
  if (source.accountId() !== plan.source) {
    throw new TypeError("The source account is not the one this plan was made for");
  }

  const builder = new TransactionBuilder(source, {
    fee: String(options.maxFee ?? 10_000),
    networkPassphrase: options.networkPassphrase,
  }).setTimeout(options.validForSeconds ?? 60);

  const { operation } = plan;
  switch (operation.type) {
    case "transfer":
      builder.addOperation(
        Operation.invokeContractFunction({
          contract: operation.contract,
          function: "transfer",
          args: [
            Address.fromString(plan.source).toScVal(),
            // Carries the id: a W address becomes a muxed contract argument.
            Address.fromString(operation.destination).toScVal(),
            nativeToScVal(operation.amount, { type: "i128" }),
          ],
        }),
      );
      break;
    case "payment":
      builder.addOperation(
        Operation.payment({
          destination: operation.destination,
          asset:
            operation.asset.issuer === undefined
              ? Asset.native()
              : new Asset(operation.asset.code, operation.asset.issuer),
          amount: formatAmount(operation.amount, 7),
        }),
      );
      break;
    case "create-account":
      builder.addOperation(
        Operation.createAccount({
          destination: operation.destination,
          startingBalance: formatAmount(operation.amount, 7),
        }),
      );
      break;
  }
  if (operation.type !== "transfer" && operation.memo) builder.addMemo(toMemo(operation.memo));
  return builder.build();
}
