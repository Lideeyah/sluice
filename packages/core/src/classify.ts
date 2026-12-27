import { StrKey, encodeMuxedAccount, encodeMuxedAccountToAddress, encodeMuxedContractAddress } from "@stellar/stellar-sdk/base";
import { fail } from "./problems.js";

export type DestinationClass = "classic" | "muxed" | "contract" | "muxed-contract";

export type Destination =
  | { class: "classic" | "contract"; address: string; base: string; id?: undefined }
  | { class: "muxed" | "muxed-contract"; address: string; base: string; id: bigint };

export const MAX_ID = 2n ** 64n - 1n;

/** The last eight bytes of an `M…` or `W…` payload hold the id, big-endian. */
function splitMuxed(payload: Uint8Array): { key: Uint8Array; id: bigint } {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return { key: payload.slice(0, 32), id: view.getBigUint64(32, false) };
}

/**
 * Says what kind of Stellar address this is and takes it apart.
 *
 * Throws a `SluiceError` for anything that is not one of the four classes that
 * can receive a withdrawal. The checksum is always verified, so an address with
 * one wrong character is reported as mistyped and never classified by prefix.
 */
export function classify(input: string): Destination {
  const address = input.trim();
  if (address === "") fail("ADDRESS_EMPTY");

  if (StrKey.isValidEd25519PublicKey(address)) {
    return { class: "classic", address, base: address };
  }
  if (StrKey.isValidContract(address)) {
    return { class: "contract", address, base: address };
  }
  if (StrKey.isValidMed25519PublicKey(address)) {
    const { key, id } = splitMuxed(StrKey.decodeMed25519PublicKey(address));
    return { class: "muxed", address, base: StrKey.encodeEd25519PublicKey(key), id };
  }
  if (StrKey.isValidMuxedContract(address)) {
    const { key, id } = splitMuxed(StrKey.decodeMuxedContract(address));
    return { class: "muxed-contract", address, base: StrKey.encodeContract(key), id };
  }

  // A secret key must never be echoed back, so no detail is attached.
  if (StrKey.isValidEd25519SecretSeed(address)) fail("ADDRESS_IS_SECRET");

  if (
    StrKey.isValidClaimableBalance(address) ||
    StrKey.isValidLiquidityPool(address) ||
    StrKey.isValidSignedPayload(address)
  ) {
    fail("ADDRESS_UNSUPPORTED");
  }
  if (/^[GMCW][A-Z2-7]{20,}$/i.test(address)) fail("ADDRESS_MISTYPED");
  return fail("ADDRESS_UNRECOGNISED");
}

function assertId(id: bigint): void {
  if (id < 0n || id > MAX_ID) throw new RangeError("id must fit in an unsigned 64-bit integer");
}

/** `C…` plus an id gives the `W…` address for that customer. */
export function encodeMuxedContract(contract: string, id: bigint): string {
  assertId(id);
  return encodeMuxedContractAddress(contract, id.toString());
}

/** `G…` plus an id gives the `M…` address for that customer. */
export function encodeMuxed(account: string, id: bigint): string {
  assertId(id);
  return encodeMuxedAccountToAddress(encodeMuxedAccount(account, id.toString()));
}
