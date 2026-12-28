// `pnpm interop`: pays contracts that Sluice did not deploy, each through an
// address with its own customer number, and checks what the ledger recorded.
// Stop a running `pnpm start` first, since both use the same database.
import { randomBytes } from "node:crypto";
import { classify, encodeMuxedContract } from "@sluice/core";
import { recorded, startService } from "./lib.ts";
import { ENOUGH, notLive, OUTSIDE } from "./outside.ts";

const live: string[] = [];
for (const contract of OUTSIDE) {
  const reason = await notLive(contract);
  if (reason) console.log(`SKIPPED ${contract}: ${reason}`);
  else live.push(contract);
}
if (live.length < ENOUGH) {
  console.error(`Only ${live.length} of these contracts are live, and at least ${ENOUGH} are needed.`);
  process.exit(1);
}

const service = await startService({ own: true });
let failed = 0;
try {
  await service.client.ready();
  const ours = Object.values((await service.client.send("GET", "/api/evidence")).body.contracts);
  const used = new Set<bigint>();
  for (const [index, contract] of live.entries()) {
    try {
      if (ours.includes(contract)) throw new Error("Sluice deployed this contract");
      let customer: bigint;
      do customer = randomBytes(8).readBigUInt64BE();
      while (used.has(customer));
      used.add(customer);
      const destination = encodeMuxedContract(contract, customer);
      const settled = await service.client.pay({ destination, asset: "native", amount: `0.${index + 1}` });

      // Compared with the ledger's own event, not with what the receipt says.
      const fact = await recorded(settled.receipt.hash);
      const encoded = classify(destination).id;
      if (fact.id !== encoded) throw new Error(`MISMATCH: the address contains ${encoded} and the ledger recorded ${fact.id}`);
      if (fact.to !== contract) throw new Error(`MISMATCH: the ledger paid ${fact.to}`);
      console.log(`SETTLED ${contract}\n        ${destination}\n        to_muxed_id ${fact.id}, ${settled.amount} XLM, ledger ${fact.ledger}\n        ${settled.receipt.hash}`);
    } catch (error) {
      failed++;
      console.error(`FAILED  ${contract}: ${(error as Error).message}`);
    }
  }
} finally {
  await service.stop();
}
console.log(failed === 0 ? `\n${live.length} contracts paid, and every number matches its address.` : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
