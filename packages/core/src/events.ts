import { scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk/base";
import type { Destination } from "./classify.js";
import { fail } from "./problems.js";

/** A token movement as the ledger recorded it. */
export interface TransferEvent {
  /** An issuer sending its own asset is recorded as a mint. */
  type: "transfer" | "mint";
  contract: string;
  from?: string;
  to: string;
  /** "native" or "CODE:ISSUER". Custom tokens do not report it. */
  asset?: string;
  amount: bigint;
  /** Present only when the ledger recorded an id. Zero is a real id. */
  toMuxedId?: bigint;
}

/** Reads a transfer or mint out of a contract event, or returns undefined for any other event. */
export function decodeTransferEvent(event: xdr.ContractEvent): TransferEvent | undefined {
  if (event.contractId === null) return undefined;
  const body = event.body.value;
  const topics = body.topics.map((topic) => scValToNative(topic) as unknown);
  const type = topics[0];
  if (type !== "transfer" && type !== "mint") return undefined;

  const parties = type === "transfer" ? topics.slice(1, 3) : [undefined, topics[1]];
  const [from, to] = parties;
  if (typeof to !== "string") return undefined;
  const asset = topics[type === "transfer" ? 3 : 2];

  // A bare number when there is no id, a map when there is.
  const data = scValToNative(body.data) as unknown;
  let amount: unknown = data;
  let toMuxedId: unknown;
  if (typeof data === "object" && data !== null) {
    ({ amount, to_muxed_id: toMuxedId } = data as { amount?: unknown; to_muxed_id?: unknown });
  }
  if (typeof amount !== "bigint") return undefined;

  return {
    type,
    contract: StrKey.encodeContract(event.contractId.value),
    ...(typeof from === "string" ? { from } : {}),
    to,
    ...(typeof asset === "string" ? { asset } : {}),
    amount,
    ...(typeof toMuxedId === "bigint" ? { toMuxedId } : {}),
  };
}

export interface ExpectedTransfer {
  destination: Destination;
  amount: bigint;
  /** The asset's contract. Events from any other contract are ignored. */
  contract: string;
}

/**
 * Finds the event for a transfer and checks it says what was intended.
 *
 * This is what proves the identifier survived. An address with an id must
 * produce an event with exactly that id; anything else throws, with the
 * transaction hash attached, because by this point the money has moved.
 */
export function verifyTransfer(
  events: readonly TransferEvent[],
  expected: ExpectedTransfer,
  hash?: string,
): TransferEvent {
  const { destination, amount, contract } = expected;
  const at = hash === undefined ? {} : { hash };
  const event = events.find((e) => e.contract === contract && e.to === destination.base);
  if (event === undefined) {
    return fail("EVENT_MISMATCH", { detail: `No transfer to ${destination.base} was recorded by ${contract}.`, ...at });
  }
  if (event.amount !== amount) {
    return fail("EVENT_MISMATCH", { detail: `Recorded amount ${event.amount}, expected ${amount}.`, ...at });
  }
  if (destination.id !== undefined && event.toMuxedId !== destination.id) {
    return fail("IDENTIFIER_MISMATCH", {
      detail: `to_muxed_id is ${event.toMuxedId ?? "absent"}, expected ${destination.id}.`,
      ...at,
    });
  }
  return event;
}
