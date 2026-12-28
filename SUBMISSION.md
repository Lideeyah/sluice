# Sluice

**Sluice lets an exchange or custodian pay withdrawals to Stellar's new `W…` addresses, and proves the customer number inside the address arrived with the money.**

## The problem

Protocol 30 added addresses that combine a smart contract with a 64-bit customer number. The usual payout path builds a classic payment operation, which cannot name a contract, so these addresses are refused. Any product that issues them is out of reach of the institutions where customer funds are held.

## What was built

- **A routing library** that classifies all four address types, picks the operation, explains every refusal in plain words, and checks the recorded number against the address after settlement.
- **A withdrawal service** with a stored queue, enforced states, idempotent release, and recovery if it stops halfway through a payment.
- **An operator console** that covers the whole job: test account, funding, contract deployment, dry run, sending, receipt, queue and evidence.
- **A vault contract** in Rust that keeps a balance for each customer number and never credits more than it received.
- **A verification suite** that checks all of this against live testnet, in a browser and from a clean clone.

All of it was written during the submission window.

## Contracts on testnet

<!-- contracts:start -->
| Contract | Id |
|---|---|
| Demo vault | [`CC4SUL7OOVTFIYJP75DO67QLUPBAU7WEPK6RWHN6QGMIRTRK2ZWXNNVT`](https://stellar.expert/explorer/testnet/contract/CC4SUL7OOVTFIYJP75DO67QLUPBAU7WEPK6RWHN6QGMIRTRK2ZWXNNVT) |
| Test dollar asset contract | [`CBZ3ME5QHGORJSVQ4AJDYM2DHYORAMDLNVMUBHDSXVG2P362ISIGUMKO`](https://stellar.expert/explorer/testnet/contract/CBZ3ME5QHGORJSVQ4AJDYM2DHYORAMDLNVMUBHDSXVG2P362ISIGUMKO) |
| Custom token | [`CAOHBEVVQXKTZCWFKGLVGSB7ZGIASMHSLJUEHPTNVSNWCRYX4SH3IHQE`](https://stellar.expert/explorer/testnet/contract/CAOHBEVVQXKTZCWFKGLVGSB7ZGIASMHSLJUEHPTNVSNWCRYX4SH3IHQE) |
<!-- contracts:end -->

## Transactions on testnet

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

## Verify it in five minutes

With Node 22.22 or later, 24, or 26 or later, and pnpm installed (without pnpm, use `npx --yes pnpm@12.31.0 start`):

```bash
pnpm start
```

1. Open `http://localhost:4780` and wait about a minute for the test account.
2. Press **Use this address and do a dry run**, then **Send**.
3. On the receipt, compare `to_muxed_id` with the mux id in the address, and follow the reference to a public explorer.
4. Open the queue and the evidence from the receipt.

Without running anything, open any transaction above and compare the recorded `to_muxed_id`. The output of the last full check is in [docs/verification-run.txt](docs/verification-run.txt).
