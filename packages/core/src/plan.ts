import { Memo } from "@stellar/stellar-sdk/base";
import { formatAmount, parseAmount } from "./amount.js";
import { classify, type Destination, type DestinationClass } from "./classify.js";
import { problem, SluiceError, type Problem } from "./problems.js";

/** How the withdrawal will be sent. */
export type Route = "classic-payment" | "contract-transfer" | "blocked";

export interface AssetSnapshot {
  /** "native", "CODE:ISSUER", or the contract address of a custom token. */
  ref: string;
  kind: "native" | "classic" | "token";
  code: string;
  issuer?: string;
  decimals: number;
  /** The contract that moves this asset. For a Stellar asset it is derived, whether or not it is deployed. */
  contract: string;
  contractDeployed: boolean;
}

export interface SourceSnapshot {
  address: string;
  exists: boolean;
  /** False when a trustline is needed and absent. */
  holdsAsset: boolean;
  authorised: boolean;
  /** What can leave the account, in base units, after reserves and open offers. */
  available: bigint;
  /** XLM available for fees, in stroops. */
  availableForFees: bigint;
}

export interface RecipientSnapshot {
  /** The account exists, or a contract is deployed at the address. */
  exists: boolean;
  holdsAsset: boolean;
  authorised: boolean;
  /** Room left under the trustline limit. Undefined when there is no limit. */
  room?: bigint;
}

export interface MemoInput {
  type: "text" | "id";
  value: string;
}

export interface PlanInput {
  destination: string;
  amount: string;
  asset: AssetSnapshot;
  source: SourceSnapshot;
  memo?: MemoInput | undefined;
  /** What is known about the receiving side. Checks that need it are skipped when it is absent. */
  recipient?: RecipientSnapshot | undefined;
  /** A `G…` address for the same customer, used when the asset cannot reach the destination. */
  fallbackDestination?: string | undefined;
}

/** The one operation that will be built. Everything needed to build it is here. */
export type PlannedOperation =
  | {
      type: "payment";
      destination: string;
      asset: { code: string; issuer?: string };
      amount: bigint;
      memo?: MemoInput;
    }
  | { type: "create-account"; destination: string; amount: bigint; memo?: MemoInput }
  | {
      type: "transfer";
      contract: string;
      destination: string;
      amount: bigint;
      /** True for a Stellar Asset Contract, false for a custom token. */
      stellarAsset: boolean;
    };

export interface ReadyPlan {
  status: "ready";
  route: Exclude<Route, "blocked">;
  destination: Destination;
  asset: AssetSnapshot;
  amount: bigint;
  source: string;
  operation: PlannedOperation;
  /** Plain-language account of what the destination is and how it will be paid. */
  explanation: string;
  /** The rule that decided the route. */
  rule: RouteRule;
}

export interface BlockedPlan {
  status: "blocked";
  route: "blocked";
  /** Absent when the address itself could not be read. */
  destination?: Destination;
  asset: AssetSnapshot;
  source: string;
  explanation?: string;
  /** Every reason found, most fundamental first. Never empty. */
  reasons: [Problem, ...Problem[]];
}

export type WithdrawalPlan = ReadyPlan | BlockedPlan;

export type RouteRule =
  | "ACCOUNT_TAKES_CLASSIC_PAYMENT"
  | "UNOPENED_ACCOUNT_IS_CREATED"
  | "CONTRACT_TAKES_ASSET_CONTRACT_TRANSFER"
  | "TOKEN_MOVES_THROUGH_ITS_CONTRACT";

/** XLM kept back for the fee when XLM itself is being sent, in stroops. */
export const FEE_HEADROOM = 1_000_000n;
/** The smallest XLM payment that can open an account, in stroops. */
export const MINIMUM_OPENING_BALANCE = 10_000_000n;

