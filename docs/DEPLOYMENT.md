# Deployment & Testnet Receipts

## Active Sui Testnet Deployment (v1)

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

All three Vault events (`VaultCreated`, `AgentGranted`, `FundsDeposited`) are live-queried in the UI via Sui Testnet GraphQL (`https://graphql.testnet.sui.io/graphql`).

## Upgrading to Hardened Move Source (v2)

The local `sources/citadel.move` adds:
- `E_WRONG_VAULT` validation in `execute_proposal` and `cancel_proposal`
- Explicit `E_NO_AGENT_GRANT` checks
- Non-zero deposit assertion
- `record_audit` event emitter
- 16/16 passing Move unit tests (`sui move test --path packages/move/citadel`)

Once the deployer wallet holds sufficient Testnet SUI (dry-run estimated `~1.03 SUI` gas vs `0.54 SUI` currently available):

```bash
sui client faucet
sui client upgrade --upgrade-capability 0xe3d5e2903ecda747f39dae106c82e18cc688bc7fd205a7e960425f3ec3246130 packages/move/citadel
```

## Rebuilding 3D Assets in Blender

```bash
blender --background --python tools/blender/textures.py
blender --background --python tools/blender/build_yetis.py
blender --background --python tools/blender/build_citadel_assets.py
```

Outputs are exported directly to `apps/web/public/models/*.glb` and `apps/web/public/textures/*.png`.
