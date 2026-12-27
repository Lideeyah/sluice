# Protocol notes: muxed contract addresses

What was established before any product code was written. Each statement is marked with where it came from: the specification, or a transaction submitted to testnet on 27 December 2026 (protocol 30, RPC 30.0.1, core 30.0.0).

## The address

| Property | Value | Source |
|---|---|---|
| Prefix | `W` | SEP-23, CAP-84 |
| Strkey version byte | `22 << 3` = `0xb0` | SEP-23 |
| Payload | 32-byte contract id, then the 8-byte id, big-endian | SEP-23 |
| Encoded length | 69 characters | SEP-23 |
| On-ledger form | `SC_ADDRESS_TYPE_MUXED_CONTRACT = 5`, `struct MuxedContract { uint64 id; ContractID contractId; }` | CAP-84 |

The strkey and the ledger order the two parts differently. The strkey puts the contract first; the XDR struct puts the id first. Anything that encodes one by hand from the other must swap them.

Id `0` is a real identifier. A `W…` address with id `0` settles and the event carries `to_muxed_id: 0`, so code must test for presence and never for truthiness.

## Where a `W…` address is valid

Only as the `to` argument of a Stellar Asset Contract `transfer`.

| Attempt | Result on testnet |
|---|---|
| `transfer` with a `W…` recipient | Settles |
| `transfer` with a `W…` recipient, sent by the asset issuer | Settles, and is recorded as a `mint` event |
| `mint` with a `W…` recipient | Fails: `Error(Value, UnexpectedType)` |
| `balance` with a `W…` argument | Fails: `Error(Value, UnexpectedType)` |
| Classic payment operation to `W…` or `C…` | Cannot be built: the operation's destination field has no form for a contract |

The issuer case is worth restating, because the short description "valid for a mint by the issuer" suggests calling `mint`. That call is rejected. The issuer calls `transfer`, and the ledger reports it as a mint.

A balance belongs to the contract, not to the `W…` address. The ledger stores one balance for the contract, and the id exists only in the event.

## Memos

A transaction that calls a contract may not carry a memo. This is enforced by the network and not only by client libraries: a hand-assembled envelope with a memo was rejected with `txSOROBAN_INVALID` and the diagnostic "Soroban transactions are not allowed to use memo or muxed source account".

A classic payment to an `M…` address with a memo is accepted by the network. The event reports the id from the address and the memo is ignored, which leaves two references for one payment. Sluice refuses it as a matter of policy.

## The event that proves the id arrived

`transfer` to a muxed recipient emits one contract event:

```
topics: ["transfer", from: Address, to: Address, asset: String]
data:   { amount: i128, to_muxed_id: u64 }
```

- `to` in the topics is always the base address. The id is never there.
- `data` is a map with symbol keys. The field is `to_muxed_id` and its type is `u64`.
- For a recipient with no id, `data` is a bare `i128` and not a map. A reader has to handle both.
- An issuer-sent transfer emits `topics: ["mint", to, asset]`, one topic shorter, with the same data.
- Classic payments emit the same event. To an `M…` address the data carries `to_muxed_id`. To a `G…` address with a numeric memo, `to_muxed_id` carries the memo value.

`getTransaction` returns these events in `events.contractEventsXdr`, grouped by operation. Fee events are reported separately in `events.transactionEventsXdr`.

## What a receiving contract sees

Nothing, at the time of transfer. The asset contract does not call the recipient, and contracts cannot read events. A contract that wants per-customer balances has to be told about each deposit by something that reads events off the ledger. `contracts/vault` is built around that fact.

## Transactions behind these notes

| What | Transaction |
|---|---|
| Transfer to `W…`, id 2^64 - 1 | `ef4473fbac1099117167526a1dfbe582c3ce86be2417b5753dd5d561df2ce9f2` |
| Transfer to `W…`, id 0 | `b4023fe514dc45d4128a7a801ba7e054626b6d324e70853c601a0b79a3fdcb6a` |
| Issuer transfer to `W…`, recorded as a mint | `dd978b9c73a722769c94557c4cec719d027b33481b8932ef6a9b57c6e8d9c78f` |
| Transfer to `C…`, bare amount | `cd2f8d1a780897335420424ccb5b596c1feab66f2ffd6d5a02760f1697053b61` |
| Classic payment to `M…` | `ecc25dc24d0d9bcfba11123f156663e7eb55fa71f98402c3b9ed41a267513523` |