const EXPLANATIONS: Record<DestinationClass, string> = {
  classic: "This is a standard Stellar account address. It takes an ordinary payment, which is what Sluice will do.",
  muxed:
    "This is a Stellar account address with a customer number attached. It takes an ordinary payment, and the customer number travels with it.",
  contract:
    "This is a smart contract address. It can only be paid with a contract transfer, which is what Sluice will do.",
  "muxed-contract":
    "This is a smart contract address with a customer number attached. It can only be paid with a contract transfer, which is what Sluice will do.",
};

/** The route an address class takes, before anything is known about asset or balances. */
export function routeFor(destinationClass: DestinationClass): {
  route: Exclude<Route, "blocked">;
  explanation: string;
} {
  return {
    route:
      destinationClass === "classic" || destinationClass === "muxed" ? "classic-payment" : "contract-transfer",
    explanation: EXPLANATIONS[destinationClass],
  };
}

/** The memo rule on its own, so an interface can apply it as the operator types. */
export function checkMemo(destinationClass: DestinationClass, memo: MemoInput | undefined): Problem | undefined {
  if (memo === undefined) return undefined;
  switch (destinationClass) {
    case "muxed-contract":
      return problem("MEMO_ON_MUXED_CONTRACT");
    case "contract":
      return problem("MEMO_ON_CONTRACT");
    case "muxed":
      return problem("MEMO_ON_MUXED");
    case "classic":
      try {
        toMemo(memo);
        return undefined;
      } catch (error) {
        return problem("MEMO_INVALID", { detail: String(error) });
      }
  }
}

/** Whether an asset can reach an address class at all, on its own for the same reason. */
export function checkAsset(
  destinationClass: DestinationClass,
  asset: Pick<AssetSnapshot, "kind" | "contractDeployed">,
  fallbackDestination?: string,
): Problem | undefined {
  const carriesId = destinationClass === "muxed" || destinationClass === "muxed-contract";
  if (asset.kind === "token") {
    return carriesId ? withFallback("TOKEN_CANNOT_CARRY_ID", fallbackDestination) : undefined;
  }
  const needsContract = routeFor(destinationClass).route === "contract-transfer";
  return needsContract && !asset.contractDeployed
    ? withFallback("ASSET_CONTRACT_MISSING", fallbackDestination)
    : undefined;
}

export function toMemo(memo: MemoInput): Memo {
  return memo.type === "id" ? Memo.id(memo.value) : Memo.text(memo.value);
}

function classicFallback(candidate: string | undefined): string | undefined {
  if (candidate === undefined || candidate.trim() === "") return undefined;
  try {
    const parsed = classify(candidate);
    return parsed.class === "classic" ? parsed.address : undefined;
  } catch {
    return undefined;
  }
}

function withFallback(code: "TOKEN_CANNOT_CARRY_ID" | "ASSET_CONTRACT_MISSING", candidate: string | undefined): Problem {
  const fallback = classicFallback(candidate);
  if (fallback === undefined) return problem(code);
  return problem(code, {
    action: "Pay the customer at their backup address instead.",
    remedy: "use-fallback",
    fallback,
  });
}

/**
 * Decides how a withdrawal will be sent, or why it cannot be.
 *
 * Pure: it reads nothing and builds nothing. The same input always gives the
 * same plan, so the decision can be stored, shown and tested on its own.
 */
