# Decisions

## Versions

| Tool | Version |
|---|---|
| `@stellar/stellar-sdk` | 17.5.0 |
| Stellar CLI | 30.1.0 |
| `soroban-sdk` (Rust) | 30.1.0 |
| Node | 24.13.0 (22 or later supported) |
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
