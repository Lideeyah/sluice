# Sluice

Sluice lets an exchange, custodian or anchor pay withdrawals to `W…` addresses on Stellar, and proves that each customer's number arrived with the money.

A `W…` address is one smart contract plus a 64-bit customer number. Protocol 30 added them so that one contract can receive for many customers. The usual payout path builds a classic payment operation, and that operation has no way to name a contract, so the address is refused as invalid. For the person withdrawing, the money simply stays where it is. For the products that issue these addresses as deposit inboxes, it means being cut off from the places customer funds are actually held.

Stellar's Protocol 30 upgrade guide asks exchanges and custodians to support withdrawals to `W…` addresses. Sluice is that support built as something an institution can run, rather than a specification it has to read.

Sluice takes any Stellar destination, works out which operation it needs, tries it without sending, sends it, and returns a receipt with the number exactly as the ledger recorded it. If that number is not the one in the address, it reports a failure instead of a receipt.

It is three things that share one library:

- **`packages/core`**: the routing library. This is what an institution adds to its payout path.
- **`packages/server`**: a withdrawal queue that survives restarts and never pays twice.
- **`apps/console`**: the operator console. The whole job is done here, with no terminal step.

## Check it in five minutes

You need [Node](https://nodejs.org) 22.22 or later, 24, or 26 or later, and [pnpm](https://pnpm.io/installation). From the repository:

```bash
pnpm start
```

Without pnpm, this does the same using the npm that comes with Node:

```bash
npx --yes pnpm@12.31.0 start
```

That installs, builds and runs everything, then prints an address: `http://localhost:4780`. The first start opens a test account and deploys a vault contract, which takes about a minute. The console shows its progress.

1. Press **Use this address and do a dry run**. The card on the right names the address type and how it will be paid. The dry run is labelled as simulated.
2. Press **Send 25 TUSD to a contract address with a customer number**. Within about ten seconds a receipt opens.
3. On the receipt, compare `to_muxed_id` with the mux id in the address. Follow the reference to a public explorer and compare it there.
4. Open the **Queue**, then **Evidence**, using the buttons on the receipt.
5. Go back to **Compose** and try the other sample addresses. Then add a memo to a muxed contract address, or choose the PTS token, to see how a blocked payment is explained.

To check without running anything, open the transactions below. The same list with full detail is at [lideeyah.github.io/sluice](https://lideeyah.github.io/sluice/), which is [`evidence/index.html`](evidence/index.html) published as it is.

## Transactions on testnet

The machine-readable version is [`evidence/evidence.json`](evidence/evidence.json), under `proofs`.

<!-- transactions:start -->
| Destination | Amount | Recorded `to_muxed_id` | Ledger | Transaction |
|---|---|---|---|---|
| `W…` contract with an id | 25 TUSD | `4051` | 6477717 | [`62942c7dfbeb8e68ca0606568bf9afc86d8bf2cba20c9b15a44845304fcbc007`](https://stellar.expert/explorer/testnet/tx/62942c7dfbeb8e68ca0606568bf9afc86d8bf2cba20c9b15a44845304fcbc007) |
| `G…` account | 25 PTS | none | 6477728 | [`d774df3d8a02bf1f72a1ce7efefaec964a99fe893c2c068c70a32aa72455499e`](https://stellar.expert/explorer/testnet/tx/d774df3d8a02bf1f72a1ce7efefaec964a99fe893c2c068c70a32aa72455499e) |
| `G…` account | 25 PTS | none | 6477733 | [`95c208b24c1aa28cc99cc96e52ffa28d6b2a7f518e4af403f960dafcfc98a3a7`](https://stellar.expert/explorer/testnet/tx/95c208b24c1aa28cc99cc96e52ffa28d6b2a7f518e4af403f960dafcfc98a3a7) |
| `G…` account | 120.5 TUSD | none | 6477755 | [`da602e460b6e18e1de4b4a1db4b0d130d886e3762691057bd1b63f518e32e777`](https://stellar.expert/explorer/testnet/tx/da602e460b6e18e1de4b4a1db4b0d130d886e3762691057bd1b63f518e32e777) |
| `M…` account with an id | 75.25 TUSD | `1042` | 6477756 | [`67c672ac9e39c834f967c88a6774858b8dfc194d365a7b39cc4754c91eb951fc`](https://stellar.expert/explorer/testnet/tx/67c672ac9e39c834f967c88a6774858b8dfc194d365a7b39cc4754c91eb951fc) |
| `C…` contract | 40 TUSD | none | 6477757 | [`4d769df3e0f72a33c64f1dcb203dd17e41261001a1075b2ee3c1e1944c25e40a`](https://stellar.expert/explorer/testnet/tx/4d769df3e0f72a33c64f1dcb203dd17e41261001a1075b2ee3c1e1944c25e40a) |
| `W…` contract with an id | 250 TUSD | `4242` | 6477759 | [`2f32c5e64c468c064a60d21b95048d5cbeac719a4ddefd7e37b5d2a616b796f4`](https://stellar.expert/explorer/testnet/tx/2f32c5e64c468c064a60d21b95048d5cbeac719a4ddefd7e37b5d2a616b796f4) |
| `W…` contract with an id | 10 TUSD | `0` | 6477761 | [`dd855906f48c725fa74d36926b0c14cd1a50b1742c719c673c716141a83e3aba`](https://stellar.expert/explorer/testnet/tx/dd855906f48c725fa74d36926b0c14cd1a50b1742c719c673c716141a83e3aba) |
| `W…` contract with an id | 5.0000001 XLM | `18446744073709551615` | 6477763 | [`b5ec0be53f3063310b19896560e0c6134528afe15ad5185a0d7586ad1581a680`](https://stellar.expert/explorer/testnet/tx/b5ec0be53f3063310b19896560e0c6134528afe15ad5185a0d7586ad1581a680) |
<!-- transactions:end -->

The numbers `0` and `18446744073709551615` are the smallest and largest an address can hold.

## Paid into contracts Sluice did not deploy

The `W…` transfers above went to Sluice's own demo vault. The ones below did not. Each destination belongs to a contract that another account put on testnet, which Sluice did not deploy and does not control. The contract is the first line and the full address that was paid is the second. The machine-readable version is [`evidence/evidence.json`](evidence/evidence.json), under `outside`.

<!-- outside:start -->
| Contract, then the full `W…` destination | Customer number in the address | Recorded `to_muxed_id` | Amount | Ledger | Transaction |
|---|---|---|---|---|---|
| [`CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK`](https://stellar.expert/explorer/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK)<br>`WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQO5PVUHJ2IBJANMO4` | `4300846447439390979` | `4300846447439390979` | 0.1 XLM | 6485303 | [`abc6b111425d538939b80708718d4db5476647672ed6f90940b981d94559afc3`](https://stellar.expert/explorer/testnet/tx/abc6b111425d538939b80708718d4db5476647672ed6f90940b981d94559afc3) |
| [`CCA634SMJFPZ2WXTK2CFH2MHK6R4BIY4MPV5WFGHXNRB7H2CE3E62IGQ`](https://stellar.expert/explorer/testnet/contract/CCA634SMJFPZ2WXTK2CFH2MHK6R4BIY4MPV5WFGHXNRB7H2CE3E62IGQ)<br>`WCA634SMJFPZ2WXTK2CFH2MHK6R4BIY4MPV5WFGHXNRB7H2CE3E62ESVTUXVIGHQB4JLM` | `1321134892303052815` | `1321134892303052815` | 0.2 XLM | 6485305 | [`c5b0e66af6d678769be3a2f32aa321b3b728c7d0692c07171ce3ee33ab0fb053`](https://stellar.expert/explorer/testnet/tx/c5b0e66af6d678769be3a2f32aa321b3b728c7d0692c07171ce3ee33ab0fb053) |
| [`CCYLKXZTIISWNRBT4YQMHBD7XRPC4MSID5VPX2RNUNZACQFNFV3QJCS6`](https://stellar.expert/explorer/testnet/contract/CCYLKXZTIISWNRBT4YQMHBD7XRPC4MSID5VPX2RNUNZACQFNFV3QJCS6)<br>`WCYLKXZTIISWNRBT4YQMHBD7XRPC4MSID5VPX2RNUNZACQFNFV3QIIKEKFVOK6OBTBMIW` | `2397130421226291608` | `2397130421226291608` | 0.3 XLM | 6485307 | [`a1e5b7026ffda5976c3e2ef56ac8eb016e9c1231599b9f4b0483b594dda8e1fc`](https://stellar.expert/explorer/testnet/tx/a1e5b7026ffda5976c3e2ef56ac8eb016e9c1231599b9f4b0483b594dda8e1fc) |
| [`CANNB2BT6SQBZLHU4BEB67LZAZPAXKPZQ3AGNOMHZRU4RJKYMM6OFUH2`](https://stellar.expert/explorer/testnet/contract/CANNB2BT6SQBZLHU4BEB67LZAZPAXKPZQ3AGNOMHZRU4RJKYMM6OFUH2)<br>`WANNB2BT6SQBZLHU4BEB67LZAZPAXKPZQ3AGNOMHZRU4RJKYMM6OEH6QII5MPLCYABNKW` | `2292405030557079552` | `2292405030557079552` | 0.4 XLM | 6485308 | [`bc7bc5ae7c752a48d73144fb3fd9a7881b46801f594eda9c1b0d5d50cf2aaf50`](https://stellar.expert/explorer/testnet/tx/bc7bc5ae7c752a48d73144fb3fd9a7881b46801f594eda9c1b0d5d50cf2aaf50) |
| [`CCBX47PN5DKGQZAUCS4MAMU6PUDZISSKN7IDIP3KY5A6ZYXNZMEX6XZT`](https://stellar.expert/explorer/testnet/contract/CCBX47PN5DKGQZAUCS4MAMU6PUDZISSKN7IDIP3KY5A6ZYXNZMEX6XZT)<br>`WCBX47PN5DKGQZAUCS4MAMU6PUDZISSKN7IDIP3KY5A6ZYXNZMEX6O76DTWKNJBTBATCU` | `4322924495055893256` | `4322924495055893256` | 0.5 XLM | 6485310 | [`a3edcc27721b648112a3f706617ce0691377a23355ed709625062294b6b30524`](https://stellar.expert/explorer/testnet/tx/a3edcc27721b648112a3f706617ce0691377a23355ed709625062294b6b30524) |
| [`CC6QNCFMTSBRP7MANJ6YBEHHHWWYKBMBCI5BYRPDC27E3NAF2LOAK5PN`](https://stellar.expert/explorer/testnet/contract/CC6QNCFMTSBRP7MANJ6YBEHHHWWYKBMBCI5BYRPDC27E3NAF2LOAK5PN)<br>`WC6QNCFMTSBRP7MANJ6YBEHHHWWYKBMBCI5BYRPDC27E3NAF2LOAKCN77VBSJWOPH6EYQ` | `702558531715977023` | `702558531715977023` | 0.6 XLM | 6485311 | [`39ade44619b7288b2d83e15d1f03e063308cc14807799f3ed2e1ca148dc040ec`](https://stellar.expert/explorer/testnet/tx/39ade44619b7288b2d83e15d1f03e063308cc14807799f3ed2e1ca148dc040ec) |
| [`CDC7HTTN4SRHUJ7JS4ZJQRTT2EXWP6EAOZSP34FQUDXUEXGKEGVUA6B7`](https://stellar.expert/explorer/testnet/contract/CDC7HTTN4SRHUJ7JS4ZJQRTT2EXWP6EAOZSP34FQUDXUEXGKEGVUA6B7)<br>`WDC7HTTN4SRHUJ7JS4ZJQRTT2EXWP6EAOZSP34FQUDXUEXGKEGVUADKXSBTWJOZYJUPIA` | `961395819212912717` | `961395819212912717` | 0.7 XLM | 6485313 | [`3e6c9b77e7d67e5cf32adb6ee33898bfbc1c41344e438ce94434ffcea4f482dc`](https://stellar.expert/explorer/testnet/tx/3e6c9b77e7d67e5cf32adb6ee33898bfbc1c41344e438ce94434ffcea4f482dc) |
<!-- outside:end -->

`pnpm interop` makes these transfers and `pnpm verify` reads each one back from the ledger. They show that the payment and the number arrive. What each contract does with the number is up to that contract.

## Contracts on testnet

<!-- contracts:start -->
| Contract | Id |
|---|---|
| Demo vault | [`CC4SUL7OOVTFIYJP75DO67QLUPBAU7WEPK6RWHN6QGMIRTRK2ZWXNNVT`](https://stellar.expert/explorer/testnet/contract/CC4SUL7OOVTFIYJP75DO67QLUPBAU7WEPK6RWHN6QGMIRTRK2ZWXNNVT) |
| Test dollar asset contract | [`CBZ3ME5QHGORJSVQ4AJDYM2DHYORAMDLNVMUBHDSXVG2P362ISIGUMKO`](https://stellar.expert/explorer/testnet/contract/CBZ3ME5QHGORJSVQ4AJDYM2DHYORAMDLNVMUBHDSXVG2P362ISIGUMKO) |
| Custom token | [`CAOHBEVVQXKTZCWFKGLVGSB7ZGIASMHSLJUEHPTNVSNWCRYX4SH3IHQE`](https://stellar.expert/explorer/testnet/contract/CAOHBEVVQXKTZCWFKGLVGSB7ZGIASMHSLJUEHPTNVSNWCRYX4SH3IHQE) |
<!-- contracts:end -->

Each installation deploys its own vault, owned by its own key, so yours will have a different id. The console reads the id from the service.

The Stellar test network is reset from time to time, which removes its history. After a reset these links stop working. `pnpm matrix && pnpm interop && pnpm evidence` makes new ones, as long as those other contracts have been deployed again.

## How a destination is paid

| Destination | Operation | The id |
|---|---|---|
| `G…` account | Classic payment, or account creation if it is unused and the asset is XLM | none |
| `M…` account with an id | Classic payment | In the payment, and in the event |
| `C…` contract | Asset contract `transfer` | none |
| `W…` contract with an id | Asset contract `transfer` | In the recipient argument, and in the event |

Some instructions are refused, always with a reason and a next step. A memo cannot go with a contract address, because the network rejects it. A custom token cannot go to an address with an id, because custom tokens cannot be relied on to deliver it. If the instruction includes a backup account, Sluice offers that instead.

## Commands

| Command | What it does |
|---|---|
| `pnpm start` | Install, build and run |
| `pnpm test` | Unit tests. No network |
| `pnpm test:live` | Service tests against testnet |
| `pnpm test:contracts` | Contract tests. Needs Rust |
| `pnpm matrix` | Send one withdrawal to every address type. Stop `pnpm start` first |
| `pnpm interop` | Pay contracts Sluice did not deploy, and check the recorded numbers. Stop `pnpm start` first |
| `pnpm evidence` | Write `evidence/` and the tables above from settled withdrawals |
| `pnpm verify` | The full check, including a clean clone and a browser run. Commit first |

Settings are in `.env`, which the first start creates with a new test key: `SLUICE_PORT`, `SLUICE_HOST`, `SLUICE_DATABASE`, `SLUICE_RPC_URL` and `SLUICE_OPERATOR_SECRET`.

## What this is not

It runs on testnet only. The network is fixed in the code, because the service signs with a key held in a file and has no login. It accepts requests only from the computer it runs on. An institution would keep its own signing and access control and adopt the library, which holds no keys.

The vault does not learn about deposits by itself. Stellar does not notify a contract that receives an asset, so the vault's owner reports each deposit from the ledger's event. The vault checks those reports against what it really received and refuses to count a transaction twice, but it trusts its owner to name the right customer.

## More

- [Adopting Sluice in an existing payout path](docs/adoption.md)
- [Protocol notes, with the transactions behind them](docs/protocol-notes.md)
- [Decisions](DECISIONS.md)
- [Run and check instructions on one page](AGENTS.md)

MIT licensed. The bundled fonts, Schibsted Grotesk and JetBrains Mono, are under the SIL Open Font License 1.1. Its text is beside the files in `apps/console/public/fonts`.
