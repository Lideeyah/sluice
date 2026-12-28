# Decisions

## Versions

| Tool | Version |
|---|---|
| `@stellar/stellar-sdk` | 17.5.0 |
| Stellar CLI | 30.1.0 |
| `soroban-sdk` (Rust) | 30.1.0 |
| Node | 24.13.0 (22.22 or later, 24, and 26 or later supported) |
| pnpm | 12.31.0 |
| Testnet | protocol 30, RPC 30.0.1, core 30.0.0 |

## SDK surface confirmed by introspection

Every name below was read off the installed 17.5.0 package and then exercised against testnet.

| Need | What exists |
|---|---|
| Validate `W…` | `StrKey.isValidMuxedContract(address)` |
| Decode `W…` | `StrKey.decodeMuxedContract(address)`: 40 bytes, contract id then big-endian id |
| Encode `W…` | `encodeMuxedContractAddress(contract, id)`, `StrKey.encodeMuxedContract(bytes)` |
| Strip the id | `extractBaseAddress(address)` for `M…` and `W…` |
| Convert to a contract argument | `Address.fromString(address).toScVal()` accepts all four classes |
| Build an asset contract transfer | No helper. Built with `Operation.invokeContractFunction({ contract, function: "transfer", args })` |

`Operation.payment` throws "destination is invalid" for `C…` and `W…`. That is the failure institutions hit today.

## Deployed on testnet

| Contract | Id |
|---|---|
| Vault | `CC4SUL7OOVTFIYJP75DO67QLUPBAU7WEPK6RWHN6QGMIRTRK2ZWXNNVT` |
| Custom token (PTS) | `CAOHBEVVQXKTZCWFKGLVGSB7ZGIASMHSLJUEHPTNVSNWCRYX4SH3IHQE` |

These belong to the installation that made the evidence. Any other installation deploys its own.

## Protocol facts that shaped the design

- **`mint` does not accept a `W…` address.** The brief describes `W…` as valid for a mint by the issuer. On testnet the `mint` function rejects it. An issuer mints to one by calling `transfer`, and the ledger reports that as a `mint` event. The event reader accepts both kinds.
- **Id zero is a real id.** The event reports `to_muxed_id: 0`. All checks test for presence, never for truthiness.
- **The network itself rejects a memo on a contract transfer.** This was confirmed by submitting one the SDK would not build.
- **A contract is not told when it receives an asset.** This decided the shape of the vault, below.

The evidence is in [docs/protocol-notes.md](docs/protocol-notes.md).

## Library

- **Planning is a pure function.** `plan` takes a snapshot of the accounts and returns data. `createSluice().plan` reads the ledger and calls it. The decision can be tested without a network, stored, and shown again later.
- **Confirmation trusts the transaction, not the caller.** `confirm` works out what was intended from the signed envelope on the ledger, then compares the event with it. A receipt can be checked from a hash alone.
- **All blocked reasons are returned, most fundamental first.** The interface shows the first. An integrator can log all of them.
- **An empty contract address is blocked.** A transfer to a contract that does not exist succeeds on the ledger and the money cannot be recovered.
- **A memo to an `M…` address is blocked as policy.** The network allows it and ignores the memo, which leaves two references for one payment.
- **An unused `G…` address is opened when XLM is sent to it.** This uses a create-account operation. An unused `M…` address is blocked, because that operation cannot carry the id.
- **Classic payments are not simulated by the network,** which only simulates contract calls. The dry run reads both accounts and applies the same rules, and says which of the two methods it used.
- **There is no path payment route.** The design system lists a badge for it, but nothing in the product converts between assets, so the badge would never appear.
- **Custom tokens to `G…` and `C…` addresses use the token's own contract.** Without this route the fallback offered for a blocked token would itself be a dead end.

## Service

- **The signed transaction is stored before it is sent.** From that moment a withdrawal has one hash. A repeated request finds the idempotency key and a restart finds the open attempt, so neither can build a second payment.
- **A transaction is declared lost only when that is certain.** That means a ledger has closed after its time limit without it. Until then the same bytes are sent again.
- **One payment at a time per account.** Stellar orders an account's transactions strictly. Releases made together wait their turn.
- **The database enforces the important rules as well.** A withdrawal cannot be marked settled without a hash, a ledger and an event, and cannot have two open attempts.
- **The operator key comes from the environment.** `pnpm start` writes a new one to `.env`, readable only by the current user. The demo's other parties have keys derived from it, so nothing else is stored.
- **There is no login, so only this computer may connect.** Requests are checked by host and origin, which also stops another website in the same browser. The network is fixed to testnet.
- **Unreadable addresses are never stored.** Someone will paste a secret key into a destination field sooner or later.
- **Topping up opens a new account and merges it,** because the test network's faucet pays each address once.
- **The provision endpoint also tops up,** with `{"topUp": true}`. `GET /api/demo/balance` was added to read a customer's vault balance.

