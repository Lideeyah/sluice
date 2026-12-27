/**
 * Everything that can stop a withdrawal, in one place.
 *
 * `message` and `action` are product copy. They are shown to operators as
 * written, so they say what happened and what to do next in plain words, and
 * leave protocol terms to `detail`.
 */

/** Something an interface can offer as a button next to the explanation. */
export type Remedy =
  | "edit-destination"
  | "edit-amount"
  | "remove-memo"
  | "choose-asset"
  | "use-fallback"
  | "add-fallback"
  | "top-up"
  | "dry-run-again"
  | "wait";

export interface Problem {
  /** Stable machine code. */
  code: ProblemCode;
  /** One sentence naming the cause. */
  message: string;
  /** One sentence naming the next step. */
  action: string;
  remedy?: Remedy;
  /** A classic address that can be paid instead, when the caller supplied one. */
  fallback?: string;
  /** Raw diagnostic for an engineer. Never needed to understand the problem. */
  detail?: string;
}

interface Entry {
  message: string;
  action: string;
  remedy?: Remedy;
}

const CATALOG = {
  // Reading the destination
  ADDRESS_EMPTY: {
    message: "There is no destination yet.",
    action: "Enter the address the customer gave you.",
    remedy: "edit-destination",
  },
  ADDRESS_IS_SECRET: {
    message: "This is a secret key, not an address.",
    action: "Remove it now, treat that account as exposed, and ask for the public address instead.",
    remedy: "edit-destination",
  },
  ADDRESS_MISTYPED: {
    message: "This looks like a Stellar address, but a character is missing or wrong.",
    action: "Copy the full address again from where the customer sent it.",
    remedy: "edit-destination",
  },
  ADDRESS_UNSUPPORTED: {
    message: "This is a Stellar identifier, but not one that can receive a withdrawal.",
    action: "Ask the customer for an address that starts with G, M, C or W.",
    remedy: "edit-destination",
  },
  ADDRESS_UNRECOGNISED: {
    message: "This is not a Stellar address.",
    action: "Check that the customer sent a Stellar address, which starts with G, M, C or W.",
    remedy: "edit-destination",
  },

  // The instruction itself
  AMOUNT_INVALID: {
    message: "The amount is not a number this asset can be sent in.",
    action: "Enter an amount above zero, with no more decimal places than the asset allows.",
    remedy: "edit-amount",
  },
  ASSET_INVALID: {
    message: "This asset could not be recognised.",
    action: "Choose an asset from the list, or enter it as CODE:ISSUER or as a token contract address.",
    remedy: "choose-asset",
  },
  MEMO_INVALID: {
    message: "The memo is not in a form the network accepts.",
    action: "Use up to 28 characters of text, or a whole number.",
    remedy: "remove-memo",
  },
  MEMO_ON_MUXED_CONTRACT: {
    message: "This address already contains the customer number, and a payment to it cannot carry a memo as well.",
    action: "Remove the memo. The customer number inside the address does the same job.",
    remedy: "remove-memo",
  },
  MEMO_ON_CONTRACT: {
    message: "A payment to a smart contract address cannot carry a memo.",
    action: "Remove the memo, or ask the customer for an address that includes their customer number.",
    remedy: "remove-memo",
  },
  MEMO_ON_MUXED: {
    message: "This address already contains the customer number, so a memo would give the payment two references.",
    action: "Remove the memo. The customer number inside the address is the one that counts.",
    remedy: "remove-memo",
  },

  // The asset
  TOKEN_CANNOT_CARRY_ID: {
    message: "This is a custom token, and custom tokens cannot be relied on to deliver the customer number in this address.",
    action: "Send a standard Stellar asset instead, or pay the customer at a standard account address.",
    remedy: "add-fallback",
  },
  ASSET_CONTRACT_MISSING: {
    message: "This asset has not been set up for contract transfers, so it cannot reach a smart contract address.",
    action: "Send a different asset, or pay the customer at a standard account address.",
    remedy: "add-fallback",
  },

  // The paying account
  SOURCE_UNFUNDED: {
    message: "The paying account has not been opened on the network yet.",
    action: "Add funds to it, then try again.",
    remedy: "top-up",
  },
  SOURCE_TRUSTLINE_MISSING: {
    message: "The paying account does not hold this asset.",
    action: "Choose an asset the account holds.",
    remedy: "choose-asset",
  },
  SOURCE_NOT_AUTHORISED: {
    message: "The issuer of this asset has frozen it on the paying account.",
    action: "Contact the asset issuer, or choose another asset.",
    remedy: "choose-asset",
  },
  INSUFFICIENT_BALANCE: {
    message: "The paying account does not hold enough to send this amount.",
    action: "Lower the amount, or add funds to the account.",
    remedy: "edit-amount",
  },
  INSUFFICIENT_FEE_BALANCE: {
    message: "The paying account does not have enough XLM to cover the network fee.",
    action: "Add XLM to the account, then try again.",
    remedy: "top-up",
  },

  // The receiving side
  DESTINATION_UNFUNDED: {
    message: "The receiving account has not been opened on the network yet, so it cannot receive this.",
    action: "Ask the customer to open the account first, or send at least 1 XLM to its G address, which opens it.",
    remedy: "edit-destination",
  },
  DESTINATION_TRUSTLINE_MISSING: {
    message: "The receiving account has not been set up to accept this asset.",
    action: "Ask the customer to add the asset in their wallet, or send XLM instead.",
    remedy: "choose-asset",
  },
  DESTINATION_NOT_AUTHORISED: {
    message: "The issuer of this asset has not approved the receiving account to hold it.",
    action: "Ask the customer to contact the asset issuer, or send a different asset.",
    remedy: "choose-asset",
  },
  DESTINATION_LIMIT_REACHED: {
    message: "This amount would take the receiving account over the limit it set for this asset.",
    action: "Send a smaller amount, or ask the customer to raise their limit.",
    remedy: "edit-amount",
  },
  DESTINATION_CONTRACT_MISSING: {
    message: "There is no smart contract at this address, so money sent to it could not be recovered.",
    action: "Check with the customer that the address is for this network and copy it again.",
    remedy: "edit-destination",
  },

  // Simulating, submitting, confirming
  SIMULATION_FAILED: {
    message: "The network tried this transfer without sending it, and it would not have worked.",
    action: "Open the technical detail to see what the network reported, then check the destination and the asset.",
    remedy: "edit-destination",
  },
  PLAN_BLOCKED: {
    message: "This withdrawal is blocked and cannot be sent as it stands.",
    action: "Resolve the reason shown, then try again.",
  },
  NETWORK_BUSY: {
    message: "The network is busy and did not accept the transfer. Nothing was sent.",
    action: "Wait a few seconds and send again.",
    remedy: "wait",
  },
  NETWORK_UNREACHABLE: {
    message: "The Stellar network could not be reached.",
    action: "Check the internet connection and try again.",
    remedy: "wait",
  },
  SUBMISSION_REJECTED: {
    message: "The network refused the transfer before it was processed. Nothing was sent.",
    action: "Do the dry run again to rebuild the transfer from current information.",
    remedy: "dry-run-again",
  },
  TRANSACTION_FAILED: {
    message: "The network processed the transfer and it did not go through. No money moved except the fee.",
    action: "Do the dry run again to see what has changed.",
    remedy: "dry-run-again",
  },
  TRANSACTION_EXPIRED: {
    message: "The transfer was not picked up by the network in time and can no longer be processed. Nothing was sent.",
    action: "Do the dry run again, then send.",
    remedy: "dry-run-again",
  },
  CONFIRMATION_TIMEOUT: {
    message: "The transfer was sent, but the network has not confirmed it yet.",
    action: "Wait for it to confirm. Do not send it a second time.",
    remedy: "wait",
  },
  IDENTIFIER_MISMATCH: {
    message: "The money arrived, but the customer number recorded by the network is not the one in the address.",
    action: "Do not send again. Contact the receiving institution with the transaction reference.",
  },
  EVENT_MISMATCH: {
    message: "The network's record of this transfer does not match what was sent.",
    action: "Do not send again. Compare the transaction reference with the original instruction.",
  },
} as const satisfies Record<string, Entry>;

