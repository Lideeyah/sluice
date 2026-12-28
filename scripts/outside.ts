// Contracts on testnet that Sluice did not deploy, used to show that a payment
// reaches a contract nobody here controls. They are known only by their ids.
import { Contract, rpc } from "@stellar/stellar-sdk";
import { RPC } from "./lib.ts";

export const OUTSIDE = [
  "CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK",
  "CBJCLW7X46KVERGB7I4V4JCKBKGT2B7AHRJINWGQBJUVS2Y6SZQQB3OS",
  "CCA634SMJFPZ2WXTK2CFH2MHK6R4BIY4MPV5WFGHXNRB7H2CE3E62IGQ",
  "CCYLKXZTIISWNRBT4YQMHBD7XRPC4MSID5VPX2RNUNZACQFNFV3QJCS6",
  "CANNB2BT6SQBZLHU4BEB67LZAZPAXKPZQ3AGNOMHZRU4RJKYMM6OFUH2",
  "CCBX47PN5DKGQZAUCS4MAMU6PUDZISSKN7IDIP3KY5A6ZYXNZMEX6XZT",
  "CC6QNCFMTSBRP7MANJ6YBEHHHWWYKBMBCI5BYRPDC27E3NAF2LOAK5PN",
  "CDC7HTTN4SRHUJ7JS4ZJQRTT2EXWP6EAOZSP34FQUDXUEXGKEGVUA6B7",
];

/** The fewest that make the point. */
export const ENOUGH = 4;

/**
 * Why a contract cannot be used, or undefined if it is live. An archived
 * contract still has an entry, so finding one is not enough: its time to live
 * has to reach past the current ledger.
 */
export async function notLive(contract: string): Promise<string | undefined> {
  const reply = await new rpc.Server(RPC).getLedgerEntries(new Contract(contract).getFootprint());
  const entry = reply.entries[0];
  if (!entry) return "it has no entry on the ledger";
  const until = entry.liveUntilLedgerSeq ?? 0;
  if (until === 0) return "it is archived";
  return until < reply.latestLedger ? `it expired at ledger ${until}` : undefined;
}
