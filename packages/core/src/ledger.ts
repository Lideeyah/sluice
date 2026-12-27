import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { Destination } from "./classify.js";
import type { AssetSnapshot, RecipientSnapshot, SourceSnapshot } from "./plan.js";
import { fail, SluiceError } from "./problems.js";

const BASE_RESERVE = 5_000_000n;
const AUTHORISED = 1;

/** Retries reads that fail for transport reasons. Never used for submission. */
export async function reading<T>(read: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (error instanceof SluiceError) throw error;
      if (attempt >= attempts) return fail("NETWORK_UNREACHABLE", { detail: String(error), cause: error });
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
    }
  }
}

function accountKey(address: string): xdr.LedgerKey {
  return xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrPublicKey() }),
  );
}

function trustlineKey(address: string, asset: Asset): xdr.LedgerKey {
  return xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
      asset: asset.toTrustLineXdrObject(),
    }),
  );
}

function instanceKey(contract: string): xdr.LedgerKey {
  return new Contract(contract).getFootprint();
}

/** Fetches entries in one call, so every answer is from the same ledger. */
async function fetchEntries(
  server: rpc.Server,
  keys: Record<string, xdr.LedgerKey | undefined>,
): Promise<Record<string, xdr.LedgerEntryData | undefined>> {
  const wanted = Object.entries(keys).filter((pair): pair is [string, xdr.LedgerKey] => pair[1] !== undefined);
  const unique = new Map(wanted.map(([, key]) => [key.toXDR("base64"), key]));
  const { entries } = await reading(() => server.getLedgerEntries(...unique.values()));
  const found = new Map(entries.map((entry) => [entry.key.toXDR("base64"), entry.val]));
  return Object.fromEntries(wanted.map(([name, key]) => [name, found.get(key.toXDR("base64"))]));
}

function spendableNative(entry: xdr.AccountEntry): bigint {
  let selling = 0n;
  let sponsored = 0;
  let sponsoring = 0;
  if (entry.ext.type === "v1") {
    const v1 = entry.ext.v1;
    selling = v1.liabilities.selling;
    if (v1.ext.type === "v2") {
      sponsored = v1.ext.v2.numSponsored;
      sponsoring = v1.ext.v2.numSponsoring;
    }
  }
  const reserve = BigInt(2 + entry.numSubEntries + sponsoring - sponsored) * BASE_RESERVE;
  const free = entry.balance - reserve - selling;
  return free > 0n ? free : 0n;
}

/** Simulates a read-only contract call. Nothing is submitted. */
export async function readContract(
  server: rpc.Server,
  networkPassphrase: string,
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> {
  // Read-only calls need a well-formed source, not a real one.
  const source = new Account(StrKey.encodeEd25519PublicKey(new Uint8Array(32)), "0");
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase })
    .setTimeout(60)
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .build();
  const result = await reading(() => server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(result)) throw new Error(result.error);
  return result.result === undefined ? undefined : scValToNative(result.result.retval);
}

/** Works out what an asset reference means and whether its contract exists. */
export async function resolveAsset(
  server: rpc.Server,
  networkPassphrase: string,
  ref: string,
): Promise<AssetSnapshot> {
  const text = ref.trim();
  let asset: Asset;

  if (StrKey.isValidContract(text)) {
    const { instance } = await fetchEntries(server, { instance: instanceKey(text) });
    if (instance?.type !== "contractData" || instance.contractData.val.type !== "scvContractInstance") {
      return fail("ASSET_INVALID", {
        message: "There is no token at this contract address.",
        action: "Check the address, or choose an asset from the list.",
      });
    }
    if (instance.contractData.val.instance.executable.type !== "contractExecutableStellarAsset") {
      return resolveToken(server, networkPassphrase, text);
    }
    // The contract belongs to a Stellar asset, so treat it as that asset.
    const name = String(await readContract(server, networkPassphrase, text, "name"));
    asset = name === "native" ? Asset.native() : parseClassicAsset(name);
  } else {
    asset = text === "native" || text.toUpperCase() === "XLM" ? Asset.native() : parseClassicAsset(text);
  }

  const contract = asset.contractId(networkPassphrase);
  const { instance } = await fetchEntries(server, { instance: instanceKey(contract) });
  const issuer = asset.isNative() ? undefined : asset.getIssuer();
  return {
    ref: asset.isNative() ? "native" : `${asset.getCode()}:${issuer}`,
    kind: asset.isNative() ? "native" : "classic",
    code: asset.getCode(),
    ...(issuer === undefined ? {} : { issuer }),
    decimals: 7,
    contract,
    contractDeployed: instance !== undefined,
  };
}

