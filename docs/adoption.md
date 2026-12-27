# Adopting Sluice in an existing payout path

The change is one function. Nothing else about the payout system moves: the queue, the approvals, the signing key and the ledger account stay where they are.

## Before and after

The code on the removed lines is [`examples/before.mjs`](examples/before.mjs), a payout function of the usual kind. It throws "destination is invalid" for any `C…` or `W…` address. The code on the added lines is [`examples/payout.mjs`](examples/payout.mjs). `pnpm verify` runs both files against testnet.

```diff
-import { Asset, BASE_FEE, Horizon, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
+import { createSluice } from "@sluice/core";
 
-const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
+const sluice = createSluice({ rpcUrl: "https://soroban-testnet.stellar.org" });
 
-/** The usual payout path: every withdrawal becomes a payment operation. */
-export async function payOut({ signer, destination, asset, amount, memo }) {
-  const [code, issuer] = asset.split(":");
-  const account = await horizon.loadAccount(signer.publicKey());
-  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
-    .addOperation(
-      Operation.payment({
-        destination, // Throws "destination is invalid" for C and W addresses.
-        asset: issuer ? new Asset(code, issuer) : Asset.native(),
-        amount,
-      }),
-    )
-    .setTimeout(60);
-  if (memo) builder.addMemo(Memo.text(memo));
+/** Pays any Stellar address. `signer` is a Keypair from @stellar/stellar-sdk. */
+export async function payOut({ signer, destination, asset, amount }) {
+  const source = signer.publicKey();
 
-  const transaction = builder.build();
-  transaction.sign(signer);
-  const { hash } = await horizon.submitTransaction(transaction);
-  return { sent: true, hash };
+  // Decide the operation, or learn why there is not one.
+  const plan = await sluice.plan({ source, destination, asset, amount });
+  if (plan.status === "blocked") return { sent: false, reasons: plan.reasons };
+
+  // Try it against the ledger without sending anything.
+  const built = sluice.build(plan, await sluice.loadAccount(source));
+  const dryRun = await sluice.simulate(built);
+  if (!dryRun.ok) return { sent: false, reasons: [dryRun.problem] };
+
+  // Send it. confirm() throws if the recorded id is not the one in the address.
+  dryRun.transaction.sign(signer);
+  const { hash } = await sluice.submit(dryRun.transaction);
+  return { sent: true, receipt: await sluice.confirm(hash) };
 }
```

## Installing

The library is not on a public registry yet. Build it from this repository:

```bash
pnpm --filter @sluice/core build && pnpm --filter @sluice/core pack-tarball
```

Then install the file it writes, `packages/core/dist-pack/sluice-core.tgz`, in the payout service. A running Sluice also serves it, and the Integrate page shows that install line.

## What changes for the institution

**Validating addresses.** Withdrawal forms usually accept `G…` and sometimes `M…`. Use `classify` from `@sluice/core/routing`, which runs in a browser and has no network access. It checks the checksum and throws an error with a message fit to show a customer.

**Memos.** A withdrawal form that insists on a memo will block every `W…` withdrawal, because the network rejects a memo on a contract transfer. Ask for a memo only when `classify` returns `classic`. The number in a `W…` or `M…` address replaces it.

**Fees.** A classic payment costs a fixed 0.00001 XLM when the network is quiet. A contract transfer costs more, and more again the first time a contract receives an asset. The transfers recorded in this repository cost between about 0.0005 and 0.011 XLM. `simulate` returns the ceiling before anything is signed.

**Reconciliation.** Horizon's payment list is not the place to confirm a contract transfer. `confirm` reads the transfer event from the ledger and checks the contract, the recipient, the amount and the id. Store `receipt.hash`, `receipt.ledger` and `receipt.toMuxedId`.

**Signing.** `simulate` returns an unsigned transaction. Sign it with whatever signs today, including a hardware module or a remote signer. The library never sees a key.

## Sending exactly once

Submitting the same signed transaction twice is harmless, because the network accepts each one only once. Building a second transaction for the same withdrawal is what pays twice.

So store the signed transaction and its hash before calling `submit`. After a crash or a timeout, look up that hash with `lookup`. If it is unknown and its time limit has not passed, submit the same bytes again. Build a new transaction only when `lookup` reports a ledger closed after the time limit and still does not know the hash.

`packages/server/src/withdrawals.ts` does this, and `packages/server/test/live.test.ts` stops the service at both awkward moments to prove it.

## Handling errors

Every failure is a `SluiceError` with a `problem`:

| Field | Use |
|---|---|
| `code` | Stable. Branch on this |
| `message` | What happened, in one sentence an operator can read |
| `action` | What to do next |
| `remedy` | A hint for an interface, such as `remove-memo` |
| `fallback` | A classic address that can be paid instead, if one was supplied |
| `detail` | The raw diagnostic, for a log |

Two codes need a person: `IDENTIFIER_MISMATCH` and `EVENT_MISMATCH`. Both mean money moved and the ledger's record is not what was intended. Never retry them automatically.