## Vault

- **`credit` is reported by the owner.** The brief asks for crediting from the transfer event. Contracts cannot read events, so the owner reads the event and reports the token, id, amount and transaction. The contract limits what a wrong report can do: it never credits more than it has received, and never credits one transaction twice.
- **A sweep leaves customer balances alone.** Moving funds to a treasury does not change what customers are owed. The vault counts swept funds as received so that later deposits can still be credited.
- **Every installation deploys its own vault** at an address derived from its key. A shared one could not be credited by anyone but its owner.
- **A second small contract, `contracts/token`,** is a custom token. It exists so that the refusal and the fallback run against a real contract.
- **The compiled contracts are committed,** so running Sluice does not need Rust.

## Paying contracts Sluice did not deploy

- **The evidence includes contracts that belong to others.** Paying only the demo vault would show a system that had paid nobody but itself. `pnpm interop` pays contracts put on testnet by other accounts, before this project began, and compares each recorded number with the address.
- **An entry on the ledger does not mean a contract is live.** An archived contract still returns one, with a time to live of zero. The script checks the time to live. One of the eight contracts considered was archived, so it was skipped.
- **The amounts are small and in XLM.** No trustline or third asset is involved, and nothing sent can be expected back.
- **The proof is read from two places.** The RPC server forgets events after about a week. Horizon keeps the recorded number as `destination_muxed_id`, so the check still works after that.

## Interface

- **The route badge reads `CONTRACT TRANSFER`, not `SAC TRANSFER`.** The design system asks for the second in section 6 and rules out the term in section 11. Section 11 is the hard requirement. The Integrate page uses the technical name.
- **Timestamps and placeholders use `--ink-muted`.** The specified `--ink-faint` reaches 3:1 on white, and small text needs 4.5:1.
- **The pending badge has ink text and a coloured dot.** Pending text on the pending tint reaches 4.48:1.
- **Dark mode adds no colours.** Surfaces, lines and status tones are mixed from the light palette's own ground, ink and status values. Text on the primary button is dark, because white on the raised action colour is 3.5:1.
- **The dry-run badge has an outline.** The badge and the panel it sits on are specified as the same colour, and this label must not be missed.
- **The two-click first run** is one press that fills the form and does the dry run, and one that sends.
- **The evidence page keeps simulated figures inside a settled entry.** The brief asks for simulated items to be marked, and also for nothing without a link to appear. A dry run has no link of its own, so it is shown, marked, beside the transfer that followed it.
- **Hidden technical detail is not on the page until opened.** This keeps the main flow free of it for screen readers too.
- **The interface typeface is Schibsted Grotesk.** The design first named Switzer. Switzer's licence, the ITF Free Font License, does not allow the font files to be given to others, and names repositories and public servers. This repository is public, so the files were removed from it and from its history. Schibsted Grotesk is under the SIL Open Font License 1.1, which allows this, and has the three weights the design uses.
- **The mark is one file, `apps/console/src/mark.svg`.** The rail, the evidence pages and the browser icon all use it unchanged, so there is no second drawing to fall out of step.

## Tried and dropped

- Reading account existence by planning a payment from the account to itself. It worked, but a direct ledger lookup says what it means.
- Colouring the select arrows with CSS gradients. The design system has no gradients, so they are drawn icons.
- Leaving installation to pnpm, which installs before running a script. It does not when one script starts another, and older versions never do, so `pnpm start` now checks for itself. The clean clone check found this. Every other command that uses the built code now runs the same set-up first, because `pnpm verify` could not start in a new clone.
- Writing evidence from the local record alone. After a reset of the test network that would publish links to transactions it no longer has, so each one is looked up first.
- Assuming a dry run could be captured alone as evidence. It has no public record, so it only appears beside a settled transfer.

## What the verification checks beyond the brief

Checks 0 and 20 to 26 were added: the message for an unsupported version of Node, starting without pnpm, the transfers to other contracts, font licences and the mark, types and unit tests, reduced motion, installing the library in an empty project to run the documented example, and overlapping readings of the account. The last came from a failure seen once in the walk: a reading taken before a payment arrived after it and brought back the old balance. Ledger results are read with the Stellar SDK and Horizon directly, so Sluice does not vouch for itself. The design tokens are written out a second time in `scripts/design.ts` for the same reason.
