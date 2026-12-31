# Security architecture

## Authority

The client's selected wallet owns its signing decisions. A public portfolio lookup is read-only. No session, operator approval, watch address, model, alert or simulation can substitute for the wallet. Never request a seed, accept a private key, or grant a server signing authority. Existing transfer verification and team authentication remain isolated. A protocol-specific action must pass its own network, package, object, amount, type, gas, simulation, freshness and receipt checks.

## Handling untrusted input

- Use allowlisted network identities and pinned package origins. Verify published versions independently before preparing a transaction. Stop on unexpected upgrades, wrong owners, unsigned ambiguity, outages or incomplete evidence.
- No generic Move-call builder exposed to the browser. No automatic resubmit. Require the original reviewed bytes and expected effects. Show failures and retain a digest for ambiguous results. Avoid leaking signatures or raw upstream errors.
- API providers are server-side only with validated HTTPS endpoints, no user-supplied destination, no redirects, bounded responses, timeouts, pagination caps and origin controls. React renders text rather than vendor HTML. External links must be constructed from validated identities.
- Keep portfolio queries private from the public history store. On shared devices clear local monitoring records when finished. Use restricted OS permissions for the service data directory. The application cannot protect a compromised host or browser.
- Model output remains optional advisory text in the existing workflow. Financial calculations, risk, simulated changes and authorization have no model dependency.

## Verification scope

Review exact public shapes, cross-owner isolation, expiration, stale provider handling, duplicate prevention, transaction differences, revoked eligibility, incomplete receipts and rejection recovery using deterministic tests. Settlement proof requires a confirmed wallet action on Testnet. No authorization for public deployment or movement of Mainnet assets is implied.

## Unsigned Cetus simulation

The fee preview verifies Testnet service identity and freshness, two pinned packages, the direct position's owner and pool, the pool's pause flag, both coin types, the derived position field and a qualifying sender-owned gas coin. The API builds only two zero-coin calls and one Cetus fee-collection call. It simulates the local bytes with transaction checks enabled and provider gas selection disabled. There is no signer or submit step.

The API compares the echoed transaction bytes with the local bytes and checks the transaction digest in the effects, canonical effects bytes, event digest, the permitted object changes, gas and owner balance deltas. It publishes only amounts, context and expiry. These checks enforce consistency with the simulated call. They do not independently establish execution or settlement. The browser requires an explicit click from the matching connected Testnet context and clears results when that context changes or the preview expires.
