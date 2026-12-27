import { createSluice } from "@sluice/core";

const sluice = createSluice({ rpcUrl: "https://soroban-testnet.stellar.org" });

/** Pays any Stellar address. `signer` is a Keypair from @stellar/stellar-sdk. */
export async function payOut({ signer, destination, asset, amount }) {
  const source = signer.publicKey();

  // Decide the operation, or learn why there is not one.
  const plan = await sluice.plan({ source, destination, asset, amount });
  if (plan.status === "blocked") return { sent: false, reasons: plan.reasons };

  // Try it against the ledger without sending anything.
  const built = sluice.build(plan, await sluice.loadAccount(source));
  const dryRun = await sluice.simulate(built);
  if (!dryRun.ok) return { sent: false, reasons: [dryRun.problem] };

  // Send it. confirm() throws if the recorded id is not the one in the address.
  dryRun.transaction.sign(signer);
  const { hash } = await sluice.submit(dryRun.transaction);
  return { sent: true, receipt: await sluice.confirm(hash) };
}
