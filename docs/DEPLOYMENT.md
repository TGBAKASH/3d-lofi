# Deployment & On-Chain Receipts

## Sui Mainnet Deployment (Upgradable)

Published `citadel::citadel` (Move 2024 edition, `toolchain-version = "1.86.1"`) to Sui Mainnet (`chain-id = "35834a8a"`) on 31 December 2026 from deployer/owner `0xf33a75cc150c87efdfb0c17c1df5ccc1c0f16c5024b59be2bdf242284b3ba8ff`. See [`packages/move/citadel/Published.toml`](../packages/move/citadel/Published.toml).

| Action | Digest | Status |
| --- | --- | --- |
| Consolidate own `Coin<SUI>` into address balance | [`EBpAUFVrCEGm4LvqBEar2C1psLodJ8NQuCY9ia59gto3`](https://suiscan.xyz/mainnet/tx/EBpAUFVrCEGm4LvqBEar2C1psLodJ8NQuCY9ia59gto3) | `success` |
| Publish `citadel` package (`1.091508 SUI` gas) | [`2SaEYu7yxAM5LPLNBzsttsAreN51cfwVgHjhwHM88GUi`](https://suiscan.xyz/mainnet/tx/2SaEYu7yxAM5LPLNBzsttsAreN51cfwVgHjhwHM88GUi) | `success` |
| Create empty shared `Vault` (`0 SUI`, `0.002 SUI` gas) | [`FuUUcq4s7hMnUjq323YkwmCrnLw7QZiPGihUuWuJYPaU`](https://suiscan.xyz/mainnet/tx/FuUUcq4s7hMnUjq323YkwmCrnLw7QZiPGihUuWuJYPaU) | `success` |

- **Package ID:** [`0x578f539a59cfcf2ff42a79cefcaa81b7440b1ac8f69963a504852b0aa0d92309`](https://suiscan.xyz/mainnet/object/0x578f539a59cfcf2ff42a79cefcaa81b7440b1ac8f69963a504852b0aa0d92309)
- **UpgradeCap ID:** [`0xcab3afea79702eb81724d9250592dc3771eff22338ab702caa01f387b3e70cd3`](https://suiscan.xyz/mainnet/object/0xcab3afea79702eb81724d9250592dc3771eff22338ab702caa01f387b3e70cd3) (owned by deployer — **upgradable**)
- **Empty Demo Vault Object ID:** [`0xf768556134176fc42e00d0c81b370871e82a4f173d91615095cc75115d502d39`](https://suiscan.xyz/mainnet/object/0xf768556134176fc42e00d91615095cc75115d502d39) (shared, `0 SUI` balance)

**Upgradeability & security boundary:** The Mainnet package is upgradable via the owner-held `UpgradeCap` (for production custody, transfer `UpgradeCap` to a multisig or freeze it with `0x2::package::make_immutable`). All `75/75` local Move unit tests pass (`citadel_tests`, `vault_behavior_tests`, `owner_execution_tests`), **but the contract has not undergone an external third-party audit yet**. For user safety, the web app's wallet execution flow (`Verified transfers`) remains pinned to **Sui Testnet**, while **Glacier** (`#glacier`) reads live Sui Mainnet markets read-only.

## Historical Sui Testnet deployment

**The following identifiers are historical.** No Testnet package was redeployed or upgraded during this implementation. The older Testnet package may permit agent actions that the current source (and Mainnet package) forbid. Do not infer ownership, current balances, gas requirements, grant expiry or enforcement from these receipts.

Recorded from actual Testnet transaction outputs in `packages/move/citadel/*.json`:

| Action | Digest | Status |
| --- | --- | --- |
| Publish `citadel` package | `C2KzUfwNJLfeF2ayj4B8purSY381rA3EawAg5pV6Cw9j` | `success` |
| Create shared `Vault` | `9kNco9Pqhqs5GCt7UsUbmu5WbSUFFLiSTChDF9WFwrRL` | `success` |
| Grant owner agent cap (`0.5 / 1 SUI`) | `4bSKHcqaEYtugbyst58rKCbYG8hkYCFpnLencvotc5XA` | `success` |
| Deposit `0.854485560 SUI` | `59xy8LKfvbsUetpJMA5E6DMqxcEtLX2zdGjaCg3Ce5Mq` | `success` |

- **Package ID:** `0x4503bcd5aefc74f2d0376813407dda816395231804303286c967cb1f79642afd`
- **Vault Object ID:** `0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d`
- **UpgradeCap ID:** `0xe3d5e2903ecda747f39dae106c82e18cc688bc7fd205a7e960425f3ec3246130`
- **Explorer:** `https://suiscan.xyz/testnet/object/0xaad183c99e4e10d13b18255e9cde83d00e6c287ad6360bbfce4dec44b2d6be2d`

The UI can request historical vault events through the configured Testnet GraphQL reader. Results depend on provider availability. Public vault and grant observations are labeled as older evidence. Current administrative screens can construct and simulate operations only.

## Local source and verification

The [Move behavior guide](MOVE_BEHAVIOR.md) describes owner-only execution, expiring grants and proposals, revision-bound dynamic fields, shared and per-agent counters and the 75 passing local tests. Binary compatibility of the original object layouts does not establish that an upgrade is safe or that prior entry points are disabled. No migration was performed.

The [direct transfer controller](CORE_MODEL_ARCHITECTURE.md) is independent of vault custody. The [3D implementation guide](3D_EXPERIENCE_IMPLEMENTATION.md) describes the Blender asset pipeline and production packing. See [current acceptance](CORE_MODEL_ACCEPTANCE.md) for the verification boundary.