export type ProblemCode = keyof typeof CATALOG;

export const PROBLEM_CODES = Object.keys(CATALOG) as ProblemCode[];

export function problem(
  code: ProblemCode,
  extra: Partial<Pick<Problem, "message" | "action" | "remedy" | "fallback" | "detail">> = {},
): Problem {
  const entry: Entry = CATALOG[code];
  return { code, ...entry, ...extra };
}

/** Thrown wherever a function cannot return an answer. Carries the same shape. */
export class SluiceError extends Error {
  override readonly name = "SluiceError";
  readonly problem: Problem;
  /** Set when a transaction exists on the ledger or may do. */
  readonly hash?: string;

  constructor(problem: Problem, options: { hash?: string; cause?: unknown } = {}) {
    super(problem.message, options.cause === undefined ? undefined : { cause: options.cause });
    this.problem = problem;
    if (options.hash !== undefined) this.hash = options.hash;
  }

  get code(): ProblemCode {
    return this.problem.code;
  }
}

export function fail(
  code: ProblemCode,
  extra: Parameters<typeof problem>[1] & { hash?: string; cause?: unknown } = {},
): never {
  const { hash, cause, ...rest } = extra;
  throw new SluiceError(problem(code, rest), {
    ...(hash === undefined ? {} : { hash }),
    ...(cause === undefined ? {} : { cause }),
  });
}
