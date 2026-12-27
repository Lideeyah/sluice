import { Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk/base";
import { encodeMuxed, encodeMuxedContract, type AssetSnapshot, type PlanInput, type SourceSnapshot } from "../src/index.js";

export const NETWORK = Networks.TESTNET;

export const newAccount = () => Keypair.random().publicKey();
export const newContract = () => StrKey.encodeContract(crypto.getRandomValues(new Uint8Array(32)));

/** One fresh address of every class, sharing an account and a contract. */
export function newAddresses(id = 4242n) {
  const account = newAccount();
  const contract = newContract();
  return {
    account,
    contract,
    id,
    classic: account,
    muxed: encodeMuxed(account, id),
    "muxed-contract": encodeMuxedContract(contract, id),
  };
}

export const native: AssetSnapshot = {
  ref: "native",
  kind: "native",
  code: "XLM",
  decimals: 7,
  contract: Asset.native().contractId(NETWORK),
  contractDeployed: true,
};

export function newAsset(overrides: Partial<AssetSnapshot> = {}): AssetSnapshot {
  const issuer = newAccount();
  return {
    ref: `TUSD:${issuer}`,
    kind: "classic",
    code: "TUSD",
    issuer,
    decimals: 7,
    contract: new Asset("TUSD", issuer).contractId(NETWORK),
    contractDeployed: true,
    ...overrides,
  };
}

export function newToken(): AssetSnapshot {
  const contract = newContract();
  return { ref: contract, kind: "token", code: "PTS", decimals: 2, contract, contractDeployed: true };
}

export function newSource(overrides: Partial<SourceSnapshot> = {}): SourceSnapshot {
  return {
    address: newAccount(),
    exists: true,
    holdsAsset: true,
    authorised: true,
    available: 1_000_0000000n,
    availableForFees: 50_0000000n,
    ...overrides,
  };
}

export function newInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    destination: newAddresses()["muxed-contract"],
    amount: "25",
    asset: newAsset(),
    source: newSource(),
    recipient: { exists: true, holdsAsset: true, authorised: true },
    ...overrides,
  };
}
