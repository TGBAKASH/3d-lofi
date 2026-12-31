# Existing feature map

Snapshot before the Glacier work. A missing capability here means it was not found in this repository's tracked or untracked sources, route graph or tools.

| Capability | Evidence and extent | Use in Glacier |
| --- | --- | --- |
| Security checks | Implemented. packages/policy/src/ptb*, engine, rulebook and apps/api/src/verification.ts examine payments and enforce explicit human approvals. Red team scenarios are controlled examples. | Preserve the payment policy. Independently restrict any new operation to a reviewed transaction shape. |
| Treasury analytics | Implemented for rolling SUI allowances, holds, vault limits and activity in TreasuryPanel, vault/ and ActivityBreakdown. | Keep the Treasury workspace accessible. Its spending ledger is separate from invested capital. |
| Wallet intelligence | Partial. Testnet balances, Citadel events, grants, local receipt history and exact-address checks. | Extend wallet support with network-specific public reads and explicit owner validation. |
| Inflows, outflows and replay | Partial. Testnet vault events, payment review timeline, sale fill trace and saved case replay. No general Mainnet flow index. | Use object transaction digests and recorded liquidity deltas where available. A TVL decline alone cannot prove withdrawal. |
| Liquidity exit simulator | Implemented for SUI sales against visible bids, negotiated fills and manually supplied constant-product reserves. See risk/RiskDesk, packages/policy/src/salePool, saleStress and executionCapacity. The initial book is illustrative. | Extend the same exit workflow. Keep SUI/USDC sale arithmetic distinct from CLMM withdrawals. |
| Heatmap and 3D | Partial. DepthInstrument, depthScene and FillTimeline visualize an order book. The Citadel projects local review status. | Reuse meaningful depth and selection behavior with measured inputs. |
| Protocol data | Live optional DeepBook SUI_USDC bids/ask, read-only Testnet Citadel vault. The latter is a spending vault. | Add protocol adapters for actual pools and managed shares. |
| Signing | Verified Testnet SUI transfer only, separate review, sign, submit and receipt checks. Vault actions are rehearsals. | Preserve existing authority and explicit consent. |
| AI | Implemented local rules and optional advisory only. | Keep out of pricing, scoring and wallet approval. |
| Bubble maps, rent claim, CDES, generalized wallet impact profiles, token-flow graph replay | No dedicated modules found. | No existing behavior to migrate or regression-test. |
| LP NFTs, yield components, CLMM range simulator, managed liquidity vaults, lending and margin, liquidity monitoring | No corresponding integrations found in this checkout. | Build into the existing stack. |
