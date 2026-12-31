# Implementation risks at baseline

1. **Recovery.** Most functional code was outside Git history. Preserve the verified local snapshot. Avoid broad formatting, resets, migration of payment databases or copying ignored environment files.
2. **Two networks.** The existing kit, checks and fixtures are deliberately Testnet-specific. A Mainnet portfolio must never change the network of a pending payment. Keep transaction methods explicitly pinned and distinguish observation from authorization.
3. **Precision.** The Sale Desk uses bigint and a fixed 12-decimal price scale. That scale is insufficient for arbitrary CLMM tick extremes. Decode unsigned fields losslessly, round according to protocol, and convert only chart coordinates to binary numbers.
4. **Data shape.** The existing provider reader caps responses at 64 KiB. Paginated catalogs can exceed it. Isolate larger bounded reads, validate every page and keep the payment provider limits intact. Track upstream time separately from retrieval time.
5. **History.** Archive entries and review reservations are private. Public market history needs separate keys and retention. Wallet observation history requires explicit scope, isolation and deletion controls.
6. **Exit assumptions.** A sale of SUI, withdrawing a CLMM position and redeeming a managed share have different fees and constraints. Never treat a reserve estimate as executable depth.
7. **Serving model.** Preview is local. Remote operators need authentication, private provider configuration, restricted origins, filesystem access controls and an operational retention policy. A localhost demo does not prove production availability.
8. **Install drift.** Baseline npm reported a missing API workspace link. Recheck after scoped dependency installation. The original HANDOFF is historical. Use current code for wallet behavior.
9. **UI lifecycle.** Old browser suites depend on Summit, district anchors and exact review actions. Preserve old URLs, keyboard paths and no-WebGL access. Large SDK or chart chunks should stay outside the existing transfer path.
