# @sluice/core

Routes a Stellar withdrawal to the operation its destination needs, and proves the identifier arrived.

```ts
import { createSluice } from "@sluice/core";

const sluice = createSluice({ rpcUrl: "https://soroban-testnet.stellar.org" });

const plan = await sluice.plan({ source, destination, asset: "native", amount: "25" });
if (plan.status === "blocked") throw new Error(plan.reasons[0].message);

const simulated = await sluice.simulate(sluice.build(plan, await sluice.loadAccount(source)));
if (!simulated.ok) throw new Error(simulated.problem.message);

simulated.transaction.sign(keypair);
const { hash } = await sluice.submit(simulated.transaction);
const receipt = await sluice.confirm(hash);
```

`classify` and `plan` are pure and run anywhere, including a browser, from `@sluice/core/routing`.

| Destination | Operation built |
|---|---|
| `G…` account | Classic payment |
| `M…` account with an id | Classic payment |
| `C…` contract | Asset contract `transfer` |
| `W…` contract with an id | Asset contract `transfer`, id included |

`confirm` reads the transfer event back from the ledger. If the destination carries an id and the event does not report exactly that id, it throws `IDENTIFIER_MISMATCH`.

Every error is a `SluiceError` whose `problem` has a `code`, a `message` and an `action`.
