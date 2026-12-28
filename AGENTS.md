# Run and check Sluice

Sluice pays withdrawals to any Stellar address, including the `W…` addresses that combine a smart contract with a 64-bit customer number, and checks that the number the ledger recorded is the one in the address. It is a TypeScript library (`packages/core`), a withdrawal service (`packages/server`), a web console (`apps/console`) and two Rust contracts (`contracts`).

## Prerequisites

| Tool | Version |
|---|---|
| Node | 22.22 or later, 24, or 26 or later. Tested on 24.13.0 and 24.24.0 |
| pnpm | 12.31.0 |
| git | Any recent version |

- macOS or Linux, with access to the internet. Sluice talks to the public Stellar test network.
- About 1.5 GB of free disk space, most of it for the browser that `pnpm verify` uses.
- No account, key, wallet or configuration is needed. Rust is not needed, because the compiled contracts are in `contracts/wasm`.

If pnpm is not installed, either install it:

```bash
npm install --global pnpm@12.31.0
```

or put `npx --yes pnpm@12.31.0` wherever these instructions say `pnpm`. Nothing is installed globally that way.

## Run

```bash
pnpm start
```

Without pnpm:

```bash
npx --yes pnpm@12.31.0 start
```

Then open `http://localhost:4780`. Set `SLUICE_PORT` to use another port.

On the first run this installs the packages, writes a new test key to `.env`, builds everything, starts the service, opens and funds a test account, and deploys a vault contract and a token contract. It takes about 40 seconds if the packages are already in the local cache, and about a minute and a half if they have to be downloaded. The address answers before the account is ready, and the console shows the progress. Later runs take a few seconds.

To check readiness without a browser, `GET http://localhost:4780/api/operators/current` returns `setup.status`, which becomes `ready`.

## Verify

```bash
pnpm verify
```

This takes about 6 minutes, or about 10 the first time, when it also downloads a browser. It uses its own ports, keys and databases, so it can run beside `pnpm start`. It needs a clean working tree, which a new clone has.

It exits with 0 and ends with `All checks passed.`, or exits with 1 and prints `FAIL` with a reason for each check that failed. A pass means that, during that run:

- a withdrawal to each address type settled on the live test network, and the recorded customer number matched the address;
- repeating a release sent one transaction, not several;
- the whole flow was completed in a real browser from an empty database;
- every transaction listed in the documents and in `evidence/` was found on the network, and its recorded number was read back and compared;
- a clean clone installed, built and started, with pnpm and without it.

The output is written to `docs/verification-run.txt`, and the screenshots in `docs/screenshots` are replaced. The copy of `docs/verification-run.txt` in the repository is from the last run before the last commit.

Faster, narrower commands: `pnpm test` runs the unit tests with no network, and `pnpm test:contracts` runs the contract tests and needs Rust.

## Check the claims without running anything

[`evidence/evidence.json`](evidence/evidence.json) lists the settled transactions. The same content is published as a page at <https://lideeyah.github.io/sluice/>.

| Key | Content |
|---|---|
| `network` | The network used |
| `contracts` | The contracts this installation deployed or uses |
| `proofs` | Transfers to every address type, using Sluice's own demo accounts and contracts |
| `outside` | Transfers to contracts that Sluice did not deploy |

Each entry in `proofs` and `outside` has:

| Field | Content |
|---|---|
| `claim` | What happened, in one sentence |
| `hash`, `explorerUrl` | The transaction, and its page on a public explorer |
| `destination.address` | The address that was paid |
| `destination.class` | `classic` (`G…`), `muxed` (`M…`), `contract` (`C…`) or `muxed-contract` (`W…`) |
| `destination.base`, `destination.id` | The account or contract inside the address, and the customer number. `id` is `null` for `G…` and `C…` |
| `amount`, `asset`, `ledger`, `closedAt`, `feeCharged` | The details of the transfer |
| `toMuxedId` | The number the ledger recorded. It should equal `destination.id` |
| `event` | The transfer event as read from the ledger. `amount` is in the asset's smallest unit |
| `credit` | The transaction in which the demo vault credited the customer, or `null` |
| `dryRun` | The estimate made before sending. This is simulated, and is labelled so |

Every hash resolves on a public explorer, at its `explorerUrl`. On stellar.expert, expand the operation to see the event with `to_muxed_id`. The summary line there leaves the recipient of a `W…` transfer blank.

Stellar's own API gives the same number as data:

```bash
curl -s https://horizon-testnet.stellar.org/transactions/abc6b111425d538939b80708718d4db5476647672ed6f90940b981d94559afc3/operations
```

In the reply, `asset_balance_changes[0].destination_muxed_id` is `4300846447439390979`, which is the `toMuxedId` of the first entry in `outside`. For an `M…` payment the field is `to_muxed_id`.

## Constraints

- **Testnet only.** The network is fixed in the code. Nothing here has real value.
- **The test network is reset periodically.** That removes its history, so the links and hashes stop resolving and `pnpm verify` fails at checks 10 and 24. To make new transactions and rewrite `evidence/` and the tables in the documents, stop `pnpm start` and run:

  ```bash
  pnpm matrix && pnpm interop && pnpm evidence
  ```

- **`pnpm interop` depends on contracts that belong to others.** It skips any that are not live and needs at least four. After a reset they are gone until their owners deploy them again. The list is in `scripts/outside.ts`, and any live testnet contracts can replace it.
- **The service has no login.** It accepts requests only from the computer it runs on.
- **The vault relies on its owner to report deposits,** because a Stellar contract is not told when it receives an asset. It never credits more than it received.