function parseClassicAsset(text: string): Asset {
  const [code, issuer, extra] = text.split(":");
  try {
    if (!code || !issuer || extra !== undefined) throw new Error("expected CODE:ISSUER");
    return new Asset(code, issuer);
  } catch (error) {
    return fail("ASSET_INVALID", { detail: String(error) });
  }
}

async function resolveToken(server: rpc.Server, networkPassphrase: string, contract: string): Promise<AssetSnapshot> {
  try {
    const [decimals, symbol] = await Promise.all([
      readContract(server, networkPassphrase, contract, "decimals"),
      readContract(server, networkPassphrase, contract, "symbol"),
    ]);
    return { ref: contract, kind: "token", code: String(symbol), decimals: Number(decimals), contract, contractDeployed: true };
  } catch (error) {
    if (error instanceof SluiceError && error.code === "NETWORK_UNREACHABLE") throw error;
    return fail("ASSET_INVALID", {
      message: "The contract at this address is not a token.",
      action: "Check the address, or choose an asset from the list.",
      detail: String(error),
    });
  }
}

export interface Inspection {
  source: SourceSnapshot;
  recipient?: RecipientSnapshot;
}

/** Reads both sides of a transfer from the ledger. */
export async function inspectParties(
  server: rpc.Server,
  networkPassphrase: string,
  source: string,
  asset: AssetSnapshot,
  destination: Destination | undefined,
): Promise<Inspection> {
  const classic = asset.kind === "classic" ? new Asset(asset.code, asset.issuer) : undefined;
  const toAccount = destination?.class === "classic" || destination?.class === "muxed";

  const [entries, tokenBalance] = await Promise.all([
    fetchEntries(server, {
      source: accountKey(source),
      sourceLine: classic && asset.issuer !== source ? trustlineKey(source, classic) : undefined,
      recipient: destination && (toAccount ? accountKey(destination.base) : instanceKey(destination.base)),
      recipientLine:
        destination && toAccount && classic && asset.issuer !== destination.base
          ? trustlineKey(destination.base, classic)
          : undefined,
    }),
    asset.kind === "token"
      ? readContract(server, networkPassphrase, asset.contract, "balance", [
          nativeToScVal(Address.fromString(source)),
        ]).then((value) => (typeof value === "bigint" ? value : 0n))
      : undefined,
  ]);

  const account = entries["source"]?.type === "account" ? entries["source"].account : undefined;
  const native = account ? spendableNative(account) : 0n;
  const line = entries["sourceLine"]?.type === "trustline" ? entries["sourceLine"].trustLine : undefined;

  const snapshot: SourceSnapshot = {
    address: source,
    exists: account !== undefined,
    holdsAsset: true,
    authorised: true,
    available: native,
    availableForFees: native,
  };
  if (tokenBalance !== undefined) {
    snapshot.available = tokenBalance;
  } else if (classic && asset.issuer === source) {
    snapshot.available = 2n ** 63n - 1n; // An issuer creates what it sends.
  } else if (classic) {
    snapshot.holdsAsset = line !== undefined;
    snapshot.authorised = line === undefined || (line.flags & AUTHORISED) !== 0;
    const selling = line?.ext.type === "v1" ? line.ext.v1.liabilities.selling : 0n;
    snapshot.available = line ? line.balance - selling : 0n;
  }

  if (destination === undefined) return { source: snapshot };

  const recipient: RecipientSnapshot = {
    exists: entries["recipient"] !== undefined,
    holdsAsset: true,
    authorised: true,
  };
  if (toAccount && classic && asset.issuer !== destination.base) {
    const theirs = entries["recipientLine"]?.type === "trustline" ? entries["recipientLine"].trustLine : undefined;
    recipient.holdsAsset = theirs !== undefined;
    recipient.authorised = theirs === undefined || (theirs.flags & AUTHORISED) !== 0;
    if (theirs) {
      const buying = theirs.ext.type === "v1" ? theirs.ext.v1.liabilities.buying : 0n;
      recipient.room = theirs.limit - theirs.balance - buying;
    }
  }
  return { source: snapshot, recipient };
}