export function plan(input: PlanInput): WithdrawalPlan {
  const { asset, source, recipient } = input;

  let destination: Destination;
  try {
    destination = classify(input.destination);
  } catch (error) {
    if (!(error instanceof SluiceError)) throw error;
    return { status: "blocked", route: "blocked", asset, source: source.address, reasons: [error.problem] };
  }

  const { explanation, route: classRoute } = routeFor(destination.class);
  const toContract = classRoute === "contract-transfer";
  const isToken = asset.kind === "token";
  const reasons: Problem[] = [];

  const memoProblem = checkMemo(destination.class, input.memo);
  if (memoProblem) reasons.push(memoProblem);
  else if (input.memo && isToken) reasons.push(problem("MEMO_ON_CONTRACT", {
    message: "A custom token payment cannot carry a memo.",
    action: "Remove the memo, or send a standard Stellar asset.",
  }));

  const assetProblem = checkAsset(destination.class, asset, input.fallbackDestination);
  if (assetProblem) reasons.push(assetProblem);

  let amount = 0n;
  try {
    amount = parseAmount(input.amount, asset.decimals);
  } catch (error) {
    if (!(error instanceof SluiceError)) throw error;
    reasons.push(error.problem);
  }

  // The paying account.
  if (!source.exists) {
    reasons.push(problem("SOURCE_UNFUNDED"));
  } else if (!source.holdsAsset) {
    reasons.push(problem("SOURCE_TRUSTLINE_MISSING"));
  } else if (!source.authorised) {
    reasons.push(problem("SOURCE_NOT_AUTHORISED"));
  } else {
    const available =
      asset.kind === "native" ? maxZero(source.available - FEE_HEADROOM) : source.available;
    if (amount > available) {
      reasons.push(
        problem("INSUFFICIENT_BALANCE", {
          message: `The paying account can send up to ${formatAmount(available, asset.decimals)} ${asset.code}, which is less than this amount.`,
        }),
      );
    }
    if (source.availableForFees < FEE_HEADROOM) reasons.push(problem("INSUFFICIENT_FEE_BALANCE"));
  }

  // The receiving side.
  let opensAccount = false;
  if (recipient) {
    if (!recipient.exists) {
      if (toContract) {
        reasons.push(problem("DESTINATION_CONTRACT_MISSING"));
      } else if (destination.class === "classic" && asset.kind === "native" && amount >= MINIMUM_OPENING_BALANCE) {
        opensAccount = true;
      } else if (!isToken) {
        reasons.push(problem("DESTINATION_UNFUNDED"));
      }
    } else if (!recipient.holdsAsset) {
      reasons.push(problem("DESTINATION_TRUSTLINE_MISSING"));
    } else if (!recipient.authorised) {
      reasons.push(problem("DESTINATION_NOT_AUTHORISED"));
    } else if (recipient.room !== undefined && amount > recipient.room) {
      reasons.push(problem("DESTINATION_LIMIT_REACHED"));
    }
  }

  const [first, ...rest] = reasons;
  if (first !== undefined) {
    return {
      status: "blocked",
      route: "blocked",
      destination,
      asset,
      source: source.address,
      explanation,
      reasons: [first, ...rest],
    };
  }

  const common = { status: "ready", destination, asset, amount, source: source.address } as const;
  const memo = input.memo === undefined ? {} : { memo: input.memo };

  if (toContract || isToken) {
    return {
      ...common,
      route: "contract-transfer",
      operation: {
        type: "transfer",
        contract: asset.contract,
        destination: destination.address,
        amount,
        stellarAsset: !isToken,
      },
      explanation:
        isToken && !toContract
          ? "This is a standard Stellar account address. The asset is a custom token, so Sluice will send it with a contract transfer."
          : explanation,
      rule: isToken ? "TOKEN_MOVES_THROUGH_ITS_CONTRACT" : "CONTRACT_TAKES_ASSET_CONTRACT_TRANSFER",
    };
  }

  if (opensAccount) {
    return {
      ...common,
      route: "classic-payment",
      operation: { type: "create-account", destination: destination.address, amount, ...memo },
      explanation:
        "This is a standard Stellar account address that has not been used yet. This payment will open the account.",
      rule: "UNOPENED_ACCOUNT_IS_CREATED",
    };
  }

  return {
    ...common,
    route: "classic-payment",
    operation: {
      type: "payment",
      destination: destination.address,
      asset: asset.issuer === undefined ? { code: asset.code } : { code: asset.code, issuer: asset.issuer },
      amount,
      ...memo,
    },
    explanation,
    rule: "ACCOUNT_TAKES_CLASSIC_PAYMENT",
  };
}

function maxZero(value: bigint): bigint {
  return value < 0n ? 0n : value;
}
